import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const nextConfig = { devIndicators: false, outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)) };
export default process.env.BAITHAK_STATIC === '1'
  ? { ...nextConfig, output: 'export', trailingSlash: true, images: { unoptimized: true } }
  : nextConfig;
