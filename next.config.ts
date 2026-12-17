import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  cacheComponents: true,
  // Ships a native (.node) binary per platform, resolved via Node's own
  // require at runtime — bundling it (Next.js's default for server
  // dependencies) breaks that resolution entirely.
  serverExternalPackages: ["@resvg/resvg-js"],
  experimental: {
    serverActions: {
      // Pages uploads (src/app/(app)/pages/actions.ts) send up to a 2 MB HTML
      // file; the default 1 MB limit would reject them with an opaque error.
      // The headroom lets the action return its own "limited to 2 MB" message.
      bodySizeLimit: "3mb",
    },
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**" },
      { protocol: "http", hostname: "**" },
    ],
  },
};

export default nextConfig;
