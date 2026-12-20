import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { defaultContent } from "../src/content-model.js";

test("About education handles empty, single, and reordered collections using the existing cards", async t => {
  const directory = await mkdtemp(resolve(".prerender-education-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await build({ configFile: false, plugins: [react()], logLevel: "silent",
    build: { ssr: "src/Portfolio.jsx", outDir: directory, emptyOutDir: true,
      rollupOptions: { output: { entryFileNames: "education.mjs" } } } });
  const { EducationSection } = await import(pathToFileURL(join(directory, "education.mjs")));
  const render = items => renderToStaticMarkup(createElement(EducationSection, { items }));
  assert.equal(render([]), "");
  const initial = defaultContent("education");
  const html = render(initial);
  assert.ok(html.includes('id="education"'));
  assert.equal((html.match(/class="education-card"/g) || []).length, 4);
  assert.ok(html.includes("Fourth year · Sep 2024 – Present"));
  assert.ok(html.includes("Higher National Diploma in Computer System Design"));
  const single = render([initial[4]]);
  assert.ok(single.includes('class="degree-feature"'));
  assert.ok(!single.includes("Fourth year"));
  assert.ok(!single.includes('class="education-grid"'));
  const reordered = render([...initial].reverse());
  assert.ok(reordered.indexOf(initial[4].title) < reordered.indexOf(initial[0].title));
});
