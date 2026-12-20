const resources = {
  notes: { url: "/.netlify/functions/posts", field: "posts" },
  skills: { url: "/.netlify/functions/portfolio-content?type=skills", field: "skills" },
  projects: { url: "/.netlify/functions/portfolio-content?type=projects", field: "projects" },
  education: { url: "/.netlify/functions/portfolio-content?type=education", field: "education" },
};

// Public content only. Never store authentication or private admin responses.
export function createContentCache({ fetcher = (...args) => fetch(...args), now = Date.now,
  storage = () => typeof window === "undefined" ? null : window.sessionStorage,
  maxAge = 30000 } = {}) {
  const entries = new Map();
  const entryFor = key => {
    if (!resources[key]) throw new Error("Unknown content collection.");
    if (!entries.has(key)) entries.set(key, { data: undefined, updatedAt: 0, version: 0, pending: null });
    return entries.get(key);
  };
  const storageKey = key => `janudha-content-v1:${key}`;
  const valid = data => Array.isArray(data) && data.every(item => item && typeof item === "object" && typeof item.title === "string" && item.id !== undefined);

  function remember(key, data) {
    const entry = entryFor(key);
    entry.data = data;
    entry.updatedAt = now();
    try { storage()?.setItem(storageKey(key), JSON.stringify({ data, updatedAt: entry.updatedAt })); } catch { /* Storage may be full or disabled. */ }
    return data;
  }

  function restore(key) {
    const entry = entryFor(key);
    if (entry.data !== undefined) return entry.data;
    try {
      const saved = JSON.parse(storage()?.getItem(storageKey(key)) || "null");
      if (saved && valid(saved.data) && Number.isFinite(saved.updatedAt) && now() - saved.updatedAt < 86400000) {
        entry.data = saved.data;
        entry.updatedAt = saved.updatedAt;
      }
    } catch { /* Ignore unavailable or invalid stored content. */ }
    return entry.data;
  }

  function load(key, { force = false } = {}) {
    const entry = entryFor(key);
    restore(key);
    if (entry.pending) return entry.pending;
    if (!force && entry.data !== undefined && now() - entry.updatedAt < maxAge) return Promise.resolve(entry.data);
    const version = entry.version;
    const resource = resources[key];
    const pending = (async () => {
      const response = await fetcher(resource.url, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not load content.");
      if (!valid(data[resource.field])) throw new Error("Could not load content.");
      // An admin edit or visitor reply may have completed during this request.
      if (entry.version !== version) return entry.data ?? load(key);
      return remember(key, data[resource.field]);
    })().finally(() => { if (entry.pending === pending) entry.pending = null; });
    entry.pending = pending;
    return pending;
  }

  function write(key, data) {
    const entry = entryFor(key);
    entry.version++;
    entry.pending = null;
    return remember(key, data);
  }

  function invalidate(key) {
    const entry = entryFor(key);
    entry.version++;
    entry.data = undefined;
    entry.updatedAt = 0;
    entry.pending = null;
    try { storage()?.removeItem(storageKey(key)); } catch { /* Storage may be disabled. */ }
  }

  return { peek: key => entryFor(key).data, restore, load, write, invalidate };
}

export const contentCache = createContentCache();

export function prefetchContentForPath(path) {
  const route = path.split(/[?#]/)[0].replace(/^\//, "");
  const key = route === "about" ? "education" : route;
  if (resources[key]) void contentCache.load(key).catch(() => {});
}
