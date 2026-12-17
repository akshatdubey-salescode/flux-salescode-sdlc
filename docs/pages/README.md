# Pages

Pages lets anyone signed in to Flux (only `@salescode.ai` accounts can sign in) upload a **single self-contained HTML file** and share it at a stable link: `/p/<slug>`. Anyone signed in to Flux can open the link. Typical uses are generated reports, dashboards and small demos.

- Screen: `/pages` (sidebar: Pages, next to Discover). List, search by title, "Mine" filter, open, copy link, publish.
- Viewer: `/p/<slug>` returns the raw HTML, with no Flux chrome.
- Code: `src/lib/pages/core.ts` (pure rules, unit-tested), `src/lib/pages/service.ts` (DB), `src/app/(app)/pages/` (screen and server actions), `src/app/p/[slug]/route.ts` (viewer), `src/app/api/v1/pages/[slug]/route.ts` (token API).
- Table: `hosted_pages` (migration `drizzle/0107_hosted_pages.sql`). The HTML is stored in Postgres.

## Who can do what

| Action | Who |
|---|---|
| Open a live page | Any signed-in Flux user |
| Publish a new page | Any signed-in Flux user (they become the owner) |
| Replace the HTML (same link), edit title/description | The owner |
| Delete | The owner, or an admin |
| Take down / restore | Admins (`ADMIN` or `SUPERUSER`, the same check as Discover take-down, see `docs/discover/adr/0002-open-publishing-with-admin-takedown.md`) |

A taken-down page returns 404 for everyone, including its owner and admins, until it is restored. It stays in the list for its owner and admins, flagged "Taken down", so it can be restored. Nothing is deleted.

The slug never changes after a page is created, so links stay stable. Deleting a page frees its slug for anyone to reuse.

## Limits

- One HTML file per page: `.html` or `.htm`, UTF-8, at most **2 MB**. Bigger files are rejected with a clear message.
- Slug: 3–60 characters, lowercase letters, numbers and single hyphens (e.g. `team-roadmap`). Some words are reserved (`new`, `admin`, `api`, `pages`, `sign-in`, …; see `RESERVED_SLUGS` in `core.ts`).
- Title up to 120 characters, description up to 300.
- **The file must be self-contained.** Inline CSS, scripts and images (e.g. as `data:` URLs) or load them from absolute `https://` URLs. Relative links to other files (`./style.css`, `img/logo.png`) won't load, because only the one file is stored.
- Server actions accept request bodies up to 3 MB (`experimental.serverActions.bodySizeLimit` in `next.config.ts`), so the 2 MB check in the action, with its clear message, runs first.

## Security model

Uploaded HTML is untrusted: any employee can upload any script. Flux serves it from its own origin, so without precautions that script would run as Flux, with the viewer's session.

The viewer therefore sends these headers (built by `buildViewerHeaders()` in `core.ts`, unit-tested):

```text
Content-Type: text/html; charset=utf-8
Content-Security-Policy: sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads allow-modals
X-Content-Type-Options: nosniff
X-Robots-Tag: noindex, nofollow
Cache-Control: private, no-store
Referrer-Policy: no-referrer
```

The key is the CSP `sandbox` directive **without `allow-same-origin`**. The browser then gives the page a unique, opaque origin instead of Flux's origin:

- Its requests to Flux carry `Origin: null`. Server actions check the Origin against the host and reject them.
- The session cookie is `SameSite=Lax` (`src/lib/auth/nextauth-options.ts`). Under the SameSite rules a request from an opaque origin counts as cross-site, so browsers shouldn't attach that cookie to the page's `fetch`/XHR calls or form POSTs. Plain `/api/*` route handlers don't check `Origin`, so this browser behaviour is their protection against writes. It has not been tested end to end.
- Flux sends no CORS headers, so even a response the page managed to trigger can't be read by its script.
- It can't read or set Flux cookies, `localStorage` or `IndexedDB`. Pages that rely on those won't persist anything.

Adding `allow-same-origin` together with `allow-scripts` would undo all of this: the page could remove its own sandbox and act as the viewer. **Never add it.** A unit test fails if it is added.

Other choices:

- No `allow-top-navigation`: a page can't redirect the Flux tab on its own. Links can still open new tabs (`allow-popups`), and those tabs are not sandboxed (`allow-popups-to-escape-sandbox`) so external sites work normally.
- `Cache-Control: private, no-store` keeps pages out of shared caches, because they are only for signed-in users.
- The viewer checks the session itself. `src/proxy.ts` only checks that a session cookie is present, and sends cookie-less visitors to `/sign-in?callbackUrl=/p/<slug>`. Without a session the handler does the same redirect. A session outside `@salescode.ai` goes to `/unauthorized`.
- Database errors on writes are rethrown without their query parameters, so page HTML never ends up in logs. The token API never logs headers or bodies.

What the sandbox does **not** prevent: a page can still show misleading content (for example a fake sign-in form) or load external scripts. That's handled by moderation: admins take such pages down.

## Token API (scripted republishing)

`PUT /api/v1/pages/{slug}` with an API token holding the `pages:write` scope. A superuser mints the token on the superuser API Tokens page, which also shows the full API docs (`src/lib/external-api/docs/pages-write.ts`).

- The body is the raw HTML (`Content-Type: text/html`, UTF-8, ≤ 2 MB). `?title=` is optional.
- If the page doesn't exist, it is created and owned by the superuser who minted the token (`createdBy`). A token whose creator no longer exists gets `403`.
- If it exists and that same person owns it, the HTML is replaced and the link stays the same. If someone else owns it, the call gets `403`.
- Response: `{ slug, url, sizeBytes, updatedAt, live }`. `live` is `false` if the page is currently taken down.

```bash
curl -X PUT "https://<flux-host>/api/v1/pages/weekly-summary?title=Weekly%20summary" \
  -H "Authorization: Bearer flx_YOUR_TOKEN_HERE" \
  -H "Content-Type: text/html; charset=utf-8" \
  --data-binary @weekly-summary.html
```

Because tokens are minted by superusers, pages published through the API always belong to a superuser. A regular user who wants to republish their own page from a script needs a superuser to publish it through the API, or has to use the Replace HTML action on `/pages`.
