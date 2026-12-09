// Markdown docs for POST /api/v1/sla-rules (`sla-rules:write` scope), shown and
// downloadable on the superuser API Tokens page. {{BASE_URL}} is replaced with
// the deployment's origin when shown. Keep in sync with
// src/app/api/v1/sla-rules/route.ts and src/lib/sla/conditions.ts.
export const SLA_RULES_WRITE_DOC = `# Create SLA rules API

Creates an SLA rule on a project, the same as **Add rule** on a project's SLA page in Flux. Once created, the rule is active and the next SLA check picks it up.

\`\`\`text
POST {{BASE_URL}}/api/v1/sla-rules
\`\`\`

## Authentication

Send the token as a bearer token. The token has no expiry and works until a superuser revokes it.

\`\`\`text
Authorization: Bearer flx_…
Content-Type: application/json
\`\`\`

Call this API **server-to-server only**. Never put the token in browser or mobile app code: anyone who can see it can use it.

The token needs the \`sla-rules:write\` scope. If it is limited to certain projects, it can only add rules to those projects. Rules made through the API are recorded as created by the superuser who made the token.

## Request body

| Field | Type | Required | Default | Description |
|---|---|---|---|---|
| \`project\` | string | yes | | One project: its Jira key (e.g. \`PROM\`, case-insensitive) or its Flux project id. The project must be active |
| \`name\` | string | yes | | Rule name, up to 200 characters |
| \`description\` | string or null | no | \`null\` | Free text, up to 2000 characters |
| \`conditions\` | object | yes | | Which issues the rule watches. See [Conditions](#conditions) |
| \`thresholdHours\` | number | yes | | Hours an issue may match before it breaches. Greater than 0; decimals allowed (e.g. \`0.5\`) |
| \`escalationMultiplier\` | number | no | \`2\` | The escalation email goes out at \`thresholdHours × escalationMultiplier\`. Greater than 1, at most 100 |
| \`notifyAssignee\` | boolean | no | \`true\` | Email the issue's assignee on a breach |
| \`notifyReporter\` | boolean | no | \`false\` | Email the issue's reporter on a breach |
| \`additionalEmails\` | string[] | no | \`[]\` | More addresses to email on a breach, up to 50 |

## Conditions

\`conditions\` is an OR of AND-groups. An issue matches when **every** condition in **any one** group holds.

\`\`\`json
{
  "operator": "OR",
  "groups": [
    {
      "operator": "AND",
      "conditions": [
        { "field": "priority", "operator": "equals", "value": "P1" },
        { "field": "status", "operator": "in", "value": "In Progress,In Dev" }
      ]
    }
  ]
}
\`\`\`

- The top level's \`operator\` is always \`"OR"\` and each group's is always \`"AND"\`. There must be at least one group, and each group needs at least one condition.
- \`value\` is always a non-empty string.

| \`field\` | Allowed \`operator\` | \`value\` |
|---|---|---|
| \`status\` | \`equals\`, \`not_equals\`, \`in\` | Jira status name, e.g. \`In Progress\` |
| \`status_category\` | \`equals\`, \`not_equals\`, \`in\` | \`To Do\`, \`In Progress\` or \`Done\` |
| \`issue_type\` | \`equals\`, \`not_equals\`, \`in\` | Jira issue type, e.g. \`Bug\` |
| \`priority\` | \`equals\`, \`not_equals\`, \`in\` | Jira priority, e.g. \`P1\` or \`High\` |
| \`environment\` | \`equals\`, \`not_equals\`, \`in\` | \`Production\`, \`Demo/Staging\`, \`UAT\`, \`Other\` or \`Not set\`. Flux groups the issue's Jira Environment field into these (e.g. "prod", "PRD" → \`Production\`; "staging" → \`Demo/Staging\`) |
| \`created_at\` | \`on_or_after\`, \`on_or_before\`, \`on_date\` | A date as \`YYYY-MM-DD\` (UTC) |

- For \`in\`, list the values separated by commas: \`"In Progress,In Dev"\`.
- Text values are compared to the issue's current Jira value **exactly, case-sensitive**. Copy them as Jira shows them. To see the values in use, look at \`status\`, \`priority\` and \`issueType\` in \`GET /api/v1/issues\` (needs \`issues:read\`) or the SLA rules list.
- Every \`status\`, \`status_category\`, \`issue_type\` and \`priority\` value must already exist on at least one synced issue in the project. Otherwise the request fails with \`400\`, naming the bad value, suggesting the right casing (e.g. \`"open"\` → \`"Open"\`) and listing the valid values.

How the threshold is counted: if the rule has a \`status\` or \`status_category\` condition, time is counted from when the issue entered its current status. Otherwise it is counted from when Flux last synced the issue.

## Response

\`201 Created\` with the new rule:

\`\`\`json
{
  "rule": {
    "id": "6c1d…",
    "projectKey": "PROM",
    "projectName": "Promotions",
    "name": "P1 in progress > 24h",
    "description": "Escalate stuck P1s",
    "isActive": true,
    "conditionText": "Priority is P1 AND Status is any of In Progress, In Dev",
    "conditions": { "operator": "OR", "groups": [ … ] },
    "thresholdHours": 24,
    "escalationMultiplier": 2,
    "escalationHours": 48,
    "notifyAssignee": true,
    "notifyReporter": false,
    "additionalEmails": ["lead@example.com"],
    "createdAt": "2026-12-02T09:00:00.000Z",
    "updatedAt": "2026-12-02T09:00:00.000Z"
  }
}
\`\`\`

Check \`conditionText\` to confirm the rule reads the way you meant it.

Each call creates a new rule, even if one with the same name already exists. Don't retry a request that already succeeded, or you'll get a duplicate rule. Rules can be edited, switched off or deleted from the project's SLA page in Flux.

## Errors

Errors are JSON: \`{ "error": "<code>", "message": "<what went wrong>" }\`.

| Status | \`error\` | When |
|---|---|---|
| \`400\` | \`bad_request\` | Invalid JSON, a missing or invalid field (the message names it), or an unknown project |
| \`401\` | \`unauthorized\` | Missing, malformed, invalid or revoked token |
| \`403\` | \`forbidden\` | The token lacks \`sla-rules:write\`, or its creator no longer exists |
| \`409\` | \`conflict\` | The project is inactive |
| \`500\` | \`internal_error\` | Something failed on our side; try again later |

## Example

Breach when a P1 in PROM stays in progress for more than 24 hours, and also email the team lead:

\`\`\`bash
curl -X POST "{{BASE_URL}}/api/v1/sla-rules" \\
  -H "Authorization: Bearer $FLUX_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "project": "PROM",
    "name": "P1 in progress > 24h",
    "description": "Escalate stuck P1s",
    "conditions": {
      "operator": "OR",
      "groups": [
        {
          "operator": "AND",
          "conditions": [
            { "field": "priority", "operator": "equals", "value": "P1" },
            { "field": "status_category", "operator": "equals", "value": "In Progress" }
          ]
        }
      ]
    },
    "thresholdHours": 24,
    "escalationMultiplier": 2,
    "notifyAssignee": true,
    "additionalEmails": ["lead@example.com"]
  }'
\`\`\`
`;
