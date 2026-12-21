import { getT } from '../../src/l10n/server';
import { SiteNotFound } from '../../src/site/site-not-found';

/**
 * Ответ 404 для любого адреса без сайта (доработки 20.12.2026, сайт П2; прототип v212 site-public.js).
 * Заголовок вкладки — в `page.tsx`: у вложенного not-found Next.js метаданные не берёт.
 */
export default async function OrgSiteNotFound() {
  const t = await getT();
  return <SiteNotFound title={t('site.nf.title')} text={t('site.nf.text')} />;
}
