'use client';

import type { MgmtStateReport } from '@buhuchet/shared';
import { Box } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import { tabHref } from '../../shell/modules';
import type { MgmtOpen } from '../cal/windows';
import { ListDialog, SumLines } from '../list-dialog';
import { QueryGate } from '../look';
import { stateQuery } from './data';
import { Formula, Shares, TwoColumns } from './parts';

/** «Что есть и что должны» на сегодня (прототип `maRepState`). */
export function StateReport({ win }: { win: MgmtOpen }) {
  const t = useT();
  const router = useRouter();
  const query = useQuery(stateQuery);
  const [money, setMoney] = useState(false);
  return (
    <QueryGate query={query}>
      {(data) => {
        const rows = (lines: MgmtStateReport['has']) =>
          lines.map((x) => ({
            key: x.key,
            name: t(`mar.state.${x.key}` as 'mar.state.money'),
            sum: x.sum,
          }));
        const zero = (lines: MgmtStateReport['has']) => {
          const names = rows(lines)
            .filter((x) => !x.sum)
            .map((x) => x.name.toLowerCase());
          return names.length ? (
            <span className="text-[12px] text-muted">
              {t('mar.rep.zero', { names: names.join(', ') })}
            </span>
          ) : null;
        };
        const open = (key: string) =>
          key === 'money' ? setMoney(true) : router.push(tabHref('ma', 'debt'));
        return (
          <>
            <Formula
              parts={[
                { id: 'has', label: t('mar.rep.has'), value: data.hasTotal },
                { id: 'owe', label: t('mar.rep.owe'), value: data.oweTotal, sign: '−' },
                {
                  id: 'rest',
                  label: t('mar.rep.rest'),
                  value: data.net,
                  sign: '=',
                  tone: data.net < 0 ? 'bad' : 'ok',
                },
              ]}
            />
            <TwoColumns
              left={
                <Box title={t('mar.rep.has_list')}>
                  <Shares dir="in" rows={rows(data.has)} onOpen={(x) => open(x.key)} />
                  {zero(data.has)}
                </Box>
              }
              right={
                <Box title={t('mar.rep.owe_list')}>
                  <Shares dir="out" rows={rows(data.owe)} onOpen={(x) => open(x.key)} />
                  {zero(data.owe)}
                </Box>
              }
            />
            <ListDialog
              open={money}
              onClose={() => setMoney(false)}
              title={t('mar.rep.accounts')}
              sub={t('mar.rep.accounts_sub')}
            >
              <SumLines
                onOpen={(x) => win.account(x.id)}
                rows={data.accounts.map((a) => ({
                  id: a.key,
                  title: a.name,
                  hint: '',
                  sum: a.sum,
                  target: null,
                }))}
              />
            </ListDialog>
          </>
        );
      }}
    </QueryGate>
  );
}
