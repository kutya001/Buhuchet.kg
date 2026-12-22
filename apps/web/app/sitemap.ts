import { siteInfo } from '@buhuchet/api/web';
import type { MetadataRoute } from 'next';
import { localApi } from '../src/server-api';

// Карта сайта для поисковиков (доработки 20.12.2026, сайт П2): лендинг и опубликованные сайты организаций
// с «Показывать в поиске». Стенд и локальный сайт поисковикам не открыты — карта пустая.
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { env, baseUrl } = siteInfo();
  if (env !== 'production') return [];
  const res = await localApi.api['site-map'].$get();
  const sites = res.ok ? (await res.json()).sites : [];
  return [
    { url: `${baseUrl}/`, changeFrequency: 'weekly', priority: 1 },
    ...sites.map((s) => ({
      url: `${baseUrl}/${s.slug}`,
      lastModified: s.publishedAt,
      changeFrequency: 'weekly' as const,
      priority: 0.6,
    })),
  ];
}
