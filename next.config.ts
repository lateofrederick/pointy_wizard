import type { NextConfig } from "next";

const apiUrl = process.env.POINTY_API_URL?.replace(/\/+$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    if (!apiUrl) return [];
    return [
      { source: "/api/auth/:path*", destination: `${apiUrl}/api/v1/auth/:path*` },
      { source: "/api/pipelines", destination: `${apiUrl}/api/v1/pipelines` },
      { source: "/api/pipelines/:path*", destination: `${apiUrl}/api/v1/pipelines/:path*` },
    ];
  },
};

export default nextConfig;
