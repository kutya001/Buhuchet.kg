'use client';

import type { LawLinkDict } from '@buhuchet/domain';
import { useQuery } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { LawList } from '../platform-dicts/law-list';
import { lawCatalogQuery } from './dicts-data';

/*
 * Строка «Закон» под «Статья НК» в описаниях налога, вида отчёта, режима, льготы и ставки единого налога
 * (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блок 4, пункты 1–3; прототип v181
 * modules/law-links.js `lawRow`; план разработки 01.12.2026, этап 2, П10). Видят все, кто видит
 * описание; ссылки читаются один раз за сеанс страницы.
 */

/** Ссылки записи списком (`LawList`) или `null`, если ссылок нет или они ещё не загрузились. */
export function useRecordLaw(dict: LawLinkDict, code: string | null | undefined): ReactNode {
  const { data } = useQuery(lawCatalogQuery);
  return useMemo(() => {
    if (!data || !code) return null;
    const links = data.links.filter((l) => l.dict === dict && l.code === code);
    return links.length ? <LawList links={links} acts={data.acts} /> : null;
  }, [data, dict, code]);
}
