import { DM_LINK_SLUG_RE } from '@buhuchet/domain';
import type { Metadata } from 'next';
import { DashLinkScreen } from '../../../src/dm/dash/dash-link-screen';
import { PageTexts } from '../../../src/l10n/page-texts-server';
import { getT } from '../../../src/l10n/server';

// Адрес ссылки — половина пропуска (docs/decisions.md п. О-97): страница не кешируется.
export const dynamic = 'force-dynamic';

/**
 * Адрес, которого нет ни у одной ссылки: вместо адреса неверного вида. Next раскодирует `%2F` в части
 * пути, а клиент API подставляет её в путь запроса как есть — `/d/..%2Fdm%2Flinks` увёл бы запрос
 * браузера вошедшего сотрудника на другой метод API. Сервер встречает такой адрес как неизвестную
 * ссылку: ввод кода, неверный код считается адресу человека — то же, что и для адреса неверного вида.
 */
const NO_LINK = '0'.repeat(22);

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
 * из браузера — неверные коды считаются по адресу человека, а не сервера; адрес неверного вида сервер
 * встречает так же, как неизвестную ссылку.
 */
export default async function DashLinkPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PageTexts page="dashLink">
      <DashLinkScreen slug={DM_LINK_SLUG_RE.test(slug) ? slug : NO_LINK} />
    </PageTexts>
  );
}
