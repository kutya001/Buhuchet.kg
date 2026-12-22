import { siteInfo } from '@buhuchet/api/web';
import { isValidSlug, siteDescription, type SiteSnapLike } from '@buhuchet/domain';
import { SitePublicPage } from '@buhuchet/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { PageTexts } from '../../src/l10n/page-texts-server';
import { getT } from '../../src/l10n/server';
import { parseMaxPrefs } from '../../src/shell/prefs';
import { UiProviders } from '../../src/shell/ui-providers';
import { localApi } from '../../src/server-api';
import { PublicSite } from '../../src/site/public-site';

/**
 * Опубликованная копия сайта для посетителя: одна на запрос страницы (заголовок и сама страница). Адрес
 * неправильного вида — сразу «Страница не найдена», без запроса к API.
 */
const loadSite = cache(async (slug: string): Promise<SitePublicPage | null> => {
  if (!isValidSlug(slug)) return null;
  const res = await localApi.api.site[':slug'].$get({ param: { slug } });
  if (res.status === 404) return null;
  if (res.status !== 200) throw new Error(`GET /api/site: ${(res as Response).status}`);
  return SitePublicPage.parse(await res.json());
});

type Params = { params: Promise<{ slug: string }> };

/**
 * Заголовок, описание и превью для поиска и мессенджеров (окно «Настройки сайта»): свои или название
 * организации. Без «Показывать в поиске» и не на рабочем сайте — `noindex` (стенд не индексируется). Заголовок «Страница не найдена» задаётся здесь, а не в
 * `not-found.tsx`: у вложенного not-found Next.js метаданные не берёт (№ 156).
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const site = await loadSite(slug);
  if (!site) {
    const t = await getT();
    return {
      title: `${t('site.nf.title')} · Buhuchet.kg`,
      robots: { index: false, follow: false },
    };
  }
  const { env, baseUrl } = siteInfo();
  const index = env === 'production' && site.searchOn;
  const seo = (site.snap as { seo?: { title?: string; desc?: string; img?: string | null } }).seo;
  const title = seo?.title?.trim() || site.org.name;
  const description = siteDescription(site.snap as unknown as SiteSnapLike) || undefined;
  const base = `/api/site/${slug}`;
  const image =
    seo?.img && site.shapes[seo.img]
      ? `${base}/photo/${seo.img}`
      : site.org.logo
        ? `${base}/logo?v=${site.org.logo}`
        : undefined;
  return {
    metadataBase: new URL(baseUrl),
    title: { absolute: title },
    description,
    robots: { index, follow: index },
    alternates: { canonical: `/${slug}` },
    openGraph: {
      type: 'website',
      title,
      ...(description ? { description } : {}),
      url: `/${slug}`,
      siteName: site.org.name,
      locale: 'ru_RU',
      ...(image ? { images: [{ url: image }] } : {}),
    },
  };
}

/**
 * Сайт организации по адресу buhuchet.kg/<адрес> (доработки 20.12.2026, сайт П1, П2): опубликованная копия
 * без входа. Черновик, снятый, выключенная функция «Сайт», заблокированная организация и подписка,
 * кончившаяся больше 30 дней назад, — «Страница не найдена» с кодом 404 (решает API, `app.site_public`).
 */
export default async function OrgSitePage({ params }: Params) {
  const { slug } = await params;
  const site = await loadSite(slug);
  if (!site) notFound();
  return (
    <PageTexts page="site">
      <UiProviders initialMax={parseMaxPrefs(undefined)}>
        <PublicSite page={site} />
      </UiProviders>
    </PageTexts>
  );
}
