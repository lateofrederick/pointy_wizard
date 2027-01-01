import type { NextConfig } from "next";

const apiUrl = process.env.POINTY_API_URL?.replace(/\/+$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    if (!apiUrl) return [];
    return {
      beforeFiles: [
        { source: "/api/auth/:path*", destination: `${apiUrl}/api/v1/auth/:path*` },
        { source: "/api/pipelines", destination: `${apiUrl}/api/v1/pipelines` },
        { source: "/api/pipelines/:path*", destination: `${apiUrl}/api/v1/pipelines/:path*` },
        { source: "/api/runs", destination: `${apiUrl}/api/v1/runs` },
        { source: "/api/runs/:path*", destination: `${apiUrl}/api/v1/runs/:path*` },
        { source: "/api/grants", destination: `${apiUrl}/api/v1/grants` },
        { source: "/api/grants/:path*", destination: `${apiUrl}/api/v1/grants/:path*` },
        { source: "/api/eventhub/:path*", destination: `${apiUrl}/api/v1/eventhub/:path*` },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
