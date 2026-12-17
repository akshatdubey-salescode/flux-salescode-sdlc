// Markdown docs for PUT /api/v1/pages/{slug} (`pages:write` scope), shown and
// downloadable on the superuser API Tokens page. {{BASE_URL}} is replaced with
// the deployment's origin when shown. Keep in sync with
// src/app/api/v1/pages/[slug]/route.ts and src/lib/pages/core.ts.
export const PAGES_WRITE_DOC = `# Publish pages API

Creates or replaces a hosted page: one self-contained HTML file that anyone signed in to Flux can open at \`{{BASE_URL}}/p/<slug>\`. Use it to republish a generated report from a script or CI job without opening Flux.

\`\`\`text
PUT {{BASE_URL}}/api/v1/pages/{slug}?title={title}
\`\`\`

## Authentication

Send the token as a bearer token. The token has no expiry and works until a superuser revokes it.

\`\`\`text
Authorization: Bearer flx_…
Content-Type: text/html
\`\`\`

Call this API **server-to-server only**. Never put the token in browser or mobile app code: anyone who can see it can use it.

The token needs the \`pages:write\` scope. Pages are owned by the superuser who made the token:

- If no page has this slug, it is created and owned by the token's creator.
- If the page exists and the token's creator owns it, its HTML is replaced. The link stays the same.
- If someone else owns it, the call fails with \`403\`.

## Request

| Part | Required | Description |
|---|---|---|
| \`{slug}\` in the path | yes | The link name: 3–60 lowercase letters, numbers and single hyphens (e.g. \`weekly-summary\`). Some words (\`new\`, \`admin\`, \`api\`, \`pages\`, …) are reserved |
| \`title\` query parameter | no | Page title, up to 120 characters. On create it defaults to the slug; on replace it is left unchanged when omitted |
| Body | yes | The raw HTML file, UTF-8, at most 2 MB |

The page must be a **single self-contained file**: inline its CSS, scripts and images (e.g. as \`data:\` URLs) or load them from absolute \`https://\` URLs. Relative links to other files won't load.

Pages run sandboxed with an opaque origin, so their scripts can't use cookies, \`localStorage\` or \`IndexedDB\`, and can't call Flux as the viewer.

## Response

\`201 Created\` for a new page, \`200 OK\` for a replaced one:

\`\`\`json
{
  "slug": "weekly-summary",
  "url": "{{BASE_URL}}/p/weekly-summary",
  "sizeBytes": 48213,
  "updatedAt": "2026-12-02T09:00:00.000Z",
  "live": true
}
\`\`\`

\`live\` is \`false\` when an admin has taken the page down. The HTML is still replaced, but the link returns 404 until an admin restores it.

## Errors

Errors are JSON: \`{ "error": "<code>", "message": "<what went wrong>" }\`.

| Status | \`error\` | When |
|---|---|---|
| \`400\` | \`bad_request\` | Invalid slug or title, an empty body, or a body that isn't UTF-8 text |
| \`401\` | \`unauthorized\` | Missing, malformed, invalid or revoked token |
| \`403\` | \`forbidden\` | The token lacks \`pages:write\`, its creator no longer exists, or the page belongs to someone else |
| \`409\` | \`conflict\` | Someone else created or changed the page during the upload; try again |
| \`413\` | \`payload_too_large\` | The body is over 2 MB |
| \`415\` | \`unsupported_media_type\` | \`Content-Type\` isn't \`text/html\` (with no charset, or UTF-8) |
| \`500\` | \`internal_error\` | Something failed on our side; try again later |

## Example

\`\`\`bash
curl -X PUT "{{BASE_URL}}/api/v1/pages/weekly-summary?title=Weekly%20summary" \\
  -H "Authorization: Bearer $FLUX_TOKEN" \\
  -H "Content-Type: text/html; charset=utf-8" \\
  --data-binary @weekly-summary.html
\`\`\`

Use \`--data-binary\` (not \`-d\`), so curl sends the file unchanged.
`;
