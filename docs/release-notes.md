# Release notes (movement page)

A tab of the movement page that writes the customer release notes of the Jiras selected for a deployment. The layout is one fixed Word template
(cover, Release Notes, Overview, What's New, Alignment Points), the same for every project; everything else comes from data. Flux only **reads**
Jira, GitHub and Confluence for this.

## Using it

1. Open a movement, then the **Release notes** tab (the delivery page also shows "Release notes (n)" next to an environment that has some).
2. The list shows every Jira of the movement. The ones **approved for this deployment** (ticked and not blocked) are selected; the others sit under
   "Other Jiras of this movement" (with why: not ticked, or no deployment record), unselected. Tick any of them to include it. Buttons: Approved only /
   All / None. Press **Generate release notes**. A delivery manager (ADMIN or the delivery-manager flag) does this; everybody who can see the movement
   can download.
3. Flux writes the **whole** document: title and company (from the project), release date (the delivery date), Android / iOS ("NA (No App Release)"
   unless a Jira's deployment record says an app release is needed, "To be confirmed" when it is unknown), the overview, one row per Jira, and a **brief**
   alignment section: at most two grouped points, only the critical ones (features released but switched off until their configuration is enabled, and
   changes that need a new app version). Everything else in the deployment records stays in the movement checklist.
4. **Download** gives the .docx; **Copy link** copies the download link (a Flux login is needed to open it).
5. **Edit** opens the generated copy; **Save as final copy** makes the next version. Earlier versions stay downloadable under "All versions".
6. A different selection of Jiras is a **new document** (**Use these Jiras again** starts from an old selection). Every document stays until a
   delivery manager deletes it.

Text sources: the Jira summary and description (as synced into Flux; a description Flux does not have is read once from Jira), and the stored
deployment records. With `MINIMAX_API_KEY` set, the rows are rewritten in customer-facing words in batches of 20 (three at a time, 55 s in total) and the
overview is written once; rows that are late, fail or contain a link or e-mail address keep the plain text, and the page says how many rows the
AI wrote. A document is always produced. Jira text is treated as untrusted data in the prompt.

## Deploying it

| Step | What |
|---|---|
| Database | Migration `0106_release_notes` (additive: `delivery_release_notes`, `delivery_release_note_revisions`, `delivery_release_note_deletions`). Applied by `scripts/build.sh` on a Vercel production build. |
| Files | The .docx files are in the private S3 bucket used for test-case files (`S3_BUCKET`, `S3_REGION`, standard AWS credentials; key `release-notes/<deliveryId>/<noteId>-r<version>.docx`, AES256). **Without S3 in production, generating fails with "File storage is not configured".** In local development files go to `.tc-storage/` (git-ignored). |
| Env vars | Nothing new. Optional: `MINIMAX_API_KEY` (+ `MINIMAX_MODEL`, `MINIMAX_BASE_URL`, `MINIMAX_EFFORT`) for the AI wording. |
| Template | `src/lib/release-notes/template/release-notes.docx` is shipped with the routes (Next traces it). Its tokens are listed in `docx.ts`. It carries no embedded fonts (a file is about 60 KB): styles name Century Gothic / Trebuchet MS / Times New Roman and Word substitutes a font where one is missing. |

## Cleanup and limits

- Nothing expires on its own. **Delete** (delivery managers) removes every version's file and the rows and leaves one audit row (who, when, how many
  files; never the content). A file that could not be removed stays listed in that audit row (`failed_keys`).
- A failed save never leaves a stray file: the file is written first, the rows second, and a failed row write removes the file again.
- When a delivery is deleted, its release notes (rows and files) are removed by the next run of `/api/cron/movements` (at most 5 documents a run).
- At most 50 documents per movement (counted under a lock), 20 versions per document, 200 Jiras per document, 8 MB per file.
- Two people editing at once: a save carries the version it started from; if someone saved a newer one meanwhile the save is refused (409) and nothing is stored.
- A hard project delete (Flux's own project removal) removes the rows by cascade and leaves the files in the bucket without an audit row; the same gap exists for test-case files.

## Tests

`pnpm test` covers the document builder, the writer (rules, AI fallback, alignment points) and the tab helpers. The database suite needs a dev
database: `MOVEMENT_DB_TESTS=1 ./node_modules/.bin/tsx --env-file=.env.local --test src/lib/release-notes/service.integration.test.ts`.
