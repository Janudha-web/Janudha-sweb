import { useEffect, useState } from "react";
import { defaultContent } from "./content-model.js";
import { contentCache } from "./content-cache.js";

export const contentEndpoint = "/.netlify/functions/portfolio-content";

export async function getPortfolioContent(type, signal, { force = false } = {}) {
  const items = await contentCache.load(type, { force });
  if (signal?.aborted) throw new DOMException("Request cancelled.", "AbortError");
  return items;
}

export function usePortfolioContent(type) {
  const [items, setItems] = useState(() => contentCache.peek(type) ?? defaultContent(type));
  useEffect(() => {
    let active = true;
    const cached = contentCache.restore(type);
    if (cached !== undefined) setItems(cached);
    getPortfolioContent(type).then(result => { if (active) setItems(result); }).catch(() => {
      // Keep the prerendered portfolio available when the database is offline.
    });
    return () => { active = false; };
  }, [type]);
  useEffect(() => {
    if (!window.location.hash) return;
    try {
      document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView({ block: "start" });
    } catch {
      // Ignore malformed URL fragments, as the main route scroller does.
    }
  }, [items]);
  return items;
}
