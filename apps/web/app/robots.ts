import { siteInfo } from '@buhuchet/api/web';
import type { MetadataRoute } from 'next';
import { localApi } from '../src/server-api';

// Поисковики индексируют только лендинг (ТЗ «Лендинг» → «Техника») и опубликованные сайты организаций с
// «Показывать в поиске» (доработки 20.12.2026, сайт П2): программа, вход, демо-версия и страницы
// контрагентов закрыты. Открыты ещё картинка превью ссылки, значок вкладки (его поисковик показывает в
// выдаче рядом с адресом), картинки сайтов и стили и скрипты страницы — без них поисковик не увидит
// страницу так, как её видит человек. Тестовый стенд не индексируется целиком.
export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const { env, baseUrl } = siteInfo();
  if (env !== 'production') return { rules: { userAgent: '*', disallow: '/' } };
  const res = await localApi.api['site-map'].$get();
  const sites = res.ok ? (await res.json()).sites : [];
  return {
    rules: {
      userAgent: '*',
      allow: [
        '/$',
        '/og.jpg',
        '/icon.svg',
        '/_next/static/',
        ...sites.map((s) => `/${s.slug}$`),
        ...sites.map((s) => `/api/site/${s.slug}/`),
      ],
      disallow: '/',
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
