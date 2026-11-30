'use strict';

// Clue tokens: short codes derived from (run, clue) with an HMAC.
// They are recomputed on demand and never stored.

const crypto = require('node:crypto');

// No 0/O/1/I/L so players can't mistype look-alikes.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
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

  function decoy(runId, n) {
    return derive(`decoy:${runId}:${n}`);
  }

  function check(runId, candidate, clueIds) {
    if (typeof candidate !== 'string' || !Array.isArray(clueIds)) return null;
    const given = Buffer.from(candidate.trim().toUpperCase());
    if (given.length !== TOKEN_LENGTH) return null;

    let match = null;
    // Compare against every clue without stopping early.
    for (const clueId of clueIds) {
      const expected = Buffer.from(token(runId, clueId));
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
