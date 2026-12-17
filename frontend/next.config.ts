import type { NextConfig } from "next";

// The browser calls /api/... on the same address the page came from, and this
// server forwards those calls to Django. So the app works under any address
// (LAN IP, .local name, Tailscale) with no CORS setup and no API address built
// into the bundle. BACKEND_URL is read at build time.
const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:8100";

const nextConfig: NextConfig = {
  // Django routes end with "/". Without this, Next.js redirects /api/x/ to
  // /api/x before forwarding, and a POST loses its body on the redirect.
  skipTrailingSlashRedirect: true,

  experimental: {
    // AI categorization of a large CSV makes several model calls in one
    // request. The default 30 s forwarding timeout is too short for that.
    proxyTimeout: 300_000,
  },

  async rewrites() {
    return [
      { source: "/api/:path*/", destination: `${BACKEND_URL}/api/:path*/` },
      { source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` },
    ];
  },
};

export default nextConfig;
