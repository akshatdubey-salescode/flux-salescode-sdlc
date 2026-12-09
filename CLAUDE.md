@AGENTS.md

## Package Manager

Always use `pnpm` for installing packages. Never use `npm install`.

## Database Migrations

Never run `db:push`. Always use `db:generate` followed by `db:migrate` to create and apply migrations.

Every migration must be idempotent: it has to succeed even if some or all of its objects already exist (production builds run `db:migrate` via `scripts/build.sh`, and a non-idempotent migration fails the deploy). After `db:generate`, edit the generated SQL before committing:

- `CREATE TABLE IF NOT EXISTS`, `CREATE [UNIQUE] INDEX IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DROP ... IF EXISTS`, `ALTER TYPE ... ADD VALUE IF NOT EXISTS`
- Wrap each `ADD CONSTRAINT` (and `CREATE TYPE`) in `DO $$ BEGIN ...; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`

See `drizzle/0103_discover_showcases.sql` and `drizzle/0106_release_notes.sql` for examples.

## UI Components

Always prefer shadcn components (`src/components/ui/`) over custom HTML elements or one-off styled elements. Check that directory first before building anything from scratch.

## Cache Invalidation

The codebase consistently calls `revalidateTag("tag", "max")`. The `"max"` is a Next.js 16 revalidation profile that uses stale-while-revalidate semantics: tagged data is marked stale and refreshed in the background on next visit, rather than being purged immediately. The single-argument form is deprecated. Always pass `"max"` as the second argument when calling `revalidateTag`.

## Deployment

This project is deployed on Vercel on the **Pro** plan. Assume Pro plan limits and features (not Hobby) for anything Vercel-related.
