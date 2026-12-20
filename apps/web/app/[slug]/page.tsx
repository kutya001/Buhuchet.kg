import { notFound } from 'next/navigation';

/**
 * Сайт организации по адресу buhuchet.kg/<адрес> (доработки 20.12.2026, сайт П2). Этап 0 плана стенда
 * v212–v214: сайтов ещё нет — любой адрес отвечает «Страница не найдена» с кодом 404 (`not-found.tsx`);
 * опубликованный сайт показывает этап 1.
 */
export default function OrgSitePage(): never {
  notFound();
}
