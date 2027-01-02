'use client';

import { formatDateRu } from '@buhuchet/domain';
import type { MgmtRecurringRow } from '@buhuchet/shared';
import { Box, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { KindDot } from '../icons';
import { QueryGate, signed } from '../look';
import { recurringQuery } from './data';
import { RowShell } from './plan-rows';
import type { MgmtOpen } from './windows';

/** «Повторяющиеся»: что платим и что получаем (прототип `maRecHtml`). */
export function RecurringLists({ win }: { win: MgmtOpen }) {
  const t = useT();
  const query = useQuery(recurringQuery);
  return (
    <QueryGate query={query}>
      {(data) => (
        <div
          data-recurring=""
          className="grid grid-cols-2 items-stretch gap-3.5 max-md:grid-cols-1"
        >
          {(['out', 'in'] as const).map((dir) => {
            const rows = data.items.filter((r) => r.dir === dir);
            return (
              <Box key={dir} title={t(`mar.rec.${dir}`)}>
                {rows.length ? (
                  <div>
                    {rows.map((r) => (
                      <RecurringRow
                        key={r.id}
                        row={r}
                        onOpen={data.canEdit ? () => win.recurring({ id: r.id }) : undefined}
                      />
                    ))}
                  </div>
                ) : dir === 'out' ? (
                  <span className="text-[13px] text-faint">{t('mar.rec.out_empty')}</span>
                ) : null}
                {dir === 'in' ? <Note>{t('mar.rec.in_note')}</Note> : null}
              </Box>
            );
          })}
        </div>
      )}
    </QueryGate>
  );
}

export function RecurringRow({ row: r, onOpen }: { row: MgmtRecurringRow; onOpen?: () => void }) {
  const t = useT();
  const amount = r.amount ? signed(r.amount, r.dir === 'in' ? 1 : -1) : t('mar.by_fact');
  return (
    <RowShell data-rec-row={r.id} label={r.name} onOpen={onOpen}>
      <span className="pointer-events-none relative flex-none">
        <KindDot icon={r.icon} dir={!r.active ? 0 : r.dir === 'in' ? 1 : -1} />
      </span>
      <span className="pointer-events-none relative min-w-0 grow max-md:flex-[1_1_calc(100%-64px)]">
        <b className="block truncate text-[13.5px] max-md:whitespace-normal">{r.name}</b>
        <span className="block text-[12.5px] text-muted">
          {[
            r.when,
            r.account || t('mar.account.free'),
            !r.active
              ? t('mar.rec.stopped')
              : r.next
                ? t('mar.rec.next', { date: formatDateRu(r.next) })
                : t('mar.rec.over'),
          ].join(' · ')}
        </span>
      </span>
      <b
        className={`pointer-events-none relative whitespace-nowrap tabular-nums max-md:ml-auto ${r.dir === 'in' ? 'text-ok' : ''}`}
      >
        {r.estimated && r.amount ? t('mar.approx', { amount }) : amount}
      </b>
    </RowShell>
  );
}
