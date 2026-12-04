// Markdown docs for GET /api/v1/support/tickets (`support:read` scope), shown
// and downloadable on the superuser API Tokens page. {{BASE_URL}} is replaced
// with the deployment's origin when shown. Keep in sync with
// src/app/api/v1/support/tickets/route.ts and src/lib/support/ticket-row.ts.
export const SUPPORT_TICKETS_DOC = `# Support tickets API

Returns a project's client support tickets by its Jira project key (e.g. \`PROM\`): the same list as the **Support** tab's ticket view in Flux. A support ticket is a Jira issue carrying the project's support label (\`external\` unless changed in the Support settings), together with the Flux-side fields (raised time, first response, ETA, owner, RCA, users affected).

\`\`\`text
GET {{BASE_URL}}/api/v1/support/tickets?project=PROM
\`\`\`

## Authentication

Send the token as a bearer token. The token has no expiry and works until a superuser revokes it.

\`\`\`text
Authorization: Bearer flx_…
\`\`\`

Call this API **server-to-server only**. Never put the token in browser or mobile app code: anyone who can see it can use it.

The token needs the \`support:read\` scope. If it is limited to certain projects, it can only see those projects.

## Query parameters

| Name | Format | Description |
|---|---|---|
| \`project\` | Jira key or project id | **Required.** One project. Jira key is case-insensitive. If the same key exists on two Jira sites, use the project id |

Every support ticket of the project is returned in one response, newest raised first. There is no paging.

## Response

\`\`\`json
{
  "project": {
    "id": "09f52ba2-…",
    "key": "PROM",
    "name": "Promotions",
    "jiraBaseUrl": "https://example.atlassian.net",
    "isActive": true
  },
  "settings": {
    "enabled": true,
    "supportLabel": "external",
    "officeHours": { "start": "10:00", "end": "19:00", "days": [1, 2, 3, 4, 5], "timeZone": "Asia/Kolkata" }
  },
  "total": 1,
  "tickets": [
    {
      "issueId": "b7e0…",
      "jiraKey": "PROM-1234",
      "summary": "Discount not applied on bundle",
      "status": "In Progress",
      "issueType": "Bug",
      "priority": "P2",
      "category": "bug",
      "storedCategory": null,
      "createdAt": "2026-11-20T09:00:00.000Z",
      "raisedAt": null,
      "jiraCreatedAt": "2026-11-20T09:00:00.000Z",
      "firstRespondedAt": "2026-11-20T09:07:00.000Z",
      "resolvedAt": null,
      "closedAt": null,
      "jiraResolvedAt": null,
      "eta": "2026-11-28",
      "fluxEta": "2026-11-28",
      "ownerSide": "salescode",
      "events": [{ "side": "client", "at": "2026-11-21T11:00:00.000Z" }],
      "rcaGiven": false,
      "usersReported": 3,
      "usersImpacted": 40
    }
  ]
}
\`\`\`

| Field | Meaning |
|---|---|
| \`priority\` | \`P1\` to \`P4\`, bucketed from the Jira priority |
| \`category\` | \`bug\`, \`understanding\`, \`data_issue\`, \`data_upload\`, \`image_upload\`, \`others\`, or \`null\` if not yet categorised. Bug-type issues default to \`bug\` |
| \`storedCategory\` | The category set in Flux, or \`null\` (then \`category\` is inferred from the issue type) |
| \`createdAt\` | Effective raised time: \`raisedAt\` (set in Flux) if present, else the Jira creation time. SLA clocks start here |
| \`resolvedAt\` | Effective closing time: \`closedAt\` (set in Flux) if present, else \`jiraResolvedAt\`. \`null\` means the ticket is open |
| \`jiraResolvedAt\` | When the issue went Done/Cancelled in Jira, or \`null\` while open there |
| \`firstRespondedAt\` | First response time recorded in Flux, or \`null\` |
| \`eta\` / \`fluxEta\` | ETA set in Flux (\`YYYY-MM-DD\`), or \`null\`. The Jira due date is not used |
| \`ownerSide\` | Who holds the ticket now: \`salescode\` or \`client\` |
| \`events\` | Ownership hand-offs (\`side\` it moved to, and when), oldest first |
| \`rcaGiven\` | Whether the RCA was shared with the client |
| \`usersReported\` / \`usersImpacted\` | Counts recorded in Flux, or \`null\` |

- Timestamps are ISO 8601 in UTC. \`settings.officeHours\` gives the project's working hours and time zone, used for SLA time.
- The ticket's Jira link is \`{project.jiraBaseUrl}/browse/{jiraKey}\`.
- \`settings.enabled\` is whether the daily support report is switched on; tickets are returned either way.
- Results can be up to a few minutes behind Flux's latest Jira sync.

## Errors

Errors are JSON: \`{ "error": "<code>", "message": "<what went wrong>" }\`.

| Status | \`error\` | When |
|---|---|---|
| \`400\` | \`bad_request\` | Missing or invalid \`project\`, or a project the token can't see. To list valid projects use \`GET /api/v1/projects\` (needs \`bugs:read\`) |
| \`401\` | \`unauthorized\` | Missing, malformed, invalid or revoked token |
| \`403\` | \`forbidden\` | The token lacks \`support:read\` |
| \`404\` | \`not_found\` | Support tickets are switched off on this deployment |
| \`500\` | \`internal_error\` | Something failed on our side; try again later |

## Example

\`\`\`bash
curl -H "Authorization: Bearer $FLUX_TOKEN" \\
  "{{BASE_URL}}/api/v1/support/tickets?project=PROM"
\`\`\`
`;
