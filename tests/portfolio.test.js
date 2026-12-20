import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createPortfolioContentHandler } from "../src/functions/portfolio-content.js";
import { setupAdminAuth, hashAdminToken } from "../src/functions/_admin-auth.js";
import { contentTypes, defaultContent, moveContent } from "../src/content-model.js";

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
    for (const type of contentTypes) {
      const response = await call(type);
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(data(response)[type], defaultContent(type));
      assert.deepEqual(data(await call(type))[type], defaultContent(type));
      assert.equal(response.headers["Cache-Control"], "no-store");
    }
  });

  await t.test("initialized collections each need one read and no schema setup", async () => {
    for (const type of contentTypes) {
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
    for (const type of contentTypes) {
      for (const method of ["POST", "PUT", "DELETE"]) {
        for (const token of ["", "invalid", "expired", "wrong-admin"]) {
          assert.equal((await call(type, method, defaultContent(type)[0], "missing", token)).statusCode, 401);
        }
      }
      assert.equal(data(await call(type))[type].length, defaultContent(type).length);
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
    assert.equal((await admin("education", "PUT", defaultContent("education")[0], "project-1")).statusCode, 404);
    assert.equal((await admin("skills", "DELETE", undefined, "education-1")).statusCode, 404);
  });

  await t.test("education qualifications and featured labels support creation, editing, clearing, and deletion", async () => {
    const input = { title: "New qualification", period: "2025 – 2026", institution: "Example University", detail: "Course details.", status: "Completed", badge: "Example University × Partner", sortOrder: 0 };
    const created = await admin("education", "POST", { ...input, id: "project-1", tags: ["ignored"] });
    assert.equal(created.statusCode, 201, created.body);
    const item = data(created).item;
    assert.notEqual(item.id, "project-1");
    assert.ok(!("tags" in item));
    assert.deepEqual(data(await call("education")).education[0], item);
    const updated = await admin("education", "PUT", { ...item, title: "Updated qualification", period: "2026 – Present", institution: "Updated University", detail: "Updated course details.", status: "In progress", badge: "Updated badge", sortOrder: 10 }, item.id);
    assert.equal(updated.statusCode, 200, updated.body);
    assert.deepEqual(data(await call("education")).education.at(-1), data(updated).item);
    const cleared = await admin("education", "PUT", { title: "Updated qualification", period: "2026 – Present", institution: "Updated University", sortOrder: 10 }, item.id);
    assert.equal(cleared.statusCode, 200, cleared.body);
    assert.equal(data(cleared).item.detail, "");
    assert.equal(data(cleared).item.status, "");
    assert.equal(data(cleared).item.badge, "");
    assert.equal((await admin("education", "DELETE", undefined, item.id)).statusCode, 200);
    assert.equal(data(await call("education")).education.length, 5);
  });

  await t.test("education rejects missing, invalid, and oversized fields", async () => {
    const original = data(await call("education")).education;
    const entry = defaultContent("education")[0];
    for (const changes of [{ title: "" }, { period: " " }, { institution: "" }, { period: "x".repeat(161) }, { institution: "x".repeat(301) }, { detail: "x".repeat(3001) }, { status: "x".repeat(101) }, { badge: "x".repeat(201) }, { period: [] }, { institution: {} }, { detail: 12 }, { sortOrder: -1 }]) {
      const invalid = await admin("education", "POST", { ...entry, ...changes });
      assert.equal(invalid.statusCode, 400, invalid.body);
    }
    assert.deepEqual(data(await call("education")).education, original);
  });

  await t.test("projects, skills, and education can move to the top, bottom, and arbitrary positions", async () => {
    for (const type of contentTypes) {
      const original = data(await call(type))[type];
      const allIds = original.map(item => item.id);
      const [a, b, c, ...tail] = allIds;
      for (const ids of [[allIds.at(-1), ...allIds.slice(0, -1)], allIds, [b, c, a, ...tail], [b, a, c, ...tail], [...allIds].reverse()]) {
        const saved = await admin(type, "POST", { action: "reorder", ids });
        assert.equal(saved.statusCode, 200, saved.body);
        assert.deepEqual(data(saved)[type].map(item => item.id), ids);
        const publicItems = data(await call(type))[type];
        assert.deepEqual(publicItems.map(item => item.id), ids);
        assert.deepEqual(publicItems.map(item => item.sortOrder), original.map((_, index) => index + 1));
        for (const item of publicItems) {
          const before = original.find(entry => entry.id === item.id);
          assert.deepEqual(item, { ...before, sortOrder: item.sortOrder }, "reordering preserves content and images");
        }
      }
      const reloadedHandler = createPortfolioContentHandler({ database: () => sql });
      const reloaded = await reloadedHandler({ httpMethod: "GET", queryStringParameters: { type } });
      assert.deepEqual(data(reloaded)[type].map(item => item.id), [...allIds].reverse());
    }
  });

  await t.test("reordering requires a valid admin session", async () => {
    for (const type of contentTypes) {
      const before = data(await call(type))[type];
      for (const token of ["", "invalid", "expired", "wrong-admin"]) {
        const denied = await call(type, "POST", { action: "reorder", ids: before.map(item => item.id).reverse() }, undefined, token);
        assert.equal(denied.statusCode, 401);
      }
      assert.deepEqual(data(await call(type))[type], before);
    }
  });

  await t.test("invalid or stale reorder lists cannot partially change the collection", async () => {
    for (const type of contentTypes) {
      const before = data(await call(type))[type];
      const ids = before.map(item => item.id);
      for (const invalid of [undefined, null, "invalid", [1], [ids[0], ids[0]], ["'; DROP TABLE portfolio_entries;--"], Array(10001).fill(ids[0])]) {
        assert.equal((await admin(type, "POST", { action: "reorder", ids: invalid })).statusCode, 400);
      }
      const otherType = type === "skills" ? "projects" : "skills";
      const otherIds = data(await call(otherType))[otherType].map(item => item.id);
      for (const stale of [[], ids.slice(1), [...ids, "missing"], ["missing", ...ids.slice(1)], otherIds]) {
        assert.equal((await admin(type, "POST", { action: "reorder", ids: stale })).statusCode, 409);
        assert.deepEqual(data(await call(type))[type], before);
      }
      const added = await admin(type, "POST", { ...before[0], title: "Created in another tab" });
      assert.equal(added.statusCode, 201, added.body);
      assert.equal((await admin(type, "POST", { action: "reorder", ids })).statusCode, 409, "detect items added since loading");
      const withNewId = [...ids, data(added).item.id];
      assert.equal((await admin(type, "DELETE", undefined, data(added).item.id)).statusCode, 200);
      assert.equal((await admin(type, "POST", { action: "reorder", ids: withNewId })).statusCode, 409, "detect items deleted since loading");
      assert.deepEqual(data(await call(type))[type], before);
    }
  });

  await t.test("a database failure rolls back the entire reorder", async st => {
    st.mock.method(console, "error", () => {});
    const before = data(await call("projects")).projects;
    await db.exec("ALTER TABLE portfolio_entries ADD CONSTRAINT reorder_test_check CHECK (id <> 'project-3' OR (content->>'sortOrder')::INTEGER <> 3)");
    try {
      const failed = await admin("projects", "POST", { action: "reorder", ids: ["project-1", "project-2", "project-3", "project-4"] });
      assert.equal(failed.statusCode, 500);
      assert.ok(!failed.body.includes("reorder_test_check"), "database internals are not exposed");
      assert.deepEqual(data(await call("projects")).projects, before);
    } finally {
      await db.exec("ALTER TABLE portfolio_entries DROP CONSTRAINT reorder_test_check");
    }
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
    for (const type of contentTypes) {
      for (const item of data(await call(type))[type]) assert.equal((await admin(type, "DELETE", undefined, item.id)).statusCode, 200);
      const emptyReorder = await admin(type, "POST", { action: "reorder", ids: [] });
      assert.equal(emptyReorder.statusCode, 200, emptyReorder.body);
      assert.deepEqual(data(emptyReorder)[type], []);
      assert.deepEqual(data(await call(type))[type], []);
      queries.length = 0;
      assert.deepEqual(data(await call(type))[type], []);
      assert.equal(queries.length, 1, "empty collections must not run seeding again");
    }
  });
});

test("moving a card shifts neighboring cards without changing their content", () => {
  const original = defaultContent("projects");
  const copy = structuredClone(original);
  const firstToLast = moveContent(original, "project-1", 4);
  assert.deepEqual(firstToLast.map(item => item.id), ["project-2", "project-3", "project-4", "project-1"]);
  assert.deepEqual(firstToLast.map(item => item.sortOrder), [1, 2, 3, 4]);
  const toMiddle = moveContent(firstToLast, "project-1", 2);
  assert.deepEqual(toMiddle.map(item => item.id), ["project-2", "project-1", "project-3", "project-4"]);
  assert.deepEqual(original, copy);
  for (const position of [0, -1, 5, 1.5, NaN]) assert.throws(() => moveContent(original, "project-1", position), RangeError);
  assert.throws(() => moveContent(original, "unknown", 1), RangeError);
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
