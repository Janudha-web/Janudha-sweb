# Portfolio content API

Base path: `/.netlify/functions/portfolio-content`.
Every request requires `type=skills`, `type=projects`, or `type=education`. All responses are JSON
with `Cache-Control: no-store`. GET is public; POST, PUT, and DELETE require the
existing admin session cookie (`janudha_admin_session`) or Bearer session token.
The session must be unexpired, less than 30 minutes old, and belong to the
configured `ADMIN_EMAIL`. Successful email-code login issues a 30-minute
HttpOnly cookie and matching database expiry. Navigation and session checks do
not extend the expiry. Explicit logout revokes the session immediately.

| Method | Query | Request | Success |
| --- | --- | --- | --- |
| GET | `type` | None | 200, `{ "<type>": [...] }` |
| POST | `type` | Full content object | 201, `{ "item": { ...content, "id": "..." } }` |
| POST | `type` | `{ "action": "reorder", "ids": ["id-first", "id-second", "..."] }` | 200, `{ "<type>": [...] }` |
| PUT | `type`, `id` | Full replacement content object | 200, `{ "item": { ...content, "id": "..." } }` |
| DELETE | `type`, `id` | None | 200, `{ "ok": true }` |

IDs are assigned by the server. PUT and DELETE only affect the specified
collection. Public records are sorted by `sortOrder` ascending, then ID for ties.
Lower sort orders appear first; numbering on cards follows the resulting order.
Education responses use `{ "education": [...] }`; education uses the same
CRUD, session checks, and reorder contract as skills and projects.

Reordering requires an admin session and the complete list of IDs from that
collection, each appearing exactly once, in the desired top-to-bottom order.
The server saves contiguous positions starting at 1 in one atomic update,
preserving every other content field. Duplicate or invalid IDs return 400.
A missing, added, deleted, or foreign collection ID returns 409 without changing
any positions; refresh the list before trying again. At most 10000 IDs may be
submitted. An initialized empty collection accepts an empty ID list. Successful
reorders return the saved collection so the admin UI and public content cache
use the same order immediately.

Skill request:

```json
{
  "title": "Development & data",
  "text": "Technical foundations for working with software teams and data-driven systems.",
  "items": ["SQL", "Java", "C#"],
  "icon": "database",
  "theme": 1,
  "sortOrder": 2
}
```

Project request:

```json
{
  "title": "Railway Reservation System",
  "category": "Booking & scheduling",
  "description": "A railway reservation system for booking trains and viewing timetables.",
  "tags": ["C#", "Database design"],
  "languages": ["C#"],
  "visual": 0,
  "imageUrl": "https://example.com/project.webp",
  "imageAlt": "The train booking screen",
  "sortOrder": 1
}
```

Common constraints: `title` is nonempty text up to 160 characters; `sortOrder`
is an integer from 0 to 100000. Skill descriptions (`text`) are nonempty text up
to 3000 characters. Skill `items` contain 1–50 nonempty strings of at most 100
characters. Icons: `brain`, `database`, `layers`, `users`, `code`, `chart`,
`briefcase`, `globe`. Themes: 0 blue, 1 purple, 2 peach, 3 green.

Education request (`type=education`):

```json
{
  "title": "Higher National Diploma in Computer System Design",
  "period": "Mar 2023 – Sep 2024",
  "institution": "NIBM",
  "detail": "Second year of the BSc (Hons) IT for Business pathway.",
  "status": "",
  "badge": "",
  "sortOrder": 2
}
```

Education requires a qualification/course title (160 characters maximum),
period (160), and institution (300). `detail` is optional text up to 3000
characters, `status` up to 100, and `badge` up to 200. The first entry is
featured at the top of About; its optional status and badge are displayed in
that feature. All other entries use the existing education card grid. An empty
education collection hides the section without restoring deleted records.

Projects require a category up to 160 characters and a description up to 5000.
`tags` and `languages` are arrays of 0–50 nonempty strings up to 100 characters.
Illustrations (`visual`): 0 railway, 1 ERP, 2 plant, 3 movies. `imageUrl` is empty
or an absolute HTTPS URL up to 2000 characters without embedded credentials;
`imageAlt` is optional text up to 300 characters. Set `imageUrl` to `""` to remove
the image and restore the illustration. Duplicate list values are removed.
Unexpected properties, including IDs in request bodies, are not stored.

Images can be uploaded using the unchanged authenticated POST
`/.netlify/functions/upload-image` with `{ "image": "data:image/...;base64,..." }`.
Save the returned `url` as the project's `imageUrl`. The admin UI accepts JPG,
PNG, WebP, GIF, and AVIF files up to 4 MB, and blocks saving while uploading.

Errors use `{ "error": "..." }`: 400 invalid input/query, 401 invalid or expired
session, 404 missing record or wrong collection, 405 unsupported method,
409 collection changed during reordering, 503
database not configured, 500 database unavailable. An unavailable database is
reported to admin; the public UI retains prerendered résumé defaults.

Each collection is initialized once, atomically, with the existing profile
records. Reads never restore deleted records or reseed an empty collection.
The original Notes and upload endpoints retain their existing contracts.

Initialized public collections are fetched with one SELECT, including empty
collections. Schema creation and seeding run only for missing tables or new
collections. Response headers remain `no-store`; the app itself reuses public
data for 30 seconds, deduplicates concurrent requests, and refreshes stale data
in the background while rendering the cached content. Admin reads force a
refresh, and successful admin edits replace the app's cached collection.

Run `npm test` to reproduce the isolated PostgreSQL contract checks. Live Neon
connectivity and Cloudinary delivery require deployment credentials and are
outside those local checks.
