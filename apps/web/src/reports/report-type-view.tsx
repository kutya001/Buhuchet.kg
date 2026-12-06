'use client';

import type { ReportType, Taxes } from '@buhuchet/shared';
import { useToast } from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState, type ReactNode } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import {
  catalogQuery,
  taxesQuery,
  typeSettingsQuery,
  useDictsRefresh,
  type Catalog,
} from '../dicts/dicts-data';
import { TypeView, type TypeViewRow } from '../dicts/type-view';
import { useFailText } from '../l10n/provider';
import { useShell } from '../shell/context';

/*
 * «Подробнее о виде» из окна отчёта и меню отчёта (доработки 01.12.2026, «Подробнее о виде» в окне
 * отчёта, пункты 1–6; прототип v182 modules/report-card.js `#rc-type`, modules/reports.js
 * `reportActions`; план разработки 01.12.2026, этап 2, П12): та же форма вида, что в «Справочниках»
 * (`TypeView`), поверх окна отчёта; закрыл — остался в отчёте. Права — как у формы в «Справочниках»:
 * без права «Вести справочники организации» только просмотр; у неподключённого вида — «Вид не подключён».
 */

interface Shown {
  row: TypeViewRow;
  type: ReportType;
  catalog: Catalog;
  taxes: Taxes;
}

/** Вид ещё не подключали — настроек нет (как строка «Видов отчётов» без строки организации). */
const NOT_CONNECTED: TypeViewRow = {
  enabled: false,
  version: null,
  remindDays: null,
  needFile: false,
  needReceipt: false,
};

export function useReportTypeView(): {
  /** Вид есть в справочнике видов (каталог загружен) — есть ссылка и пункт меню. */
  known: (code: string) => boolean;
  open: (code: string) => void;
  node: ReactNode;
} {
  const failText = useFailText();
  const toast = useToast();
  const client = useQueryClient();
  const { access } = useShell();
  const refresh = useDictsRefresh();
  const { data: catalog } = useQuery(catalogQuery);
  const [view, setView] = useState<DialogSlot<Shown> | null>(null);

  const known = useCallback((code: string) => !!catalog?.type(code), [catalog]);

  const open = useCallback(
    (code: string) =>
      void (async () => {
        try {
          // Свежие настройки организации: форма открывается с полями, уже загруженными.
          const [cat, taxes, settings] = await Promise.all([
            client.fetchQuery(catalogQuery),
            client.fetchQuery(taxesQuery),
            client.fetchQuery({ ...typeSettingsQuery, staleTime: 0 }),
          ]);
          const type = cat.type(code);
          if (!type) return;
          const own = settings.items.find((x) => x.code === code);
          setView(openSlot({ row: own ?? NOT_CONNECTED, type, catalog: cat, taxes }));
        } catch (e) {
          toast(failText(e), { bad: true });
        }
      })(),
    [client, toast, failText],
  );

  const node = view ? (
    <TypeView
      key={`report-type-${view.n}`}
      row={view.data.row}
      type={view.data.type}
      catalog={view.data.catalog}
      taxes={view.data.taxes}
      canEdit={access.can('dicts')}
      open={view.open}
      onClose={() => setView(closeSlot)}
      onSaved={refresh}
    />
  ) : null;

  return { known, open, node };
}
