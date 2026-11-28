import type { NextConfig } from "next";

const localApi = process.env.ADIVO_API_TARGET;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    formats: ["image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "premium.omnifylabs.sbs",
        pathname: "/proxy/image/**"
      }
    ]
  },
  async rewrites() {
    if (!localApi) return [];
    return [
      {
        source: "/api/:path*",
        destination: `${localApi}/api/:path*`
      }
    ];
  }
};

export default nextConfig;
