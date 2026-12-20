import "dotenv/config";
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { createMailer, emailSettings } from "./_email.js";
import { adminSessionSeconds, adminSessionToken, hashAdminToken, setupAdminAuth, verifyAdminSession } from "./_admin-auth.js";

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const response = (statusCode, data, extraHeaders = {}) => ({
  statusCode,
  headers: { ...headers, ...extraHeaders },
  body: JSON.stringify(data),
});

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase().slice(0, 254);
}

function hashCode(email, code, secret) {
  return createHmac("sha256", secret).update(`${email}:${code}`).digest("hex");
}

function sameHash(a, b) {
  const first = Buffer.from(a || "", "hex");
  const second = Buffer.from(b || "", "hex");
  return first.length === second.length && first.length > 0 && timingSafeEqual(first, second);
}

function requesterIp(event) {
  return String(event.headers?.["x-nf-client-connection-ip"] || "unknown").slice(0, 80);
}

function sessionCookie(event, token, maxAge) {
  const host = String(event.headers?.host || "");
  const secure = host.includes("localhost") || host.startsWith("127.0.0.1") ? "" : "; Secure";
  return `janudha_admin_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

function otpEmail(code) {
  return {
    subject: `${code} is your Janudha admin verification code`,
    text: `Your Janudha admin verification code is ${code}. It expires in 15 minutes. If you requested more than one code, any unexpired code will work until you sign in. If you did not request this code, you can ignore this email.`,
    html: `
      <div style="background:#f5f5f7;padding:40px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1d1d1f">
        <div style="max-width:520px;margin:0 auto;background:#fff;border-radius:24px;padding:36px;text-align:center">
          <div style="font-size:13px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#0071e3">Janudha Admin</div>
          <h1 style="font-size:28px;letter-spacing:-.03em;margin:18px 0 8px">Verification code</h1>
          <p style="color:#6e6e73;line-height:1.6;margin:0">Use this one-time code to sign in. It expires in 15 minutes.</p>
          <div style="font-size:38px;font-weight:700;letter-spacing:.2em;margin:30px 0;color:#1d1d1f">${code}</div>
          <p style="font-size:12px;color:#86868b;line-height:1.5;margin:0">If you didn’t request this code, you can safely ignore this email.</p>
        </div>
      </div>
    `,
  };
}

async function handleEvent(event, database) {
  if (event.httpMethod !== "POST") return response(405, { error: "Method not allowed." });

  const connectionString = process.env.NEON_DB_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  const adminEmail = normalizeEmail(process.env.ADMIN_EMAIL);
  const { user: mailUser, pass: mailPass } = emailSettings();
  const otpSecret = process.env.OTP_SECRET;
  if (!connectionString || !adminEmail) {
    return response(500, { error: "Admin email verification is not fully configured." });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return response(400, { error: "Invalid request." });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return response(400, { error: "Invalid request." });
  if ((body.action === "requestOtp" && (!mailUser || !mailPass || !otpSecret)) ||
      (body.action === "verifyOtp" && !otpSecret)) {
    return response(500, { error: "Admin email verification is not fully configured." });
  }

  const sql = database(connectionString);
  try {
    await setupAdminAuth(sql);
    await sql`DELETE FROM admin_otp_codes WHERE expires_at < NOW() - INTERVAL '1 day'`;

    if (body.action === "requestOtp") {
      const email = normalizeEmail(body.email);
      if (!email || email !== adminEmail) {
        return response(200, { ok: true, message: "If this email is authorized, a verification code has been sent." });
      }

      const ip = requesterIp(event);
      const recent = await sql`
        SELECT id FROM admin_otp_codes
        WHERE email=${email} AND created_at > NOW() - INTERVAL '60 seconds'
        LIMIT 1
      `;
      if (recent.length) return response(429, { error: "A code was recently sent. Enter that code or wait one minute to request another.", canVerify: true });
      const requestWindow = await sql`
        SELECT COUNT(*)::INTEGER AS count FROM admin_otp_codes
        WHERE email=${email} AND created_at > NOW() - INTERVAL '2 minutes'
      `;
      if (requestWindow[0]?.count >= 3) {
        return response(
          429,
          { error: "Too many codes requested. Please wait two minutes and try again.", retryAfterSeconds: 120 },
          { "Retry-After": "120" },
        );
      }

      const code = randomInt(100000, 1000000).toString();
      const codeHash = hashCode(email, code, otpSecret);
      const [record] = await sql`
        INSERT INTO admin_otp_codes (email, code_hash, requester_ip, expires_at)
        VALUES (${email}, ${codeHash}, ${ip}, NOW() + INTERVAL '15 minutes')
        RETURNING id
      `;

      const transporter = createMailer();
      try {
        const delivery = await transporter.sendMail({
          from: mailUser,
          to: adminEmail,
          ...otpEmail(code),
        });
        if (!delivery.accepted?.length) throw new Error("Recipient was not accepted.");
      } catch (error) {
        await sql`DELETE FROM admin_otp_codes WHERE id=${record.id}`;
        console.error("Admin OTP email failed:", error.code || "SMTP_ERROR");
        return response(502, { error: "The verification email could not be sent." });
      }

      return response(200, { ok: true, message: "Verification code sent." });
    }

    if (body.action === "verifyOtp") {
      const email = normalizeEmail(body.email);
      const code = String(body.code || "").replace(/\D/g, "").slice(0, 6);
      if (email !== adminEmail || code.length !== 6) {
        return response(401, { error: "Invalid or expired verification code." });
      }

      const records = await sql`
        SELECT id, code_hash, attempts FROM admin_otp_codes
        WHERE email=${email} AND consumed_at IS NULL AND expires_at > NOW() AND attempts < 5
        ORDER BY created_at DESC
        LIMIT 5
      `;
      const providedHash = hashCode(email, code, otpSecret);
      const record = records.find((candidate) => sameHash(candidate.code_hash, providedHash));
      if (!record) {
        if (records.length) await sql`
          UPDATE admin_otp_codes SET attempts=LEAST(attempts + 1, 5)
          WHERE email=${email} AND consumed_at IS NULL AND expires_at > NOW() AND attempts < 5
        `;
        return response(401, { error: "Invalid or expired verification code." });
      }

      const consumed = await sql`
        UPDATE admin_otp_codes SET consumed_at=NOW()
        WHERE id=${record.id} AND consumed_at IS NULL AND expires_at > NOW() AND attempts < 5
        RETURNING id
      `;
      if (!consumed.length) return response(401, { error: "Invalid or expired verification code." });
      await sql`
        UPDATE admin_otp_codes SET consumed_at=NOW()
        WHERE email=${email} AND consumed_at IS NULL
      `;
      await sql`DELETE FROM admin_sessions WHERE expires_at <= NOW()`;
      const token = randomBytes(32).toString("base64url");
      const tokenHash = hashAdminToken(token);
      const [session] = await sql`
        INSERT INTO admin_sessions (email, token_hash, expires_at)
        VALUES (${email}, ${tokenHash}, NOW() + (${adminSessionSeconds} * INTERVAL '1 second'))
        RETURNING expires_at
      `;
      return response(
        200,
        { ok: true, expiresAt: session.expires_at },
        { "Set-Cookie": sessionCookie(event, token, adminSessionSeconds) },
      );
    }

    if (body.action === "verifySession") {
      const valid = await verifyAdminSession(sql, event);
      return valid ? response(200, { ok: true }) : response(401, { error: "Session expired." });
    }

    if (body.action === "logout") {
      const token = adminSessionToken(event);
      if (token) {
        const tokenHash = hashAdminToken(token);
        await sql`DELETE FROM admin_sessions WHERE token_hash=${tokenHash}`;
      }
      return response(200, { ok: true }, { "Set-Cookie": sessionCookie(event, "", 0) });
    }

    return response(400, { error: "Unknown action." });
  } catch (error) {
    console.error("Admin auth function error:", error);
    return response(500, { error: "Authentication is temporarily unavailable. Please try again." });
  }
}

export function createAdminAuthHandler({ database = neon } = {}) {
  return event => handleEvent(event, database);
}

export const handler = createAdminAuthHandler();
