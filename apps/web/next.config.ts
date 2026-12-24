import path from 'node:path';
import type { NextConfig } from 'next';

// Plain files, so the site runs free on Vercel, Cloudflare or any other host.
export default {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ['@medalert/shared'],
  turbopack: { root: path.join(__dirname, '../..') },
} satisfies NextConfig;
