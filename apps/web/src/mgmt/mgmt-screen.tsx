'use client';

import dynamic from 'next/dynamic';

/*
 * «Управленческий учёт» (доработки 01.01.2027; прототип v229): вкладки — отдельными частями скрипта, у каждой
 * своя папка `mgmt/<вкладка>`. Вкладку без права оболочка не открывает, данные всё равно проверяет API.
 */
function TabLoading() {
  return <div aria-busy="true" data-screen-loading="" className="min-h-40" />;
}

const MgmtMain = dynamic(() => import('./main').then((m) => m.MgmtMain), { loading: TabLoading });
const MgmtOps = dynamic(() => import('./ops').then((m) => m.MgmtOps), { loading: TabLoading });
const MgmtPay = dynamic(() => import('./pay').then((m) => m.MgmtPay), { loading: TabLoading });
const MgmtCal = dynamic(() => import('./cal').then((m) => m.MgmtCal), { loading: TabLoading });
const MgmtDebt = dynamic(() => import('./debt').then((m) => m.MgmtDebt), { loading: TabLoading });
const MgmtRep = dynamic(() => import('./rep').then((m) => m.MgmtRep), { loading: TabLoading });
const MgmtClose = dynamic(() => import('./close').then((m) => m.MgmtClose), {
  loading: TabLoading,
});
const MgmtDict = dynamic(() => import('./dict').then((m) => m.MgmtDict), { loading: TabLoading });

const TABS: Readonly<Record<string, React.ComponentType>> = {
  main: MgmtMain,
  ops: MgmtOps,
  pay: MgmtPay,
  cal: MgmtCal,
  debt: MgmtDebt,
  rep: MgmtRep,
  close: MgmtClose,
  dict: MgmtDict,
};

export function MgmtScreen({ tab }: { tab: string }) {
  const Tab = TABS[tab] ?? MgmtMain;
  return <Tab />;
}
