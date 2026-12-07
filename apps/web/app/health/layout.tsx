import type { ReactNode } from 'react';
import { PageTexts } from '../../src/l10n/page-texts-server';

/** «Здоровье» сайта — со своей частью словаря (аудит 06.12.2026, Н-60). */
export default function HealthLayout({ children }: { children: ReactNode }) {
  return <PageTexts page="health">{children}</PageTexts>;
}
