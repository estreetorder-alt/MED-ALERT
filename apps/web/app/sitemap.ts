import type { MetadataRoute } from 'next';
import { SITE_URL } from './config';
import { PAGES } from './pages';

export const dynamic = 'force-static';
export default function sitemap(): MetadataRoute.Sitemap {
  return ['', ...Object.keys(PAGES).map((s) => `${s}/`)].map((p) => ({ url: `${SITE_URL}/${p}` }));
}
