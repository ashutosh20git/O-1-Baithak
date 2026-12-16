import { fileURLToPath } from 'node:url';

const portal = process.env.PORTAL_API_URL || 'http://127.0.0.1:4000';
/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  // Guest and staff pages call the portal API through the web origin, so one link works on any phone.
  async rewrites() { return [{ source: '/api/portal/:path*', destination: portal + '/api/portal/:path*' }]; },
};
export default process.env.BAITHAK_STATIC === '1'
  ? { devIndicators: false, outputFileTracingRoot: nextConfig.outputFileTracingRoot, output: 'export', trailingSlash: true, images: { unoptimized: true } }
  : nextConfig;
