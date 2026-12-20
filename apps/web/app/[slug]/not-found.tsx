import type { Metadata } from 'next';
import { getT } from '../../src/l10n/server';
import { SiteNotFound } from '../../src/site/site-not-found';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t('site.nf.title')} · Buhuchet.kg`, robots: { index: false, follow: false } };
}

/** Ответ 404 для любого адреса без сайта (доработки 20.12.2026, сайт П2; прототип v212 site-public.js). */
export default async function OrgSiteNotFound() {
  const t = await getT();
  return <SiteNotFound title={t('site.nf.title')} text={t('site.nf.text')} />;
}
