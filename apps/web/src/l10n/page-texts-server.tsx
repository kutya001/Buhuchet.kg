import 'server-only';
import type { ReactNode } from 'react';
import { pageTexts, type TextsPage } from './page-texts';
import { L10nProvider } from './provider';
import { loadDictionary } from './server';

/**
 * Тексты словаря, которые уходят в страницу `page` (аудит 06.12.2026, Н-60): только её часть, а не
 * словарь целиком (`PAGE_TEXTS`).
 */
export async function PageTexts({ page, children }: { page: TextsPage; children: ReactNode }) {
  const dictionary = await loadDictionary();
  return <L10nProvider texts={pageTexts(dictionary.texts, page)}>{children}</L10nProvider>;
}
