import assert from "node:assert/strict";
// Synthetic server stub for the shared list client: cursors, slow responses,
// cancellation and stale or repeating cursors. No network is used.
globalThis.window = {
  __CLINIC__: { url: "http://clinic.invalid/api/v1", setup: "" },
  dispatchEvent() {},
};
let handler = () => ({ status: 500, body: null });
const seen = [];
globalThis.fetch = (url, init = {}) => {
  seen.push(url);
  const signal = init.signal;
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const answer = handler(new URL(url));
    const send = () =>
      resolve({
        ok: answer.status < 400,
        status: answer.status,
        json: async () => answer.body,
      });
    if (!answer.delay) return send();
    const timer = setTimeout(send, answer.delay);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
};
const { all, ApiError, MAX_PAGES, request } =
  await import("../src/shared/api/client.ts");
const page = (data, next, delay) => ({
  status: 200,
  body: { data, meta: { request_id: "r", next_cursor: next } },
  delay,
});
const failure = (status, code) => ({
  status,
  body: { error: { code, message: code, request_id: "r" } },
});

// Follows opaque cursors with URL encoding and a 100-row limit.
seen.length = 0;
handler = (u) =>
  ({
    null: page([1, 2], "a+b/="),
    "a+b/=": page([3], "c"),
    c: page([4], null),
  })[String(u.searchParams.get("cursor"))];
assert.deepEqual(await all("/transfusions?patient_id=p"), [1, 2, 3, 4]);
assert.equal(seen.length, 3);
assert.ok(seen.every((u) => u.includes("patient_id=p&limit=100")));
assert.ok(seen[1].endsWith("&cursor=a%2Bb%2F%3D"));
console.log("PASS cursors followed with encoding and limit");

// A stale cursor (restart mid-list) starts the list again exactly once.
let restarts = 0;
handler = (u) => {
  const c = u.searchParams.get("cursor");
  if (!c) return page(restarts ? ["x", "y"] : ["a"], restarts ? "n2" : "n1");
  if (c === "n1") {
    restarts++;
    return failure(410, "STALE_CURSOR");
  }
  return page(["z"], null);
};
assert.deepEqual(await all("/lab-reports"), ["x", "y", "z"]);
handler = (u) =>
  u.searchParams.get("cursor")
    ? failure(410, "STALE_CURSOR")
    : page(["a"], "n");
await assert.rejects(
  all("/lab-reports"),
  (e) => e instanceof ApiError && e.code === "STALE_CURSOR",
);
console.log("PASS stale cursor restarts once, then reports");

// Invalid cursors surface their code and a readable message.
handler = () => failure(400, "INVALID_CURSOR");
await assert.rejects(
  request("/consultations?cursor=25"),
  (e) =>
    e instanceof ApiError &&
    e.code === "INVALID_CURSOR" &&
    /Reload the list/.test(e.message),
);
console.log("PASS invalid cursor reported with its code");

// A cursor that repeats, or a list longer than the page bound, stops.
handler = (u) => page([u.searchParams.get("cursor")], "same");
await assert.rejects(all("/vouchers"), (e) => e.code === "REPEATED_CURSOR");
let n = 0;
seen.length = 0;
handler = () => page([n], "c" + n++);
await assert.rejects(all("/aid"), (e) => e.code === "TOO_MANY_PAGES");
assert.equal(seen.length, MAX_PAGES);
console.log("PASS repeated cursor and page bound stop the loop");

// Slow pages: leaving the screen cancels the request in flight and no later
// page is requested.
seen.length = 0;
handler = (u) =>
  u.searchParams.get("cursor")
    ? page(["late"], "more", 5_000)
    : page(["first"], "next");
const leaving = new AbortController();
const pending = all("/transfusions", leaving.signal);
setTimeout(() => leaving.abort(), 30);
const started = Date.now();
await assert.rejects(pending, (e) => e.name === "AbortError");
assert.ok(Date.now() - started < 1_000, "abort did not wait for the server");
assert.equal(seen.length, 2);
await new Promise((r) => setTimeout(r, 50));
assert.equal(seen.length, 2);
// Already-cancelled lookups never reach the server.
seen.length = 0;
await assert.rejects(
  request(
    "/patients?q=a",
    "GET",
    undefined,
    undefined,
    undefined,
    leaving.signal,
  ),
  (e) => e.name === "AbortError",
);
assert.equal(seen.length, 1);
console.log("PASS slow page cancelled on navigation without further requests");
