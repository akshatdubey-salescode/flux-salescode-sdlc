import { NextResponse, connection } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth/nextauth-options";
import { getCurrentUser } from "@/lib/auth/server";
import { buildViewerHeaders, pagePath, signInRedirectPath, validateSlug } from "@/lib/pages/core";
import { getLivePageHtml } from "@/lib/pages/service";

// GET /p/<slug> — serves an uploaded page as raw HTML (no Flux chrome), to any
// signed-in Flux user. The HTML runs under a CSP sandbox WITHOUT
// allow-same-origin, so it gets an opaque origin and can't act as the viewer
// against Flux. See docs/pages/README.md and buildViewerHeaders().
//
// src/proxy.ts already bounces cookie-less visitors to /sign-in, but that's a
// cookie-presence check only; this handler's session check is the real gate.

function notFound() {
  return new NextResponse("Page not found.", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug: rawSlug } = await params;

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSlug);
  } catch {
    decoded = "";
  }

  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    // Keep the visitor's own path (as the proxy does) so sign-in returns here.
    const back = new URL(request.url).pathname;
    return NextResponse.redirect(new URL(signInRedirectPath(back), request.url));
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/unauthorized", request.url));

  const slug = validateSlug(decoded);
  if (!slug.ok) return notFound();
  // Canonicalise mixed-case links to the stored lowercase slug.
  if (slug.value !== decoded) return NextResponse.redirect(new URL(pagePath(slug.value), request.url));

  const html = await getLivePageHtml(slug.value);
  if (html === null) return notFound();

  return new NextResponse(html, { status: 200, headers: buildViewerHeaders() });
}
