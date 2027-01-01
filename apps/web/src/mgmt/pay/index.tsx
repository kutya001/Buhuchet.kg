'use client';

import { Segments } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { tabSubs } from '../../shell/modules';
import { tabSubStore, useTabSub, useTabSubParam } from '../../shell/tab-sub';
import { useStaffActions } from '../../staff/staff-actions';
import { payOptionsQuery } from './data';
import { usePayCreate } from './doc-windows';
import { DocsTab, PayoutsTab, PeopleTab, TimeTab } from './grids';
import { PayOverviewTab } from './overview';
import { Gate } from './parts';
import { ReportsTab } from './reports';
import { PayWindowsProvider } from './windows';
import { usePayWin } from './wins';

const SUBS = ['over', 'docs', 'pays', 'time', 'reps', 'ppl'] as const;
type Sub = (typeof SUBS)[number];

/** «Учёт» → «Зарплата» (доработки 01.01.2027, И3; прототип v229 `renderMaPay`): шесть подвкладок. */
export function MgmtPay() {
  return (
    <PayWindowsProvider>
      <PayScreen />
    </PayWindowsProvider>
  );
}

function PayScreen() {
  const t = useT();
  const win = usePayWin();
  const create = usePayCreate();
  const staff = useStaffActions();
  const { addRequest, clearAddRequest } = useShell();
  useTabSubParam('ma', 'pay');
  const sub = (useTabSub('ma', 'pay') ?? 'over') as Sub;
  const options = useQuery(payOptionsQuery);
  const request = addRequest?.moduleId === 'ma' ? addRequest : null;
  const start = useEffectEvent((id: string) => {
    if (id === 'doc') void create.sheet();
    else if (id === 'list') void create.list();
    else if (id === 'advance') void create.list('adv');
    else if (id === 'prem' || id === 'corr' || id === 'absence' || id === 'worker')
      win.open({ w: id });
    else if (id === 'employee') staff.newEmployee();
  });
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
  const subs = tabSubs('ma', 'pay') as readonly Sub[];
  return (
    <div data-pay-sub={sub} className="flex min-w-0 flex-col gap-3.5">
      <div className="max-w-full overflow-x-auto [&_button]:whitespace-nowrap">
        <Segments
          label={t('pay.w.sections')}
          value={sub}
          options={(subs.length ? subs : SUBS).map((k) => ({ value: k, label: t(`pay.tab.${k}`) }))}
          onChange={(v) => tabSubStore.set('ma', 'pay', v)}
        />
      </div>
      <Gate query={options}>
        {(o) =>
          sub === 'docs' ? (
            <DocsTab options={o} />
          ) : sub === 'pays' ? (
            <PayoutsTab options={o} />
          ) : sub === 'time' ? (
            <TimeTab options={o} />
          ) : sub === 'reps' ? (
            <ReportsTab options={o} />
          ) : sub === 'ppl' ? (
            <PeopleTab options={o} />
          ) : (
            <PayOverviewTab options={o} />
          )
        }
      </Gate>
      {staff.dialogs}
    </div>
  );
}
