'use client';

import { useEffect, useEffectEvent } from 'react';
import { usePresetFilters } from '../../lists/preset';
import { useShell } from '../../shell/context';
import { SetupNote } from '../setup/setup-note';
import { OpsTable } from './ops-table';
import { useMoneyWindows } from './windows';

/** «Учёт» → «Операции» (доработки 01.01.2027, И2; прототип v229 renderMaOps). */
export function MgmtOps() {
  const { addRequest, clearAddRequest } = useShell();
  const windows = useMoneyWindows();
  const preset = usePresetFilters('ma', 'ops');
  const request = addRequest?.moduleId === 'ma' ? addRequest : null;
  const start = useEffectEvent((id: string) => {
    if (id === 'income') windows.choose('in');
    else if (id === 'expense') windows.choose('out');
    else if (id === 'transfer') windows.move('tr');
  });
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <SetupNote />
      <OpsTable windows={windows} initialFilters={preset} />
      {windows.dialogs}
    </div>
  );
}
