'use client';

import type { YearMonth } from '@buhuchet/domain';
import { buttonClass, Icon, MiniTable, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { payOptionsQuery, payOverviewQuery } from './data';
import { Dot, fmt, Gate, monthText, Row } from './parts';
import { usePayWin } from './wins';
import { PayWindowsProvider } from './windows';

/* Шаги первой настройки про зарплату (прототип v229 mgmt-setup.js `maPartPpl`, `maPartTry`, `maExample`). */

/** Шаг «Сотрудники и стажёры»: вид и за что платим — каждому. */
export function SetupPeople() {
  return (
    <PayWindowsProvider>
      <People />
    </PayWindowsProvider>
  );
}

function People() {
  const t = useT();
  const win = usePayWin();
  const query = useQuery(payOptionsQuery);
  return (
    <div data-pay-setup="people" className="flex flex-col gap-2.5">
      <p className="m-0 text-[12.5px] text-muted">{t('pay.w.setup_people')}</p>
      <Gate query={query}>
        {(o) => (
          <div>
            {[
              ...o.people.map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
              ...o.missing.map((p) => ({ id: p.id, name: p.short, kind: null })),
            ].map((p) => (
              <Row
                key={p.id}
                name={p.id}
                title={p.name}
                hint={p.kind ? t(`mac.kind.${p.kind}`) : t('pay.w.not_filled')}
                lead={<Dot icon={p.kind ? 'check' : 'user'} on={!!p.kind} />}
                onOpen={() =>
                  win.open(p.kind ? { w: 'person', id: p.id } : { w: 'terms', id: p.id })
                }
              >
                <Icon name="right" size="sm" />
              </Row>
            ))}
          </div>
        )}
      </Gate>
      <div>
        <button
          type="button"
          data-pay-setup-worker=""
          className={buttonClass('default', 'sm')}
          onClick={() => win.open({ w: 'worker' })}
        >
          <Icon name="plus" size="sm" />
          {t('add.ma.worker')}
        </button>
      </div>
    </div>
  );
}

/** Шаг «Пробный расчёт»: ничего не записывает. */
export function SetupTry() {
  const options = useQuery(payOptionsQuery);
  return <Gate query={options}>{(o) => <Try month={o.workMonth} />}</Gate>;
}
function Try({ month: m }: { month: YearMonth }) {
  const t = useT();
  const query = useQuery(payOverviewQuery(m));
  return (
    <div data-pay-setup="try" className="flex flex-col gap-2.5">
      <Gate query={query}>
        {({ month, rows }) => {
          if (!rows.length) return <Note tone="warn">{t('pay.w.try_empty')}</Note>;
          const sum = (k: 'gross' | 'net' | 'cost') => fmt(rows.reduce((a, r) => a + r[k], 0));
          return (
            <>
              <p className="m-0 text-[12.5px] text-muted">
                {t('pay.w.try_hint', { month: monthText(month) })}
              </p>
              <MiniTable
                label={t('pay.w.try_title')}
                empty=""
                columns={[
                  { key: 'who', label: t('pay.c.who') },
                  { key: 'gross', label: t('pay.c.gross'), numeric: true },
                  { key: 'net', label: t('pay.c.net'), numeric: true },
                  { key: 'cost', label: t('pay.c.cost'), numeric: true },
                ]}
                rows={[
                  ...rows.map((r) => ({
                    key: r.personId,
                    cells: { who: r.name, gross: fmt(r.gross), net: fmt(r.net), cost: fmt(r.cost) },
                  })),
                  {
                    key: 'total',
                    total: true,
                    cells: {
                      who: t('pay.w.total'),
                      gross: sum('gross'),
                      net: sum('net'),
                      cost: sum('cost'),
                    },
                  },
                ]}
              />
            </>
          );
        }}
      </Gate>
    </div>
  );
}

/** «Пример расчёта»: кнопка с окном, где сотрудник выдуманный. */
export function PayExample({ label }: { label?: string }) {
  return (
    <PayWindowsProvider>
      <ExampleButton label={label} />
    </PayWindowsProvider>
  );
}
function ExampleButton({ label }: { label?: string }) {
  const t = useT();
  const win = usePayWin();
  return (
    <button
      type="button"
      data-pay-example=""
      className={buttonClass('default', 'sm')}
      onClick={() => win.open({ w: 'example' })}
    >
      {label ?? t('pay.w.example')}
    </button>
  );
}
