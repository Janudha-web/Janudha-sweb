import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createPortfolioContentHandler } from "../src/functions/portfolio-content.js";
import { setupAdminAuth, hashAdminToken } from "../src/functions/_admin-auth.js";
import { defaultContent } from "../src/content-model.js";

const data = response => JSON.parse(response.body);

test("portfolio content uses PostgreSQL persistence and the existing admin session", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const queries = [];
  const sql = async (strings, ...values) => {
    const query = strings.reduce((result, part, index) => result + (index ? `$${index}` : "") + part, "");
    queries.push(query);
    return (await db.query(query, values)).rows;
  };
  for (const [key, value] of Object.entries({ NEON_DB_URL: "postgres://isolated-test", ADMIN_EMAIL: "admin@example.com" })) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => original === undefined ? delete process.env[key] : process.env[key] = original);
  }
  const handler = createPortfolioContentHandler({ database: () => sql });
  const call = (type, method = "GET", body, id, token = "") => handler({
    httpMethod: method, queryStringParameters: { type, id },
    headers: { cookie: token ? `janudha_admin_session=${token}` : "" }, body: JSON.stringify(body),
  });
  await setupAdminAuth(sql);
  await sql`INSERT INTO admin_sessions (email, token_hash, expires_at)
    VALUES ('admin@example.com', ${hashAdminToken("valid-test-session")}, NOW() + INTERVAL '1 hour')`;
  const admin = (type, method, body, id) => call(type, method, body, id, "valid-test-session");

  await t.test("public reads seed existing content exactly once", async () => {
    for (const type of ["skills", "projects"]) {
      const response = await call(type);
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(data(response)[type], defaultContent(type));
      assert.deepEqual(data(await call(type))[type], defaultContent(type));
      assert.equal(response.headers["Cache-Control"], "no-store");
    }
  });

  await t.test("initialized skills and projects each need one read and no schema setup", async () => {
    for (const type of ["skills", "projects"]) {
      queries.length = 0;
      assert.equal((await call(type)).statusCode, 200);
      assert.equal(queries.length, 1);
      assert.match(queries[0], /^\s*SELECT/);
    }
  });

  await t.test("mutations reject missing, invalid, expired, and mismatched sessions", async () => {
    await sql`INSERT INTO admin_sessions (email, token_hash, expires_at) VALUES
      ('admin@example.com', ${hashAdminToken("expired")}, NOW() - INTERVAL '1 hour'),
      ('someone@example.com', ${hashAdminToken("wrong-admin")}, NOW() + INTERVAL '1 hour')`;
    for (const type of ["skills", "projects"]) {
      for (const method of ["POST", "PUT", "DELETE"]) {
        for (const token of ["", "invalid", "expired", "wrong-admin"]) {
          assert.equal((await call(type, method, defaultContent(type)[0], "missing", token)).statusCode, 401);
        }
      }
      assert.equal(data(await call(type))[type].length, 4);
    }
  });

  await t.test("skills support create, edit, sorted public reads, and deletion", async () => {
    const input = { title: "New capability", text: "A description.", items: ["Testing", "Delivery", "Testing"], icon: "code", theme: 3, sortOrder: 0 };
    const created = await admin("skills", "POST", input);
    assert.equal(created.statusCode, 201, created.body);
    const skill = data(created).item;
    assert.deepEqual(skill.items, ["Testing", "Delivery"]);
    assert.equal(data(await call("skills")).skills[0].id, skill.id);
    const updated = await admin("skills", "PUT", { ...skill, title: "Updated", items: ["SQL"], icon: "database", theme: 1, sortOrder: 9 }, skill.id);
    assert.equal(updated.statusCode, 200, updated.body);
    const current = data(await call("skills")).skills;
    assert.equal(current.at(-1).title, "Updated");
    assert.deepEqual(current.at(-1).items, ["SQL"]);
    assert.equal((await admin("skills", "DELETE", undefined, skill.id)).statusCode, 200);
    assert.equal((await admin("skills", "DELETE", undefined, skill.id)).statusCode, 404);
    assert.equal(data(await call("skills")).skills.length, 4);
  });

  await t.test("project images and content persist, can be replaced, and can be removed", async () => {
    const input = { ...defaultContent("projects")[0], title: "A new project", imageUrl: "https://example.com/project.png", imageAlt: "Project dashboard", sortOrder: 10 };
    const created = await admin("projects", "POST", input);
    assert.equal(created.statusCode, 201, created.body);
    const project = data(created).item;
    assert.notEqual(project.id, input.id);
    let updated = await admin("projects", "PUT", { ...project, title: "Updated project", imageUrl: "https://example.com/replaced.webp", tags: ["React"], languages: ["JavaScript"] }, project.id);
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(data(await call("projects")).projects.at(-1).imageUrl, "https://example.com/replaced.webp");
    updated = await admin("projects", "PUT", { ...data(updated).item, imageUrl: "", imageAlt: "" }, project.id);
    assert.equal(data(updated).item.imageUrl, "");
    assert.equal((await admin("projects", "DELETE", undefined, project.id)).statusCode, 200);
  });

  await t.test("updates and deletion cannot target another collection", async () => {
    assert.equal((await admin("skills", "PUT", defaultContent("skills")[0], "project-1")).statusCode, 404);
    assert.equal((await admin("skills", "DELETE", undefined, "project-1")).statusCode, 404);
    assert.equal((await admin("projects", "PUT", defaultContent("projects")[0], "missing")).statusCode, 404);
    assert.equal(data(await call("projects")).projects.length, 4);
  });

  await t.test("invalid bodies and image schemes are rejected without changing records", async () => {
    const skill = defaultContent("skills")[0];
    const project = defaultContent("projects")[0];
    for (const changes of [{ title: " " }, { title: "x".repeat(161) }, { items: [] }, { items: [null] }, { items: Array(51).fill("SQL") }, { text: {} }, { icon: "unknown" }, { theme: 9 }, { sortOrder: -1 }, { sortOrder: 1.5 }, { sortOrder: "1" }]) {
      assert.equal((await admin("skills", "POST", { ...skill, ...changes })).statusCode, 400, JSON.stringify(changes));
    }
    for (const imageUrl of ["javascript:alert(1)", "data:image/png;base64,AAAA", "//example.com/image.png", "http://example.com/image.png", "https://user:pass@example.com/image.png", "invalid"]) {
      assert.equal((await admin("projects", "POST", { ...project, imageUrl })).statusCode, 400, imageUrl);
    }
    for (const body of [null, [], 42, "invalid"]) assert.equal((await admin("skills", "POST", body)).statusCode, 400);
    assert.equal((await handler({ httpMethod: "POST", headers: { cookie: "janudha_admin_session=valid-test-session" }, queryStringParameters: { type: "skills" }, body: "{" })).statusCode, 400);
    assert.equal((await admin("skills", "PUT", skill)).statusCode, 400);
    assert.equal((await admin("skills", "DELETE", undefined, "'; DROP TABLE portfolio_entries;--")).statusCode, 400);
    assert.equal((await call("unknown")).statusCode, 400);
    assert.equal((await call("skills", "PATCH")).statusCode, 405);
    assert.equal(data(await call("skills")).skills.length, 4);
  });

  await t.test("deleting every entry stays empty on subsequent reads", async () => {
    for (const type of ["skills", "projects"]) {
      for (const item of data(await call(type))[type]) assert.equal((await admin(type, "DELETE", undefined, item.id)).statusCode, 200);
      assert.deepEqual(data(await call(type))[type], []);
      queries.length = 0;
      assert.deepEqual(data(await call(type))[type], []);
      assert.equal(queries.length, 1, "empty collections must not run seeding again");
    }
  });
});

test("database failures return a safe error", async t => {
  const original = process.env.NEON_DB_URL;
  process.env.NEON_DB_URL = "postgres://isolated-test";
  t.after(() => original === undefined ? delete process.env.NEON_DB_URL : process.env.NEON_DB_URL = original);
  t.mock.method(console, "error", () => {});
  const handler = createPortfolioContentHandler({ database: () => async () => { throw new Error("private database credentials"); } });
  const response = await handler({ httpMethod: "GET", queryStringParameters: { type: "skills" } });
  assert.equal(response.statusCode, 500);
  assert.ok(!response.body.includes("private database credentials"));
});
