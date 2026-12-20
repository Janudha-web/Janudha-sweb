import "dotenv/config";
import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { verifyAdminSession } from "./_admin-auth.js";
import { contentTypes, defaultContent, skillIconOptions, sortContent } from "../content-model.js";

const response = (statusCode, data) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(data),
});

function text(value, name, max, required = true) {
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) {
    throw new Error(`${name} ${required ? "is required and " : ""}must be text of at most ${max} characters.`);
  }
  return value.trim();
}

function list(value, name, required = true) {
  if (!Array.isArray(value) || value.length > 50 || (required && !value.length)) {
    throw new Error(`${name} must contain ${required ? "1 to " : "at most "}50 values.`);
  }
  return [...new Set(value.map(item => text(item, name, 100)))];
}

function choice(value, name, max) {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new Error(`Choose a valid ${name}.`);
  return value;
}

export function validateContent(type, body) {
  const result = { title: text(body.title, "Title", 160) };
  if (!Number.isInteger(body.sortOrder) || body.sortOrder < 0 || body.sortOrder > 100000) {
    throw new Error("Display order must be a whole number between 0 and 100000.");
  }
  result.sortOrder = body.sortOrder;
  if (type === "skills") {
    result.text = text(body.text, "Description", 3000);
    result.items = list(body.items, "Skills");
    if (!skillIconOptions.includes(body.icon)) throw new Error("Choose a valid skill icon.");
    result.icon = body.icon;
    result.theme = choice(body.theme, "card color", 3);
  } else if (type === "education") {
    result.period = text(body.period, "Period", 160);
    result.institution = text(body.institution, "Institution", 300);
    result.detail = text(body.detail ?? "", "Description", 3000, false);
    result.status = text(body.status ?? "", "Study status", 100, false);
    result.badge = text(body.badge ?? "", "Badge", 200, false);
  } else {
    result.category = text(body.category, "Category", 160);
    result.description = text(body.description, "Description", 5000);
    result.tags = list(body.tags, "Tags", false);
    result.languages = list(body.languages, "Languages", false);
    result.visual = choice(body.visual, "illustration", 3);
    result.imageUrl = text(body.imageUrl ?? "", "Image URL", 2000, false);
    result.imageAlt = text(body.imageAlt ?? "", "Image description", 300, false);
    if (result.imageUrl) {
      let url;
      try { url = new URL(result.imageUrl); } catch { throw new Error("Use a valid HTTPS image URL."); }
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("Use a valid HTTPS image URL.");
    }
  }
  return result;
}

async function setup(sql, type) {
  await sql`CREATE TABLE IF NOT EXISTS portfolio_collections (kind TEXT PRIMARY KEY)`;
  await sql`CREATE TABLE IF NOT EXISTS portfolio_entries (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL REFERENCES portfolio_collections(kind),
    content JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  // The marker and seed rows are inserted atomically. An intentionally emptied
  // collection stays empty, and simultaneous first requests cannot duplicate it.
  await sql`WITH initialized AS (
    INSERT INTO portfolio_collections (kind) VALUES (${type})
    ON CONFLICT DO NOTHING RETURNING kind
  )
  INSERT INTO portfolio_entries (id, kind, content)
  SELECT entry->>'id', ${type}, entry - 'id'
  FROM jsonb_array_elements(${JSON.stringify(defaultContent(type))}::jsonb) AS entry
  WHERE EXISTS (SELECT 1 FROM initialized)
  ON CONFLICT DO NOTHING`;
}

const record = row => ({ ...row.content, id: row.id });

async function readContent(sql, type) {
  const read = () => sql`SELECT e.id, e.content FROM portfolio_collections c
    LEFT JOIN portfolio_entries e ON e.kind=c.kind WHERE c.kind=${type}`;
  let rows;
  try {
    rows = await read();
  } catch (error) {
    if (error.code !== "42P01") throw error;
    // Bootstrap a new installation only; existing collections need one read.
    await setup(sql, type);
    return (await read()).filter(row => row.id !== null);
  }
  if (!rows.length) {
    await setup(sql, type);
    rows = await read();
  }
  // A NULL joined entry marks an initialized, intentionally empty collection.
  return rows.filter(row => row.id !== null);
}

async function reorderContent(sql, type, ids) {
  // Ensure the collection exists before updating it. Established auth tables
  // already exist after login, so moving an item does not repeat auth setup.
  await readContent(sql, type);
  const [result] = await sql`WITH requested AS (
    SELECT id, position::INTEGER FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
      WITH ORDINALITY AS ordered(id, position)
  ), valid AS (
    SELECT (SELECT COUNT(*) FROM requested) =
      (SELECT COUNT(*) FROM portfolio_entries WHERE kind=${type})
      AND NOT EXISTS (
        SELECT id FROM requested EXCEPT SELECT id FROM portfolio_entries WHERE kind=${type}
      ) AS ok
  ), updated AS (
    UPDATE portfolio_entries entry
    SET content=jsonb_set(entry.content, '{sortOrder}', to_jsonb(requested.position)), updated_at=NOW()
    FROM requested, valid
    WHERE valid.ok AND entry.id=requested.id AND entry.kind=${type}
    RETURNING entry.id, entry.content
  )
  SELECT valid.ok, COALESCE(
    (SELECT jsonb_agg(content || jsonb_build_object('id', id)) FROM updated), '[]'::jsonb
  ) AS items FROM valid`;
  return result.ok
    ? response(200, { [type]: sortContent(result.items) })
    : response(409, { error: "This list has changed. Refresh it and try moving the item again." });
}

export function createPortfolioContentHandler({ database = neon } = {}) {
  return async event => {
    const type = event.queryStringParameters?.type;
    if (!contentTypes.includes(type)) return response(400, { error: "Choose skills, projects, or education." });
    if (!["GET", "POST", "PUT", "DELETE"].includes(event.httpMethod)) return response(405, { error: "Method not allowed." });
    const connectionString = process.env.NEON_DB_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!connectionString) return response(503, { error: "Database connection is not configured." });

    try {
      const sql = database(connectionString);
      if (event.httpMethod === "GET") {
        const rows = await readContent(sql, type);
        return response(200, { [type]: sortContent(rows.map(record)) });
      }
      try {
        if (!(await verifyAdminSession(sql, event))) return response(401, { error: "Admin session expired. Please log in again." });
      } catch (error) {
        if (error.code === "42P01") return response(401, { error: "Admin session expired. Please log in again." });
        throw error;
      }
      let content;
      let reorderIds;
      if (["POST", "PUT"].includes(event.httpMethod)) {
        try {
          const body = JSON.parse(event.body || "{}");
          if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request body.");
          if (event.httpMethod === "POST" && body.action === "reorder") {
            const ids = body.ids;
            if (!Array.isArray(ids) || ids.length > 10000 ||
                ids.some(id => typeof id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) ||
                new Set(ids).size !== ids.length) {
              throw new Error("Provide each item ID once in the desired display order.");
            }
            reorderIds = ids;
          } else content = validateContent(type, body);
        } catch (error) {
          return response(400, { error: error instanceof SyntaxError ? "Invalid JSON request." : error.message });
        }
      }
      if (reorderIds !== undefined) return await reorderContent(sql, type, reorderIds);
      const id = event.queryStringParameters?.id;
      if (["PUT", "DELETE"].includes(event.httpMethod) && (!id || !/^[a-zA-Z0-9-]{1,80}$/.test(id))) {
        return response(400, { error: "A valid content ID is required." });
      }
      await setup(sql, type);

      if (event.httpMethod === "POST") {
        const [row] = await sql`INSERT INTO portfolio_entries (id, kind, content)
          VALUES (${randomUUID()}, ${type}, ${JSON.stringify(content)}::jsonb) RETURNING id, content`;
        return response(201, { item: record(row) });
      }
      if (event.httpMethod === "PUT") {
        const [row] = await sql`UPDATE portfolio_entries SET content=${JSON.stringify(content)}::jsonb, updated_at=NOW()
          WHERE id=${id} AND kind=${type} RETURNING id, content`;
        return row ? response(200, { item: record(row) }) : response(404, { error: "Content not found." });
      }
      const rows = await sql`DELETE FROM portfolio_entries WHERE id=${id} AND kind=${type} RETURNING id`;
      return rows.length ? response(200, { ok: true }) : response(404, { error: "Content not found." });
    } catch (error) {
      console.error("Portfolio content error:", error.code || "DATABASE_ERROR");
      return response(500, { error: "Content is temporarily unavailable. Please try again." });
    }
  };
}

export const handler = createPortfolioContentHandler();
