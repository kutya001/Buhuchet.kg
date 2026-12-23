import { isSetupKeyShape } from '@buhuchet/domain';
import type { Metadata } from 'next';
import { LandingScreen } from '../../../src/landing/landing-server';
import { getT } from '../../../src/l10n/server';

// Ключ ссылки — в адресе: страница не кешируется и собирается на каждый запрос.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: `${t('land.docs.title')} · Buhuchet.kg`,
    robots: { index: false, follow: false },
    // Ключ ссылки в адресе не уходит на другие сайты в заголовке Referer.
    referrer: 'no-referrer',
  };
}

/**
 * «Документы фирмы» по ссылке администратора из заявки (доработки 22.12.2026, П6; прототип v215
 * leadDocsUrl): лендинг с открытым вторым шагом заявки. Ключ неправильного вида в запрос к API не уходит —
 * сразу «Заявка больше не ждёт документов».
 */
export default async function LeadDocsPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <LandingScreen docsKey={isSetupKeyShape(key) ? key : ''} />;
}
