import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createNotesHandler } from "../src/functions/posts.js";
import { setupAdminAuth, hashAdminToken } from "../src/functions/_admin-auth.js";

test("Notes reads use one query while preserving initialization, admin CRUD, and replies", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const queries = [];
  const sql = async (strings, ...values) => {
    const query = strings.reduce((result, part, index) => result + (index ? `$${index}` : "") + part, "");
    queries.push(query);
    return (await db.query(query, values)).rows;
  };
  for (const [key, value] of Object.entries({ NEON_DB_URL: "postgres://isolated-notes-test", ADMIN_EMAIL: "admin@example.com" })) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => original === undefined ? delete process.env[key] : process.env[key] = original);
  }
  const handler = createNotesHandler({ database: () => sql });
  const call = (httpMethod = "GET", body = {}, queryStringParameters = {}, admin = false) => handler({
    httpMethod, body: JSON.stringify(body), queryStringParameters,
    headers: { cookie: admin ? "janudha_admin_session=notes-test-session" : "" },
  });
  const read = async () => {
    queries.length = 0;
    const response = await call();
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(queries.length, 1, "an initialized feed must perform exactly one database query");
    assert.match(queries[0], /^\s*SELECT/);
    return JSON.parse(response.body).posts;
  };

  const initialized = await call();
  assert.equal(initialized.statusCode, 200, initialized.body);
  assert.deepEqual(JSON.parse(initialized.body).posts, []);
  assert.equal((await db.query("SELECT to_regclass('admin_sessions') AS table_name")).rows[0].table_name, null, "public reads do not initialize admin authentication tables");
  assert.deepEqual(await read(), []);
  assert.equal((await call("POST", { title: "Unauthorized", content: "Denied" })).statusCode, 401);
  await setupAdminAuth(sql);
  await sql`INSERT INTO admin_sessions (email, token_hash, expires_at)
    VALUES ('admin@example.com', ${hashAdminToken("notes-test-session")}, NOW() + INTERVAL '1 hour')`;
  const created = await call("POST", { title: "New note", content: "<p>A note</p><script>alert(1)</script>" }, {}, true);
  assert.equal(created.statusCode, 201, created.body);
  const post = JSON.parse(created.body).post;
  assert.ok(!post.content.includes("<script"));
  assert.equal((await read())[0].title, "New note");
  const reply = await call("POST", { action: "reply", postId: post.id, name: "Visitor", message: "Hello" });
  assert.equal(reply.statusCode, 201, reply.body);
  assert.equal((await read())[0].replies.length, 1);
  const updated = await call("PUT", { title: "Updated note", content: "<p>Updated</p>" }, { id: post.id }, true);
  assert.equal(updated.statusCode, 200, updated.body);
  assert.equal((await read())[0].title, "Updated note");
  assert.equal((await call("DELETE", {}, { id: post.id }, true)).statusCode, 200);
  assert.deepEqual(await read(), []);
});
