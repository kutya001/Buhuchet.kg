import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getT } from '../../src/l10n/server';

/**
 * Заголовок вкладки «Страница не найдена · Buhuchet.kg». Он задаётся здесь, а не в `not-found.tsx`: Next.js
 * берёт `metadata` и `generateMetadata` из not-found только у корневого `app/not-found`, а у вложенного
 * сегмента вкладка осталась бы «Buhuchet.kg». В этапе 1 у опубликованного сайта — название организации.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t('site.nf.title')} · Buhuchet.kg`, robots: { index: false, follow: false } };
}

/**
 * Сайт организации по адресу buhuchet.kg/<адрес> (доработки 20.12.2026, сайт П2). Этап 0 плана стенда
 * v212–v214: сайтов ещё нет — любой адрес отвечает «Страница не найдена» с кодом 404 (`not-found.tsx`);
 * опубликованный сайт показывает этап 1.
 */
export default function OrgSitePage(): never {
  notFound();
}
