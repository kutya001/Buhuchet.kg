'use client';

import type { YearMonth } from '@buhuchet/domain';
import { ConfirmDialog, useToast } from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiFailure } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { payOverviewQuery, payTaxesQuery } from './data';
import {
  FixWindow,
  PremiumWindow,
  ReasonWindow,
  SheetSetWindow,
  SheetWindow,
  usePayCreate,
} from './doc-windows';
import { ExampleWindow, HistoryWindow, HowWindow, LinesWindow, SlipWindow } from './how';
import { ListWindow, OutWindow, OverWindow, TaxPayWindow, TaxPickWindow } from './list-windows';
import type { WindowProps } from './parts';
import {
  AbsenceWindow,
  NewWorkerWindow,
  PayDayWindow,
  PersonFormWindow,
  SickWindow,
} from './people-windows';
import { PersonWindow, TermsWindow } from './person';
import { TimeWindow } from './time-window';
import { PayWinContext, type PayWin, type PayWinApi } from './wins';

/*
 * Окна зарплаты стопкой: следующее открывается поверх, как в прототипе (`openModal`). Один поставщик на
 * экран; другие вкладки «Учёта» открывают те же окна через `usePayWindows`.
 */

interface Item {
  key: number;
  win: PayWin;
}

/** Окна, которых не бывает двух сразу: второе открытие показывает то же окно. */
const same = (a: PayWin, b: PayWin) =>
  a.w === b.w && (a.w === 'sheet' || a.w === 'list') && a.id === (b as typeof a).id;

export function usePayStack(): { api: PayWinApi; node: ReactNode } {
  const [stack, setStack] = useState<readonly Item[]>([]);
  const next = useRef(0);
  const api = useMemo<PayWinApi>(
    () => ({
      open: (win) => {
        const key = ++next.current;
        setStack((s) => [...s.filter((x) => !same(x.win, win)), { key, win }]);
      },
      close: (w) => setStack((s) => s.filter((x) => x.win.w !== w)),
    }),
    [],
  );
  const node = stack.length ? (
    <PayWinContext.Provider value={api}>
      {stack.map(({ key, win }) => (
        <OneWindow
          key={key}
          win={win}
          open
          onClose={() => setStack((s) => s.filter((x) => x.key !== key))}
        />
      ))}
    </PayWinContext.Provider>
  ) : null;
  return { api, node };
}

/** Вкладка «Зарплата» и другие места, где окна открывают сами части экрана. */
export function PayWindowsProvider({ children }: { children: ReactNode }) {
  const { api, node } = usePayStack();
  return (
    <PayWinContext.Provider value={api}>
      {children}
      {node}
    </PayWinContext.Provider>
  );
}

function OneWindow({ win, ...props }: WindowProps & { win: PayWin }) {
  switch (win.w) {
    case 'sheet':
      return <SheetWindow {...props} id={win.id} />;
    case 'sheetSet':
      return <SheetSetWindow {...props} id={win.id} />;
    case 'fix':
      return <FixWindow {...props} id={win.id} version={win.version} month={win.month} />;
    case 'list':
      return <ListWindow {...props} id={win.id} />;
    case 'out':
      return <OutWindow {...props} id={win.id} />;
    case 'how':
      return <HowWindow {...props} personId={win.personId} month={win.month} fix={win.fix} />;
    case 'slip':
      return <SlipWindow {...props} month={win.month} />;
    case 'person':
      return <PersonWindow {...props} id={win.id} />;
    case 'terms':
      return <TermsWindow {...props} id={win.id} hire={win.hire} />;
    case 'prem':
    case 'corr':
      return (
        <PremiumWindow
          {...props}
          kind={win.w === 'corr' ? 'correction' : 'premium'}
          personId={win.personId}
          month={win.month}
        />
      );
    case 'absence':
      return <AbsenceWindow {...props} personId={win.personId} />;
    case 'sick':
      return <SickWindow {...props} items={win.items} />;
    case 'vacation':
    case 'year':
    case 'extend':
    case 'dismiss':
      return <PersonFormWindow {...props} id={win.id} kind={win.w} />;
    case 'worker':
      return win.id ? (
        <PersonFormWindow {...props} id={win.id} kind="worker" />
      ) : (
        <NewWorkerWindow {...props} />
      );
    case 'time':
      return <TimeWindow {...props} month={win.month} />;
    case 'history':
      return <HistoryWindow {...props} entity={win.entity} id={win.id} title={win.title} />;
    case 'lines':
      return (
        <LinesWindow
          {...props}
          title={win.title}
          sub={win.sub}
          lines={win.lines}
          note={win.note}
          total={win.total}
        />
      );
    case 'taxPick':
      return <TaxPickWindow {...props} />;
    case 'tax':
      return <TaxPayWindow {...props} item={win.item} />;
    case 'over':
      return <OverWindow {...props} personId={win.personId} month={win.month} />;
    case 'payDay':
      return <PayDayWindow {...props} />;
    case 'example':
      return <ExampleWindow {...props} />;
    case 'reason':
      return (
        <ReasonWindow
          {...props}
          title={win.title}
          sub={win.sub}
          ok={win.ok}
          path={win.path}
          done={win.done}
          close={win.close}
        />
      );
    case 'ask':
      return <AskWindow {...props} win={win} />;
  }
}

function AskWindow({ open, onClose, win }: WindowProps & { win: Extract<PayWin, { w: 'ask' }> }) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title={win.title}
      text={win.text}
      ok={win.ok}
      cancel={win.cancel}
      danger={win.danger}
      onConfirm={() => void win.run()}
    />
  );
}

/* ── Для других вкладок «Учёта» ── */

/** Окна зарплаты для «Платёжного календаря», «Долгов», «Закрытия месяца», «Операций». */
export function usePayOpener() {
  const { api, node } = usePayStack();
  const create = usePayCreate(api);
  return { api, create, dialogs: node };
}

/** Документ месяца, ведомость, «Уплачено», «Удержать лишнее» — из календаря и «Долгов». */
export function usePayWindows(): {
  sheet: (month: YearMonth) => void;
  payOut: (month: YearMonth) => void;
  payTax: (o: { tax: 'soc' | 'tax'; month: YearMonth; left: number }) => void;
  over: (o: { personId: string; month: YearMonth }) => void;
  dialogs: ReactNode;
} {
  const t = useT();
  const client = useQueryClient();
  const { api, create, dialogs } = usePayOpener();
  const errorText = useErrorText();
  const toast = useToast();
  const fail = (e: unknown) =>
    toast(e instanceof ApiFailure ? errorText(e.error) : t('err.network'), {
      bad: true,
      icon: 'alert',
    });
  const sheet = async (month: YearMonth) => {
    const found = await client.fetchQuery(payOverviewQuery(month)).catch(fail);
    if (!found) return;
    const { sheetId } = found;
    if (sheetId) api.open({ w: 'sheet', id: sheetId });
    else await create.sheet(month);
  };
  const payTax = async (o: { tax: 'soc' | 'tax'; month: YearMonth }) => {
    const found = await client.fetchQuery(payTaxesQuery).catch(fail);
    if (!found) return;
    const item = found.items.find((x) => x.kind === o.tax && x.month === o.month && x.left > 0);
    api.open(item ? { w: 'tax', item } : { w: 'taxPick' });
  };
  return {
    sheet: (month) => void sheet(month),
    payOut: (month) => void create.list('pay', month),
    payTax: (o) => void payTax(o),
    over: (o) => api.open({ w: 'over', ...o }),
    dialogs,
  };
}
