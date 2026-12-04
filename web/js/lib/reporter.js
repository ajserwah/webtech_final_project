// The game side of the reporter channel: how the Detective Toolkit talks to
// reporter.js inside the case page (handbook: "Toolkit and reporter
// messages"). Only postMessage, and only with the sites origin.
//
// The browser frame owns the iframe and connects it; any piece can then ask
// the page for something without knowing about the frame:
//
//   connect(iframe, "http://localhost:3001")   // browser frame, once
//   pageChanging()                              // browser frame, before src changes
//   const { tree } = await request("dom.get")   // toolkit
//   send({ type: "highlight", nodeId: "n12" })  // toolkit, no reply
//   onReporter("console.entry", (message) => …) // later tools
//
// Requests wait for the current page's "ready" (so they never reach the page
// that is being replaced) and fail with code "noReporter" if the page doesn't
// answer in time.

const TIMEOUT_MS = 6000;

let frame = null; // the iframe element
let siteOrigin = null;
let ready = false;
let readyWaiters = [];
const pending = new Map(); // requestId → { resolve, reject, timer }
const listeners = new Map(); // type → Set of handlers
let nextRequest = 1;

export class ReporterError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ReporterError";
    this.code = code;
  }
}

// True once the browser frame has connected a case page (false without a
// case site, e.g. while faking or when the run has no siteBase).
export function isConnected() {
  return frame !== null;
}

export function connect(iframe, origin) {
  frame = iframe;
  siteOrigin = origin;
  ready = false;
}

// Called just before the frame loads another page: requests wait for the
// new page's "ready" instead of reaching the old one.
export function pageChanging() {
  ready = false;
  send({ type: "highlight", nodeId: null }, { evenIfNotReady: true });
}

export function onReporter(type, handler) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(handler);
  return () => listeners.get(type)?.delete(handler);
}

export function send(message, { evenIfNotReady = false } = {}) {
  if (!frame?.contentWindow || !siteOrigin) return false;
  if (!ready && !evenIfNotReady) return false;
  try {
    frame.contentWindow.postMessage(message, siteOrigin);
    return true;
  } catch {
    return false;
  }
}

export async function request(type, extra = {}) {
  if (!isConnected()) throw new ReporterError("noReporter", "The case page isn't connected.");
  await waitForReady();
  const requestId = `q${nextRequest++}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new ReporterError("noReporter", "The case page didn't answer. Try again."));
    }, TIMEOUT_MS);
    pending.set(requestId, { resolve, reject, timer });
    send({ ...extra, type, requestId });
  });
}

function waitForReady() {
  if (ready) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const waiter = { resolve, timer: null };
    waiter.timer = setTimeout(() => {
      readyWaiters = readyWaiters.filter((w) => w !== waiter);
      reject(new ReporterError("noReporter", "The case page didn't load. Try again."));
    }, TIMEOUT_MS);
    readyWaiters.push(waiter);
  });
}

window.addEventListener("message", (event) => {
  // Only the connected case page, from the sites origin
  if (!frame || event.origin !== siteOrigin || event.source !== frame.contentWindow) return;
  const message = event.data;
  if (!message || typeof message !== "object" || typeof message.type !== "string") return;

  if (message.type === "ready") {
    ready = true;
    for (const waiter of readyWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
    readyWaiters = [];
  }

  if (message.requestId && pending.has(message.requestId)) {
    const { resolve, timer } = pending.get(message.requestId);
    clearTimeout(timer);
    pending.delete(message.requestId);
    resolve(message);
  }

  for (const handler of listeners.get(message.type) ?? []) handler(message);
});
