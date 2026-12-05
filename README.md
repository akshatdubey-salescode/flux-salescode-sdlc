This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## What is deployed: `/version.json`

Every build writes `public/version.json` (`scripts/build-info.mjs`, run from
`scripts/build.sh`), so any deployment can be asked what it was built from:

```bash
curl -s https://<host>/version.json
```

It reports the package version plus short SHA, build time, the Vercel
environment the build was made for, and the commit (id, time, subject, branch,
tag, author). It is public on purpose: `src/proxy.ts` excludes the path. The file
is generated, so it is gitignored.

## Discover (internal tool showcases)

`/discover` lets developers share the internal tools they've built. The design is
in [`docs/discover/CONTEXT.md`](docs/discover/CONTEXT.md) and
[`docs/discover/adr/`](docs/discover/adr/). Image storage needs three ImageKit
env vars; see [`docs/discover/SETUP.md`](docs/discover/SETUP.md).

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

<!-- tmp: jira-ticket-check banner test, safe to delete -->
