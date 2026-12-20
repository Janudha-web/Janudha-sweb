import test from "node:test";
import assert from "node:assert/strict";
import { createContentCache } from "../src/content-cache.js";

const note = { id: 1, title: "A note", content: "<p>Hello</p>", replies: [] };
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test("navigation, prefetch, and StrictMode share one in-flight content request", async () => {
  const response = deferred();
  let requests = 0;
  const cache = createContentCache({ storage: () => null, fetcher: () => { requests++; return response.promise; } });
  const first = cache.load("notes");
  const second = cache.load("notes");
  assert.equal(first, second);
  assert.equal(requests, 1);
  response.resolve(Response.json({ posts: [note] }));
  assert.deepEqual(await first, [note]);
  assert.deepEqual(cache.peek("notes"), [note]);
  assert.deepEqual(await cache.load("notes"), [note]);
  assert.equal(requests, 1);
});

test("recent content is reused; stale content and forced admin reads refresh", async () => {
  let time = 1000;
  let requests = 0;
  const cache = createContentCache({ now: () => time, storage: () => null, fetcher: async () => {
    requests++;
    return Response.json({ posts: [{ ...note, title: `Version ${requests}` }] });
  } });
  await cache.load("notes");
  time += 10000;
  assert.equal((await cache.load("notes"))[0].title, "Version 1");
  assert.equal(requests, 1);
  time += 30000;
  assert.equal(cache.restore("notes")[0].title, "Version 1", "stale content stays available during refresh");
  assert.equal((await cache.load("notes"))[0].title, "Version 2");
  assert.equal((await cache.load("notes", { force: true }))[0].title, "Version 3");
});

test("public content survives reloads and empty collections remain cached", async () => {
  const saved = new Map();
  const storage = () => ({ getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) });
  const first = createContentCache({ storage });
  first.write("notes", [note]);
  first.write("skills", []);
  const restored = createContentCache({ storage, fetcher: () => { throw new Error("Recent content should not refetch."); } });
  assert.equal(restored.peek("notes"), undefined, "storage is not read during server rendering or initial hydration");
  assert.deepEqual(restored.restore("notes"), [note]);
  assert.deepEqual(await restored.load("notes"), [note]);
  assert.deepEqual(await restored.load("skills"), []);
});

test("admin edits supersede older requests and update persisted public content", async () => {
  const response = deferred();
  const cache = createContentCache({ storage: () => null, fetcher: () => response.promise });
  const pending = cache.load("notes");
  const edited = { ...note, title: "Edited by admin" };
  cache.write("notes", [edited]);
  response.resolve(Response.json({ posts: [note] }));
  assert.deepEqual(await pending, [edited]);
  assert.deepEqual(await cache.load("notes"), [edited]);
});

test("note mutations invalidate stale storage and pre-mutation responses", async () => {
  const old = deferred();
  const current = deferred();
  let requests = 0;
  const cache = createContentCache({ storage: () => null, fetcher: () => (++requests === 1 ? old.promise : current.promise) });
  const staleRequest = cache.load("notes");
  cache.invalidate("notes");
  const freshRequest = cache.load("notes");
  old.resolve(Response.json({ posts: [note] }));
  current.resolve(Response.json({ posts: [] }));
  assert.deepEqual(await staleRequest, []);
  assert.deepEqual(await freshRequest, []);
  assert.deepEqual(cache.peek("notes"), []);
  assert.equal(requests, 2);
});

test("failed requests can retry, and blocked or corrupt storage never blocks loading", async () => {
  let requests = 0;
  const cache = createContentCache({ storage: () => { throw new Error("Storage disabled"); }, fetcher: async () => {
    return ++requests === 1 ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json({ posts: [note] });
  } });
  await assert.rejects(cache.load("notes"), /Unavailable/);
  assert.equal(cache.peek("notes"), undefined);
  assert.deepEqual(await cache.load("notes"), [note]);
  const corrupt = createContentCache({ storage: () => ({ getItem: () => "invalid JSON" }), fetcher: async () => Response.json({ skills: [] }) });
  assert.deepEqual(await corrupt.load("skills"), []);
});

test("education reads use the education endpoint and admin changes replace cached cards", async () => {
  let requests = 0;
  const cache = createContentCache({ storage: () => null, fetcher: async url => {
    requests++;
    assert.equal(url, "/.netlify/functions/portfolio-content?type=education");
    return Response.json({ education: [{ id: "education-1", title: "Degree", period: "2024 – Present", institution: "University" }] });
  } });
  const items = await cache.load("education");
  assert.equal(items[0].title, "Degree");
  cache.write("education", [{ ...items[0], title: "Updated degree" }]);
  assert.equal((await cache.load("education"))[0].title, "Updated degree");
  cache.write("education", []);
  assert.deepEqual(await cache.load("education"), []);
  assert.equal(requests, 1);
});
