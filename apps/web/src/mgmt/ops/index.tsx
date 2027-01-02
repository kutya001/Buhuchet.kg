'use client';

import { useEffect, useEffectEvent, useRef } from 'react';
import { usePresetFilters } from '../../lists/preset';
import type { FirmOpKind } from '@buhuchet/domain';
import { useShell } from '../../shell/context';
import { useTabSub, useTabSubParam } from '../../shell/tab-sub';
import { SetupNote } from '../setup/setup-note';
import { OpsTable } from './ops-table';
import { useMoneyWindows } from './windows';

/** «Учёт» → «Операции» (доработки 01.01.2027, И2; прототип v229 renderMaOps). */
export function MgmtOps() {
  const { addRequest, clearAddRequest } = useShell();
  const windows = useMoneyWindows();
  useTabSubParam('ma', 'ops');
  const sub = (useTabSub('ma', 'ops') ?? 'all') as FirmOpKind | 'all';
  const preset = usePresetFilters('ma', 'ops');
  const request = addRequest?.moduleId === 'ma' ? addRequest : null;
  const start = useEffectEvent((id: string) => {
    if (id === 'income') windows.choose('in');
    else if (id === 'expense') windows.choose('out');
    else if (id === 'transfer') windows.move('tr');
  });
  const started = useRef<typeof request>(null);
  useEffect(() => {
    if (!request || started.current === request) return;
    started.current = request;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <SetupNote />
      <OpsTable windows={windows} initialFilters={preset} sub={sub} />
      {windows.dialogs}
    </div>
  );
}
