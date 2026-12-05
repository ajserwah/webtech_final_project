'use strict';

// Clue tokens: short codes derived from (run, clue) with an HMAC.
// They are recomputed on demand and never stored.
// Every run gets different codes because the run id is part of the input, so
// codes can't be shared between players or runs. The case site puts them into
// pages ({{token:Cn}} slots, server/sites/render.js) and the clue route checks
// them (server/api/clues.js). Decoys are look-alike codes in the same format
// that never match a clue, so the player has to judge where a code was found.
// TOKEN_SECRET keeps the codes unguessable: without it nobody can work out a
// run's codes from its id.

const crypto = require('node:crypto');

// No 0/O/1/I/L so players can't mistype look-alikes.
// 31 characters: 2-9 and A-Z without I, L and O.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
// 31^8 is about 850 billion codes, far beyond guessing at 10 tries a minute.
const TOKEN_LENGTH = 8;
const BASE = BigInt(ALPHABET.length);

function encode(digest) {
  // Read the full 256-bit digest as one number and take base-31 digits,
  // so the modulo bias is negligible.
  let n = BigInt('0x' + digest.toString('hex'));
  let out = '';
  for (let i = 0; i < TOKEN_LENGTH; i++) {
    out += ALPHABET[Number(n % BASE)];
    n /= BASE;
  }
  return out;
}

// A token maker bound to one secret. Tests make their own with a fixed secret;
// the app uses the default instance below.
function createTokens(secret) {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('TOKEN_SECRET is not set: add it to your .env (see .env.example)');
  }

  function derive(input) {
    return encode(crypto.createHmac('sha256', secret).update(input).digest());
  }

  function token(runId, clueId) {
    return derive(`${runId}:${clueId}`);
  }

  // The "decoy:" prefix means a decoy is made from different input than any clue
  // token, so decoys look real but don't pass check().
  function decoy(runId, n) {
    return derive(`decoy:${runId}:${n}`);
  }

  // Returns the clue id the candidate is the token for, or null. Spaces around
  // it and lower case are forgiven.
  function check(runId, candidate, clueIds) {
    if (typeof candidate !== 'string' || !Array.isArray(clueIds)) return null;
    const given = Buffer.from(candidate.trim().toUpperCase());
    if (given.length !== TOKEN_LENGTH) return null;

    let match = null;
    // Compare against every clue without stopping early.
    for (const clueId of clueIds) {
      const expected = Buffer.from(token(runId, clueId));
      // timingSafeEqual takes the same time whether the first or last character is
      // wrong, so response times can't leak how much of a guess was right.
      if (crypto.timingSafeEqual(given, expected) && match === null) {
        match = clueId;
      }
    }
    return match;
  }

  return { token, decoy, check };
}

// Default instance reads TOKEN_SECRET on first use, not at require time.
let defaultTokens = null;
function fromEnv() {
  if (!defaultTokens) defaultTokens = createTokens(process.env.TOKEN_SECRET);
  return defaultTokens;
}

module.exports = {
  ALPHABET,
  TOKEN_LENGTH,
  createTokens,
  token: (runId, clueId) => fromEnv().token(runId, clueId),
  decoy: (runId, n) => fromEnv().decoy(runId, n),
  check: (runId, candidate, clueIds) => fromEnv().check(runId, candidate, clueIds),
};
