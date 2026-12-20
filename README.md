# Janudha Nethmin Kendangamuwa’s portfolio

An Apple-inspired React portfolio with visual project features, compact navigation, a skills gallery, and responsive layouts, for an aspiring business analyst and NIBM IT for Business undergraduate, based on Janudha’s résumé. The production site URL is **https://janudha.netlify.app**.

## Development

```sh
npm install
cp -n .env.example .env
npm run dev
```

Use Node.js 22.12 or newer to satisfy the dependencies’ engine requirements. The Vite development and preview servers include local Netlify function routes. Configure email credentials in `.env` for the contact form, and Neon database credentials for Notes and admin management; direct email, phone, and LinkedIn links are available on the contact page.

```sh
npm run build
npm run preview
```

Netlify publishes `dist` and runs functions from `src/functions`, as configured in `netlify.toml`.

## Content and SEO

- `src/profile.js` contains résumé-backed profile details, education, skills, and projects shared by the site and SEO.
- `src/seo.js` defines the domain, per-page metadata, and Person, ProfilePage, WebSite, breadcrumb, and project structured data. The profile makes no claim of current employment.
- The build prerenders the React pages into HTML so their content and links are readable without JavaScript, then hydrates the site in the browser.
- Public pages have unique titles, descriptions, canonical URLs, and Open Graph/Twitter cards. `public/janulogo.png` supplies the navigation logo, favicon, touch icon, and social sharing image.
- The build generates `sitemap.xml` and `robots.txt` from the public route list. Update the content date in the generator when profile content changes.
- Admin pages are built with `noindex, nofollow`; missing routes return a 404 on Netlify. Admin paths remain crawlable so search engines can read their `noindex` directives.
- The Google Search Console verification meta tag is included in `index.html`. After verifying the Netlify URL-prefix property, submit `https://janudha.netlify.app/sitemap.xml`.
- Reference contact details from the résumé are not published. Project repository links can be added once Janudha supplies them.

## Notes, skills, projects, education, and admin

- Public feed: `/notes` (old `/posts` links redirect here)
- Admin login: `/admin`
- Protected dashboard: `/admin/dashboard`

The dashboard sidebar includes **Manage skills** and **Manage projects**, alongside the existing Notes tools. Create, edit, preview, and delete skill cards and projects there. Skill cards support a title, description, skill list (one per line), icon, card color, and display order. Projects support a title, category, description, tags, programming languages, display order, an uploaded image or HTTPS image URL, and an image description. Without an image, a project uses one of the original illustrations. Lower display orders appear first; the public cards keep their existing responsive layouts. Skills and featured projects on the homepage also use the managed content.

**Manage education** controls the education section of `/about`. Add, edit, preview, delete, and reorder qualifications, courses, and school entries. Each entry supports a title, period, institution, optional description, study status, and badge. The first entry uses the existing featured qualification design with its own status and badge; remaining entries use the existing card grid. Existing education records are seeded once from `src/profile.js`. Deleting every entry hides the section without restoring the defaults. Education uses the same 30-minute admin session, public caching, and position controls as skills and projects; the About page prefetches it on navigation hover/focus/touch.

The `portfolio_collections` and `portfolio_entries` tables are created automatically in the same Neon database as Notes. Each collection is seeded once from `src/profile.js`, preserving the initial content and designs. Deleting every item leaves that collection empty. The browser loads the saved content on page visits; prerendered HTML and offline fallback content use the résumé defaults from `src/profile.js`. Managed content changes do not require a rebuild for browser visitors, while changes to prerendered defaults still require a build. Project uploads reuse the existing authenticated Cloudinary upload service and its configuration.

Use the up/down arrows beside each project or skill to move it one position, or choose any position in its **Position** menu, including **Top** and **Bottom**. Each move automatically saves the entire collection order and updates the public content cache. Positions are renumbered consecutively, while content and images stay attached to the same record. If the list has changed in another tab, refresh it before reordering again. The server applies each reorder atomically, so a failed save cannot leave only part of the list reordered.

The new content API contract is documented in [`docs/portfolio-content.md`](docs/portfolio-content.md). `npm test` runs contact checks and the portfolio content workflow against an isolated in-memory PostgreSQL instance (PGlite), including default seeding, session authorization, CRUD, sorting, validation, image URL replacement/removal, and empty collections. These tests need no production credentials; they do not verify live Neon or Cloudinary delivery.

Public Notes, Skills, and Projects reads use a single database query once their tables and collections exist; automatic setup runs only when needed. The browser shares concurrent requests and caches public content in memory and session storage for 30 seconds. Stale content renders immediately while refreshing, navigation links prefetch on hover/focus/touch, admin portfolio edits update the cache, and note edits/replies invalidate it. Admin reads force a refresh. Syntax highlighting loads only when viewing a note containing code; feed excerpts and searches do not load the highlighter. Run `npm run check:loading -- http://localhost:5174` (using your server's actual port) for repeatable, read-only API timing measurements. A sleeping Neon database can still add latency to the first uncached request.

Configure `NEON_DB_URL`, `ADMIN_EMAIL`, `CONTACT_EMAIL`, `POSTS_ADMIN_NAME`, `EMAIL_USER`, `EMAIL_PASS`, and `OTP_SECRET`. `CONTACT_EMAIL` receives contact messages and defaults to `ADMIN_EMAIL`; `ADMIN_EMAIL` receives login verification codes. The Gmail app password is normalized to remove spaces. The original `posts` and `post_replies` database tables and functions endpoint are retained, so existing content is preserved. Contact messages are emailed even without a database; when Neon is configured, delivered messages are also archived. Failed email delivery returns an error instead of a false success. Admin access uses a single-use email code and a server-side session. Image uploads require Cloudinary credentials (individual keys or `CLOUDINARY_URL`) or an unsigned upload preset. Required database tables are created automatically on first use. Never commit `.env` or put server credentials in `VITE_` variables.

After successful admin email verification, the server session and HttpOnly cookie last **30 minutes from login**. Refreshing, visiting public pages, and returning to `/admin` keep the same session; `/admin` redirects to the dashboard while it is valid. Temporary session-check failures show a retry option rather than logging the admin out. Session validation does not depend on SMTP settings. Sessions expire after 30 minutes (including legacy tokens with longer stored expiry dates), or when the admin explicitly logs out. Navigation does not extend the expiry. `npm test` covers the cookie/database expiry, session reuse, expired and legacy tokens, logout, and temporary failures with an isolated PostgreSQL database and mocked email delivery.

Run `npm run check:email` to verify Gmail authentication without sending email. Run `npm test` for contact regression tests. `npm run test:integration` verifies admin authentication, Notes CRUD, threaded comments, and image-upload authorization/signing using an isolated Neon schema; email and Cloudinary delivery are mocked, and the schema is removed afterward. This check requires both Neon and Cloudinary configuration.

For Netlify deployment, set these server variables in the Netlify environment with Functions scope, then redeploy. A local `.env` is not included in Git or automatically uploaded to Netlify. After changing `.env`, restart the local server.

This work prepares the local source and build. It does not deploy the site, register the domain, or submit a sitemap to Search Console.
