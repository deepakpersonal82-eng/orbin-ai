import type { NextConfig } from 'next';

// Server-side only: the browser talks to /backend-api and Next.js proxies to the NestJS API.
// BACKEND_URL is never exposed to the client bundle.
const backendUrl = (process.env.BACKEND_URL || 'http://localhost:3000/api/v1').replace(/\/$/, '');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/backend-api/:path*', destination: `${backendUrl}/:path*` }];
  },
};

export default nextConfig;
