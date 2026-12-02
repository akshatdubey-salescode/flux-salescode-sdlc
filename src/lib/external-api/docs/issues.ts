// Markdown docs for GET /api/v1/issues (`issues:read` scope), shown and
// downloadable on the superuser API Tokens page. {{BASE_URL}} is replaced with
// the deployment's origin when shown. Keep in sync with issues-params.ts and
// src/lib/project-issues-query.ts.
export const ISSUES_DOC = `# Jira issues API

Returns a project's Jira issues by its Jira project key (e.g. \`PROM\`): the same list, filters and sort as the issue list in Flux's **Project Tracking**. The data is Flux's synced copy of Jira, not a live Jira call.

\`\`\`text
GET {{BASE_URL}}/api/v1/issues?project=PROM
\`\`\`

## Authentication

Send the token as a bearer token. The token has no expiry and works until a superuser revokes it.

\`\`\`text
Authorization: Bearer flx_…
\`\`\`

Call this API **server-to-server only**. Never put the token in browser or mobile app code: anyone who can see it can use it.

The token needs the \`issues:read\` scope. If it is limited to certain projects, it can only see those projects.

## Query parameters

Only \`project\` is required.

| Name | Format | Default | Description |
|---|---|---|---|
| \`project\` | Jira key or project id | | One project. Jira key is case-insensitive. If the same key exists on two Jira sites, use the project id |
| \`q\` | text | | Matches the issue key or summary (contains, case-insensitive) |
| \`status\` | comma list | | Jira status names, e.g. \`To Do,In Progress\` |
| \`priority\` | comma list | | Jira priority names, e.g. \`Highest,High\` |
| \`issueType\` | comma list | | Jira issue types, e.g. \`Bug,Story\` |
| \`assignee\` | comma list of emails | | Assignee, or one of the issue's additional assignees |
| \`reporter\` | comma list of emails | | Reporter |
| \`labels\` | comma list | | Issues with **any** of these labels |
| \`dateFrom\` | \`YYYY-MM-DD\` | | Created on or after this date |
| \`dateTo\` | \`YYYY-MM-DD\` | | Created on or before this date (whole day included) |
| \`deliveryDateFrom\` | \`YYYY-MM-DD\` | | Nearest delivery date on or after this date |
| \`deliveryDateTo\` | \`YYYY-MM-DD\` | | Nearest delivery date on or before this date |
| \`sortBy\` | \`updated\` / \`created\` / \`priority\` / \`status\` / \`delivery\` | \`updated\` | Sort field. \`priority\` orders Highest, High, Medium, Low, Lowest, then others |
| \`sortDir\` | \`asc\` / \`desc\` | \`desc\` | Sort direction |
| \`pageSize\` | 1 to 200 | \`50\` | Issues per page |
| \`page\` | integer ≥ 1 | \`1\` | Page number |

Status, priority, type and label values match exactly and are case-sensitive. Filters on different parameters are combined with AND; values within one parameter with OR. An invalid value gets a \`400\` with a message saying which parameter is wrong.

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
  "filters": { "q": "", "statusList": ["In Progress"], "sortBy": "updated", "sortDir": "desc", "pageSize": 50, "page": 1, "…": "…" },
  "total": 132,
  "page": 1,
  "pageSize": 50,
  "totalPages": 3,
  "issues": [
    {
      "id": "b7e0…",
      "jiraKey": "PROM-1234",
      "summary": "Discount not applied on bundle",
      "status": "In Progress",
      "statusCategory": "In Progress",
      "issueType": "Bug",
      "priority": "High",
      "assigneeName": "John Roe",
      "assigneeEmail": "john@example.com",
      "reporterName": "Jane Doe",
      "reporterEmail": "jane@example.com",
      "qaAssigneeName": "Sam Poe",
      "labels": ["checkout"],
      "jiraCreatedAt": "2026-11-20T09:00:00.000Z",
      "jiraUpdatedAt": "2026-12-01T14:30:00.000Z",
      "jiraBaseUrl": "https://example.atlassian.net",
      "deliveryDate": "2026-12-15",
      "deliveryStatus": "pending"
    }
  ]
}
\`\`\`

- The issue's Jira link is \`{jiraBaseUrl}/browse/{jiraKey}\`.
- \`deliveryDate\` / \`deliveryStatus\` come from the issue's nearest Flux delivery, or \`null\` if it is in none.
- \`qaAssigneeName\` is the QA owner from the project's QA assignee field, or \`null\`.
- Fields that Jira left empty are \`null\`.
- Fetch every page by increasing \`page\` while \`page < totalPages\`.
- Results can be up to a few minutes behind Flux's latest Jira sync.
- Inactive projects (\`project.isActive: false\`) still return their issues.

## Errors

Errors are JSON: \`{ "error": "<code>", "message": "<what went wrong>" }\`.

| Status | \`error\` | When |
|---|---|---|
| \`400\` | \`bad_request\` | Missing or invalid parameter, or a project the token can't see. To list valid projects use \`GET /api/v1/projects\` (needs \`bugs:read\`) |
| \`401\` | \`unauthorized\` | Missing, malformed, invalid or revoked token |
| \`403\` | \`forbidden\` | The token lacks \`issues:read\` |
| \`500\` | \`internal_error\` | Something failed on our side; try again later |

## Examples

Open bugs in PROM, highest priority first:

\`\`\`bash
curl -H "Authorization: Bearer $FLUX_TOKEN" \\
  "{{BASE_URL}}/api/v1/issues?project=PROM&issueType=Bug&status=To%20Do,In%20Progress&sortBy=priority&sortDir=asc"
\`\`\`

Everything created in PROM in November 2026, 200 per page:

\`\`\`bash
curl -H "Authorization: Bearer $FLUX_TOKEN" \\
  "{{BASE_URL}}/api/v1/issues?project=PROM&dateFrom=2026-11-01&dateTo=2026-11-30&pageSize=200&page=1"
\`\`\`
`;
