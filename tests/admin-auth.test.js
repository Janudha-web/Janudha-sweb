import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { PGlite } from "@electric-sql/pglite";
import { createAdminAuthHandler } from "../src/functions/admin-auth.js";
import { hashAdminToken, verifyAdminSession } from "../src/functions/_admin-auth.js";
import { checkAdminSession } from "../src/admin-session.js";

test("admin email login keeps a session for 30 minutes across reloads", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = async (strings, ...values) => (await db.query(
    strings.reduce((query, part, index) => query + (index ? `$${index}` : "") + part, ""), values,
  )).rows;
  for (const [key, value] of Object.entries({
    NEON_DB_URL: "postgres://isolated-auth-test", ADMIN_EMAIL: "admin@example.com",
    EMAIL_USER: "sender@example.com", EMAIL_PASS: "test-app-password", OTP_SECRET: "isolated-test-secret",
  })) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => original === undefined ? delete process.env[key] : process.env[key] = original);
  }
  const event = (body, cookie = "") => ({ httpMethod: "POST", headers: { host: "janudha.netlify.app", cookie }, body: JSON.stringify(body) });
  const auth = createAdminAuthHandler({ database: () => sql });
  let code;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async message => {
    assert.equal(message.to, "admin@example.com");
    code = message.subject.match(/^\d{6}/)[0];
    return { accepted: [message.to] };
  } }));
  assert.equal((await auth(event({ action: "requestOtp", email: "admin@example.com" }))).statusCode, 200);
  const login = await auth(event({ action: "verifyOtp", email: "admin@example.com", code }));
  assert.equal(login.statusCode, 200, login.body);
  const cookie = login.headers["Set-Cookie"].split(";")[0];
  const tokenHash = hashAdminToken(decodeURIComponent(cookie.split("=")[1]));
  const sessionEvent = () => event({ action: "verifySession" }, cookie);
  const [original] = await sql`SELECT created_at, expires_at FROM admin_sessions WHERE token_hash=${tokenHash}`;

  await t.test("cookie and database expiry agree on 1800 seconds", () => {
    assert.match(login.headers["Set-Cookie"], /Max-Age=1800(?:;|$)/);
    assert.match(login.headers["Set-Cookie"], /HttpOnly/);
    assert.match(login.headers["Set-Cookie"], /SameSite=Strict/);
    assert.match(login.headers["Set-Cookie"], /; Secure/);
    assert.equal((new Date(original.expires_at) - new Date(original.created_at)) / 1000, 1800);
    assert.equal(new Date(JSON.parse(login.body).expiresAt).getTime(), new Date(original.expires_at).getTime());
  });

  await t.test("reloads and navigation validate the same session without resetting expiry", async () => {
    for (let index = 0; index < 3; index++) {
      const freshHandler = createAdminAuthHandler({ database: () => sql });
      const response = await freshHandler(sessionEvent());
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.headers["Set-Cookie"], undefined);
    }
    const [current] = await sql`SELECT expires_at FROM admin_sessions WHERE token_hash=${tokenHash}`;
    assert.equal(new Date(current.expires_at).getTime(), new Date(original.expires_at).getTime());
    assert.equal((await auth(event({ action: "verifyOtp", email: "admin@example.com", code }))).statusCode, 401, "the email code is still single-use");
  });

  await t.test("session checks do not depend on mail delivery configuration", async () => {
    const saved = Object.fromEntries(["EMAIL_USER", "EMAIL_PASS", "OTP_SECRET"].map(key => [key, process.env[key]]));
    try {
      for (const key of Object.keys(saved)) delete process.env[key];
      assert.equal((await auth(sessionEvent())).statusCode, 200);
    } finally { Object.assign(process.env, saved); }
  });

  await t.test("sessions remain valid before 30 minutes and expire at the boundary", async () => {
    await sql`UPDATE admin_sessions SET created_at=NOW() - INTERVAL '29 minutes' WHERE token_hash=${tokenHash}`;
    assert.equal((await auth(sessionEvent())).statusCode, 200);
    await sql`UPDATE admin_sessions SET created_at=NOW() - INTERVAL '30 minutes' WHERE token_hash=${tokenHash}`;
    assert.equal((await auth(sessionEvent())).statusCode, 401);
    assert.equal(await verifyAdminSession(sql, sessionEvent()), false, "every protected endpoint uses the same lifetime check");
  });

  await t.test("legacy long-lived tokens also obey the 30-minute limit", async () => {
    await sql`UPDATE admin_sessions SET created_at=NOW() - INTERVAL '31 minutes', expires_at=NOW() + INTERVAL '10 years' WHERE token_hash=${tokenHash}`;
    assert.equal((await auth(sessionEvent())).statusCode, 401);
    await sql`UPDATE admin_sessions SET created_at=NOW(), expires_at=NOW() - INTERVAL '1 second' WHERE token_hash=${tokenHash}`;
    assert.equal((await auth(sessionEvent())).statusCode, 401);
  });

  await t.test("explicit logout still clears the cookie and revokes the token", async () => {
    await sql`UPDATE admin_sessions SET created_at=NOW(), expires_at=NOW() + INTERVAL '30 minutes' WHERE token_hash=${tokenHash}`;
    const loggedOut = await auth(event({ action: "logout" }, cookie));
    assert.equal(loggedOut.statusCode, 200);
    assert.match(loggedOut.headers["Set-Cookie"], /Max-Age=0(?:;|$)/);
    assert.equal((await auth(sessionEvent())).statusCode, 401);
  });
});

test("the browser distinguishes expired sessions from temporary failures", async t => {
  const mocked = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.credentials, "same-origin");
    assert.equal(JSON.parse(options.body).action, "verifySession");
    return Response.json({ ok: true });
  });
  assert.equal(await checkAdminSession(), true);
  mocked.mock.mockImplementation(async () => Response.json({ error: "Session expired." }, { status: 401 }));
  assert.equal(await checkAdminSession(), false);
  mocked.mock.mockImplementation(async () => Response.json({ error: "Temporarily unavailable." }, { status: 500 }));
  await assert.rejects(checkAdminSession(), /could not be checked/);
  mocked.mock.mockImplementation(async () => { throw new TypeError("Network unavailable"); });
  await assert.rejects(checkAdminSession(), /Network unavailable/);
});
