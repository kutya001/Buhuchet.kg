'use client';

import {
  formatDateRu,
  monthOf,
  payFullMonth,
  type PayWorkKind,
  type YearMonth,
} from '@buhuchet/domain';
import type { PayHow } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  FormGrid,
  HelpTip,
  MiniTable,
  Modal,
  Note,
  Timeline,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../l10n/provider';
import { mySlipQuery, payHistoryQuery, payHowQuery, payOptionsQuery } from './data';
import {
  Faint,
  fmt,
  Gate,
  historyItems,
  Line,
  monthText,
  numberText,
  parseNumber,
  SelectField,
  som,
  TextField,
  Total,
  usePaySave,
  type WindowProps,
} from './parts';
import { usePayWin, type ListLine } from './wins';

/* «Как посчитано», расчётный листок, пример расчёта, история, список сумм (прототип v229 maHowHtml, maExample). */

const free = (kind: PayWorkKind) => kind === 'st' || kind === 'ip';
export const KINDS: readonly PayWorkKind[] = ['td', 'sov', 'ip', 'st'];

/** Кнопка «Готово» внизу окна; слева — свои кнопки. */
export function DoneFooter({
  onClose,
  label,
  children,
}: {
  onClose: () => void;
  label?: string;
  children?: React.ReactNode;
}) {
  const t = useT();
  return (
    <>
      {children}
      <div className="flex-1" />
      <button type="button" data-pay-done="" className={buttonClass('cta')} onClick={onClose}>
        {label ?? t('pay.w.done')}
      </button>
    </>
  );
}

/** Разбор суммы месяца: начислено, удержано, выплаты, «Стоит фирме» (у своего листка последнего нет). */
export function HowBody({ how, own = false }: { how: PayHow; own?: boolean }) {
  const t = useT();
  const win = usePayWin();
  const { save } = usePaySave();
  const h = how;
  const noHold = free(h.kind);
  const base = h.gross - h.sick;
  const month = monthText(h.month);
  const cancel = (x: PayHow['withheld'][number]) =>
    win.open({
      w: 'ask',
      title: t('pay.w.hold_undo'),
      text: t('pay.w.hold_undo_text', { sum: som(x.sum), month, from: monthText(x.from) }),
      ok: t('pay.w.hold_undo_ok'),
      cancel: t('pay.w.not_now'),
      run: () =>
        save('post', `/withholdings/${x.id}/cancel`, undefined, {
          text: t('pay.w.hold_undone'),
        }),
    });
  return (
    <div data-pay-how={h.personId} className="flex flex-col gap-3">
      <Box title={t('pay.c.gross')}>
        {h.lines.length ? (
          h.lines.map((l, i) => (
            <Line key={`${l.k}${i}`} title={<b>{l.title}</b>} hint={l.how} sum={som(l.sum)} />
          ))
        ) : (
          <Faint>{t('pay.w.no_lines')}</Faint>
        )}
        <Total strong label={t('pay.how.all')} value={som(h.gross)} />
      </Box>
      <Box title={t('pay.c.held')}>
        {noHold ? (
          <div className="text-[12.5px] text-muted">
            {h.kind === 'st' ? t('pay.w.free_st') : t('pay.w.free_ip')}
          </div>
        ) : (
          <>
            <Line
              title={<b>{t('pay.how.soc')}</b>}
              hint={[
                t('pay.w.soc_of', {
                  percent: numberText(h.employeePercent),
                  base: h.sick ? som(base) : t('pay.w.accrued_gen'),
                }),
                h.cap !== null && h.cap < base
                  ? t('pay.w.soc_cap', {
                      cap: som(h.cap),
                    })
                  : '',
                h.sick ? t('pay.w.sick_out') : '',
              ].join('')}
              sum={som(h.soc)}
            />
            <Line
              title={<b>{t('pay.how.tax')}</b>}
              hint={[
                t('pay.w.tax_of', {
                  base: som(base),
                  soc: som(h.soc),
                  deduction: h.deduction ? t('pay.w.deduction', { sum: som(h.deduction) }) : '',
                }),
                h.deduction
                  ? ''
                  : h.kind === 'sov'
                    ? t('pay.w.no_ded_sov')
                    : t('pay.w.no_ded_days'),
              ].join('')}
              sum={som(h.tax)}
            />
          </>
        )}
        <Total strong label={t('pay.c.net')} value={som(h.net)} />
      </Box>
      <Box title={t('pay.w.payouts')}>
        {h.payouts.length ? (
          h.payouts.map((p) => (
            <Line
              key={p.id}
              title={`${p.kind === 'adv' ? t('pay.out.adv') : t('pay.w.payout')} · ${formatDateRu(p.date)}`}
              sum={som(p.sum)}
            />
          ))
        ) : (
          <Faint>{t('pay.w.no_payouts')}</Faint>
        )}
        {h.withheld.map((x) => (
          <Line
            key={x.id}
            title={t('pay.w.held_over', { month: monthText(x.from) })}
            hint={t(`pay.w.why.${x.reason}`)}
            sum={som(x.sum)}
          >
            {!own && h.canCancelWithheld ? (
              <button
                type="button"
                data-pay-hold-undo={x.id}
                className={buttonClass('default', 'sm')}
                onClick={() => cancel(x)}
              >
                {t('pay.w.undo')}
              </button>
            ) : null}
          </Line>
        ))}
        {h.over > 0 ? (
          <Line title={t('pay.w.over')} hint={t('pay.w.over_hint')} sum={som(h.over)} />
        ) : null}
        <Total strong label={t('pay.w.to_get')} value={som(h.left)} />
      </Box>
      {h.bonuses.length ? (
        <Box title={t('pay.w.apart')}>
          {h.bonuses.map((b, i) => (
            <Line
              key={i}
              title={t('pay.w.bonus', { date: formatDateRu(b.date) })}
              hint={b.note}
              sum={som(b.sum)}
            />
          ))}
          <div className="text-[12px] text-muted">{t('pay.w.bonus_hint')}</div>
        </Box>
      ) : null}
      {h.year ? (
        <Box title={t('pay.w.year_title', { year: h.month.slice(0, 4) })}>
          <Total label={t('pay.c.gross')} value={som(h.year.gross)} />
          {noHold ? null : (
            <>
              <Total label={t('pay.w.year_soc')} value={som(h.year.soc)} />
              <Total label={t('pay.how.tax')} value={som(h.year.tax)} />
            </>
          )}
        </Box>
      ) : null}
      {own || !h.firm ? null : (
        <Box title={t('pay.c.cost')}>
          <Total label={t('pay.c.gross')} value={som(h.gross)} />
          {noHold ? null : (
            <Total
              label={
                <>
                  {t('pay.w.firm_soc', {
                    percent: numberText(h.firm.percent),
                  })}
                  {h.firm.average !== null && h.firm.average > base ? (
                    <>
                      {t('pay.w.firm_avg', { sum: som(h.firm.average) })}{' '}
                      <HelpTip label={t('pay.w.why_so')} text={t('pay.w.firm_avg_tip')} />
                    </>
                  ) : null}
                </>
              }
              value={som(h.firm.sum)}
            />
          )}
          {h.firm.top > 0 ? (
            <Total
              label={
                <>
                  {t('pay.w.top')} <HelpTip label={t('pay.w.why_so')} text={t('pay.w.top_tip')} />
                  {h.firm.topFrom ? (
                    <span className="block text-[12px] text-muted">
                      {t('pay.w.top_of', {
                        avg: som(h.firm.topFrom.average),
                        base: som(h.firm.topFrom.base),
                      })}
                      {h.firm.topFrom.before
                        ? t('pay.w.top_before', {
                            sum: som(h.firm.topFrom.before),
                          })
                        : ''}
                    </span>
                  ) : null}
                </>
              }
              value={som(h.firm.top)}
            />
          ) : null}
          <Total strong label={t('pay.w.total')} value={som(h.firm.cost)} />
        </Box>
      )}
    </div>
  );
}

export function HowWindow({
  open,
  onClose,
  personId,
  month,
  fix,
}: WindowProps & { personId: string; month: YearMonth; fix?: boolean }) {
  const t = useT();
  const win = usePayWin();
  const query = useQuery(payHowQuery(personId, month, fix));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={query.data?.name ?? t('pay.w.how')}
      sub={t('pay.w.how_sub', { month: monthText(month) })}
      footer={
        <DoneFooter onClose={onClose}>
          <button
            type="button"
            data-pay-how-terms=""
            className={buttonClass()}
            onClick={() => win.open({ w: 'person', id: personId })}
          >
            {t('pay.w.terms')}
          </button>
        </DoneFooter>
      }
    >
      <Gate query={query}>
        {(how) => (
          <div className="flex flex-col gap-3">
            {how.noContract ? <Note tone="warn">{t('pay.w.no_contract')}</Note> : null}
            <HowBody how={how} />
          </div>
        )}
      </Gate>
    </Modal>
  );
}

/** Свой листок из «Моего профиля»: без «Стоит фирме». */
export function SlipWindow({ open, onClose, month }: WindowProps & { month: YearMonth }) {
  const t = useT();
  const query = useQuery(mySlipQuery(month));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('pay.w.slip', { month: monthText(month) })}
      sub={query.data?.name}
      footer={<DoneFooter onClose={onClose} />}
    >
      <Gate query={query}>{(how) => <HowBody how={how} own />}</Gate>
    </Modal>
  );
}

export function HistoryWindow({
  open,
  onClose,
  entity,
  id,
  title,
}: WindowProps & { entity: 'pay_sheet' | 'pay_list' | 'pay_terms'; id: string; title: string }) {
  const t = useT();
  const query = useQuery(payHistoryQuery(entity, id));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={title}
      footer={<DoneFooter onClose={onClose} />}
    >
      <Gate query={query}>
        {({ items }) =>
          items.length ? (
            <Box>
              <Timeline label={title} items={historyItems(items, t('status.system'))} />
            </Box>
          ) : (
            <Faint>{t('pay.w.empty')}</Faint>
          )
        }
      </Gate>
    </Modal>
  );
}

/** История внутри карточки. */
export function HistoryBox({ entity, id }: { entity: 'pay_list' | 'pay_terms'; id: string }) {
  const t = useT();
  const { data } = useQuery(payHistoryQuery(entity, id));
  return data?.items.length ? (
    <Box title={t('pay.w.history')}>
      <Timeline label={t('pay.w.history')} items={historyItems(data.items, t('status.system'))} />
    </Box>
  ) : null;
}

/** Список записей за цифрой: название, пояснение, сумма, «Итого» (прототип `maListDlg`). */
export function LinesWindow({
  open,
  onClose,
  title,
  sub,
  lines,
  note,
  total = true,
}: WindowProps & {
  title: string;
  sub: string;
  lines: readonly ListLine[];
  note?: string;
  total?: boolean;
}) {
  const t = useT();
  const win = usePayWin();
  const openable = lines.some((l) => l.open);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={title}
      sub={sub}
      footer={<DoneFooter onClose={onClose} />}
    >
      <div className="flex flex-col gap-3">
        {note ? <Note>{note}</Note> : null}
        <MiniTable
          label={title}
          headless
          phoneCards={false}
          empty={t('pay.w.no_records')}
          columns={[
            { key: 'title', label: '' },
            { key: 'sum', label: '', numeric: true },
          ]}
          rows={[
            ...lines.map((l) => ({
              key: l.id,
              cells: {
                title: (
                  <>
                    {l.title}
                    {l.hint ? <div className="text-[12px] text-muted">{l.hint}</div> : null}
                  </>
                ),
                sum: fmt(l.sum),
              },
            })),
            ...(total && lines.length
              ? [
                  {
                    key: 'total',
                    total: true,
                    cells: {
                      title: t('pay.w.total'),
                      sum: fmt(lines.reduce((a, l) => a + l.sum, 0)),
                    },
                  },
                ]
              : []),
          ]}
          onOpen={
            openable
              ? (key) => {
                  const line = lines.find((l) => l.id === key);
                  if (line?.open) win.open(line.open);
                }
              : undefined
          }
        />
      </div>
    </Modal>
  );
}

/** «Пример расчёта» на выдуманном сотруднике: данных фирмы не трогает. */
export function ExampleWindow({ open, onClose }: WindowProps) {
  const t = useT();
  const id = useId();
  const options = useQuery(payOptionsQuery);
  const [text, setText] = useState('80000');
  const [kind, setKind] = useState<PayWorkKind>('td');
  const gross = Math.round((parseNumber(text) ?? 0) * 100);
  const noHold = free(kind);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('pay.w.example')}
      sub={t('pay.w.example_sub')}
      footer={<DoneFooter onClose={onClose} label={t('pay.w.clear')} />}
    >
      <Gate query={options}>
        {({ rates, today }) => {
          const r = payFullMonth(
            { kind, rate: 1, extraDeduction: 0, noAvg: false, methods: { salary: { v: gross } } },
            rates,
            { feeCharge: 0, contractors: 0 },
          );
          const { deduction } = r;
          return (
            <div data-pay-example={monthOf(today)} className="flex flex-col gap-3">
              <FormGrid>
                <TextField
                  id={id}
                  name="gross"
                  label={t('pay.w.gross_som')}
                  numeric
                  value={text}
                  onChange={setText}
                />
                <SelectField
                  id={id}
                  name="kind"
                  label={t('pay.w.kind')}
                  value={kind}
                  options={KINDS.map((k) => [k, t(`mac.kind.${k}`)])}
                  onChange={(v) => setKind(v as PayWorkKind)}
                />
              </FormGrid>
              <Box>
                <Total label={t('pay.c.gross')} value={som(r.gross)} />
                {noHold ? (
                  <Total label={t('pay.w.tax_soc')} value={t('pay.w.not_held')} />
                ) : (
                  <>
                    <Total
                      label={t('pay.w.emp_soc', {
                        percent: numberText(rates.emp * 100),
                      })}
                      value={`−${som(r.soc)}`}
                    />
                    <Total
                      label={t('pay.w.tax_line', {
                        base: som(r.gross),
                        soc: som(r.soc),
                        deduction: deduction ? ` − ${som(deduction)}` : '',
                      })}
                      value={`−${som(r.tax)}`}
                    />
                  </>
                )}
                <Total strong tone="ok" label={t('pay.c.net')} value={som(r.net)} />
                {noHold ? null : (
                  <Total
                    label={`${t('pay.w.firm_over', {
                      percent: numberText(rates.firm * 100),
                    })}${r.wage > r.gross ? t('pay.w.firm_avg', { sum: som(r.wage) }) : ''}`}
                    value={`+${som(r.firm)}`}
                  />
                )}
                {r.top > 0 ? (
                  <Total
                    label={`${t('pay.w.top')}: ${t('pay.w.top_of', { avg: som(r.wage), base: som(r.base) })}`}
                    value={`+${som(r.top)}`}
                  />
                ) : null}
                <Total strong label={t('pay.c.cost')} value={som(r.cost)} />
              </Box>
              <Note>{t('pay.w.example_note')}</Note>
            </div>
          );
        }}
      </Gate>
    </Modal>
  );
}
