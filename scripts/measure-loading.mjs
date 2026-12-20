// Read-only measurement against a running local or deployed application.
const base = new URL(process.argv[2] || "http://localhost:5173");
const paths = [
  ["Notes", "/.netlify/functions/posts"],
  ["Projects", "/.netlify/functions/portfolio-content?type=projects"],
  ["Skills", "/.netlify/functions/portfolio-content?type=skills"],
  ["Education", "/.netlify/functions/portfolio-content?type=education"],
];
for (const [page, path] of paths) {
  const started = performance.now();
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(30000) });
  const body = await response.arrayBuffer();
  console.log(JSON.stringify({ page, status: response.status, milliseconds: Math.round(performance.now() - started), bytes: body.byteLength }));
  if (!response.ok) process.exitCode = 1;
}
