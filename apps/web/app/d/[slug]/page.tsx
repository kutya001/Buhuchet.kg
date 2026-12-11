import type { Metadata } from 'next';
import { DashLinkScreen } from '../../../src/dm/dash/dash-link-screen';
import { linkSlugForApi } from '../../../src/dm/dash/link-slug';
import { PageTexts } from '../../../src/l10n/page-texts-server';
import { getT } from '../../../src/l10n/server';

// Адрес ссылки — половина пропуска (docs/decisions.md п. О-97): страница не кешируется.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: `${t('dm.pub.meta_title')} · Buhuchet.kg`,
    robots: { index: false, follow: false },
    // Адрес ссылки не уходит на другие сайты в заголовке Referer.
    referrer: 'no-referrer',
  };
}

/**
 * Дашборд по ссылке с кодом (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
 * блок 5, пункт 5; блок 6; прототип v207 `#/d/<22 знака>`): без входа. Что показать, страница спрашивает
 * из браузера — неверные коды считаются по адресу человека, а не сервера. Адрес неверного вида в путь
 * запроса к API не попадает (`linkSlugForApi`, docs/typical-mistakes.md № 143): страница ведёт себя как
 * с неизвестной ссылкой.
 */
export default async function DashLinkPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PageTexts page="dashLink">
      <DashLinkScreen slug={linkSlugForApi(slug)} />
    </PageTexts>
  );
}
