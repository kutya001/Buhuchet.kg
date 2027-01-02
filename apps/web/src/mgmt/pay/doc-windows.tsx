'use client';

import { formatDateRu, PAY_METHODS, type PayMethod, type YearMonth } from '@buhuchet/domain';
import { PayCreated, type PayOptions, type PayRowView, type PaySheetView } from '@buhuchet/shared';
import {
  ActionMenu,
  Box,
  buttonClass,
  CHECKBOX_CLASS,
  CheckRow,
  Fold,
  FormGrid,
  Icon,
  iconButtonClass,
  inputClass,
  MiniTable,
  Modal,
  Note,
  useToast,
  type ActionEntry,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { payGrossQuery, payOptionsQuery, payRequest, paySheetQuery } from './data';
import { DoneFooter } from './how';
import {
  Faint,
  fmt,
  Gate,
  monthOptions,
  monthText,
  monthTitle,
  noErrors,
  openMonths,
  parseAmount,
  PayForm,
  Row,
  SelectField,
  som,
  StatePill,
  TextField,
  Total,
  usePaySave,
  useRequestKey,
  useValues,
  type WindowProps,
} from './parts';
import { WideRows } from './sheet-wide';
import { usePayWin, type PayWinApi, type PayWin } from './wins';

/*
 * Документ начисления, «Настроить», «Исправить», премия и корректировка (доработки 01.01.2027, П6–П8, К3–К7;
 * прототип v229 mgmt-doc.js).
 */

/* ── Создать документ и ведомость ── */

/** Создать запись без вопросов и открыть её окном (прототип `maNewDoc`, `maPlNew`). */
export function usePayCreate(api?: PayWinApi) {
  const t = useT();
  const inside = usePayWin();
  const win = api ?? inside;
  const { save, busy } = usePaySave();
  const sheet = async (month?: YearMonth) => {
    const res = await save('post', '/sheets', month ? { month } : {}, {
      text: t('pay.w.doc_made'),
    });
    if (res.ok) win.open({ w: 'sheet', id: PayCreated.parse(res.data).id });
  };
  const list = async (kind?: 'pay' | 'adv', month?: YearMonth) => {
    const res = await save('post', '/lists', {
      ...(kind ? { kind } : {}),
      ...(month ? { month } : {}),
    });
    if (res.ok) win.open({ w: 'list', id: PayCreated.parse(res.data).id });
  };
  return { sheet, list, busy };
}

/** Меню у кнопки: место — под ней. */
export function useMenu(label: string) {
  const [menu, setMenu] = useState<{
    place: { x: number; y: number };
    items: ActionEntry[];
  } | null>(null);
  const show = (at: HTMLElement, items: ActionEntry[]) => {
    const r = at.getBoundingClientRect();
    setMenu({ place: { x: r.left, y: r.bottom + 4 }, items });
  };
  const node = menu ? (
    <ActionMenu items={menu.items} place={menu.place} label={label} onClose={() => setMenu(null)} />
  ) : null;
  return { show, node };
}

/** Данные о документе, которых хватает для меню: и у строки таблицы, и у окна. */
export interface SheetBrief {
  id: string;
  title: string;
  month: YearMonth;
  version: number;
  /** Черновик или исправление: суммы меняются. */
  open: boolean;
  approved: boolean;
  fixing: boolean;
  shut: boolean;
  hasOuts: boolean;
}

/** Действия с документом: одни и те же в таблице и в окне (прототип `maDocActs`). */
export function useSheetActions() {
  const t = useT();
  const win = usePayWin();
  const { data: options } = useQuery(payOptionsQuery);
  const { save } = usePaySave();
  const run = !!options?.can.run;
  return (s: SheetBrief, outside: boolean, taxNumbers?: () => void): ActionEntry[] => {
    const month = monthText(s.month);
    const act = (on: boolean, x: ActionEntry): ActionEntry[] => (on ? [x] : []);
    return [
      ...act(outside, {
        id: 'open',
        label: t('pay.w.open'),
        icon: 'file',
        run: () => win.open({ w: 'sheet', id: s.id }),
      }),
      ...act(run && s.approved && !s.fixing, {
        id: 'fix',
        label: t('pay.w.fix'),
        icon: 'edit',
        sub: t('pay.w.fix_sub'),
        disabled: s.shut,
        reason: t('pay.w.shut_reason'),
        run: () => win.open({ w: 'fix', id: s.id, version: s.version, month: s.month }),
      }),
      ...act(run && s.open, {
        id: 'corr',
        label: t('pay.w.corr_sum'),
        icon: 'edit',
        run: () => win.open({ w: 'corr', month: s.month }),
      }),
      ...act(run && s.open, {
        id: 'prem',
        label: t('pay.w.add_prem'),
        icon: 'star',
        run: () => win.open({ w: 'prem', month: s.month }),
      }),
      ...act(run && s.open, {
        id: 'absence',
        label: t('pay.w.add_absence'),
        icon: 'calendar',
        run: () => win.open({ w: 'absence' }),
      }),
      {
        id: 'time',
        label: t('pay.w.time_month'),
        icon: 'table',
        run: () => win.open({ w: 'time', month: s.month }),
      },
      ...act(!!taxNumbers && s.approved, {
        id: 'numbers',
        label: t('pay.w.numbers'),
        icon: 'file',
        run: () => taxNumbers?.(),
      }),
      {
        id: 'history',
        label: t('pay.w.doc_history'),
        icon: 'history',
        run: () =>
          win.open({
            w: 'history',
            entity: 'pay_sheet',
            id: s.id,
            title: t('pay.w.history_of', { month }),
          }),
      },
      ...act(run && !s.approved, {
        id: 'delete',
        label: t('pay.w.doc_delete'),
        icon: 'trash',
        danger: true,
        disabled: s.hasOuts,
        reason: t('pay.w.has_outs'),
        run: () =>
          win.open({
            w: 'ask',
            title: t('pay.w.doc_delete_ask', { month }),
            text: t('pay.w.doc_delete_text'),
            ok: t('pay.w.delete'),
            danger: true,
            run: async () => {
              const res = await save(
                'post',
                `/sheets/${s.id}/delete`,
                { version: s.version },
                {
                  text: t('pay.w.doc_deleted'),
                  icon: 'trash',
                },
              );
              if (res.ok) win.close('sheet');
            },
          }),
      }),
    ];
  };
}

/** Кнопка «В Excel» по готовому пути. */
export function ExportButton({
  path,
  query,
  label,
  small,
}: {
  path: string;
  query?: Record<string, string>;
  label?: string;
  small?: boolean;
}) {
  const t = useT();
  const { data } = useQuery(payOptionsQuery);
  const exporter = useListExport(() => payRequest('get', path, { query }));
  if (!data?.can.export) return null;
  return (
    <button
      type="button"
      data-pay-export=""
      disabled={exporter.exporting}
      className={buttonClass('default', small ? 'sm' : 'md')}
      onClick={() => void exporter.run()}
    >
      <Icon name="download" size="sm" />
      {label ?? t('pay.w.excel')}
    </button>
  );
}

/* ── Окно документа ── */

/** Подпись и значение в шапке окна (`.ma-hg`). */
export const Head = ({ items }: { items: readonly (readonly [string, ReactNode])[] }) => (
  <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-[18px] gap-y-3 max-md:grid-cols-2">
    {items.map(([label, value]) => (
      <div key={label} className="flex min-w-0 flex-col items-start gap-[5px]">
        <span className="text-[12.5px] text-muted">{label}</span>
        {typeof value === 'string' || typeof value === 'number' ? (
          <b className="tabular-nums">{value}</b>
        ) : (
          value
        )}
      </div>
    ))}
  </div>
);

/** «оклад 80 000 · премия 5 000». */
export function useLinesText() {
  const t = useT();
  return (r: Pick<PayRowView, 'lines'>) =>
    r.lines
      .filter((l) => l.sum)
      .map((l) => `${l.title.toLowerCase()} ${fmt(l.sum)}`)
      .join(' · ') || t('pay.w.no_lines_short');
}

const sum = (
  rows: readonly PayRowView[],
  k: 'gross' | 'soc' | 'tax' | 'advance' | 'due' | 'left' | 'cost' | 'net',
) => rows.reduce((a, r) => a + r[k], 0);

/** Сотрудники документа и отдельно стажёры; нажатие — «Как посчитано», карандаш — поправить. */
function SheetRows({
  rows,
  month,
  edit,
  fix,
  wide,
  onWide,
}: {
  rows: readonly PayRowView[];
  month: YearMonth;
  fix: boolean;
  edit: boolean;
  /** «Подробнее»: полная таблица по группам (С1). */
  wide: boolean;
  onWide: (wide: boolean) => void;
}) {
  const t = useT();
  const win = usePayWin();
  const menu = useMenu(t('pay.w.adjust'));
  const text = useLinesText();
  const actions = (personId: string): ActionEntry[] => [
    {
      id: 'corr',
      label: t('pay.w.corr_sum'),
      icon: 'edit',
      sub: t('pay.w.corr_sub'),
      run: () => win.open({ w: 'corr', personId, month }),
    },
    {
      id: 'prem',
      label: t('ma.met.prem'),
      icon: 'star',
      run: () => win.open({ w: 'prem', personId, month }),
    },
    {
      id: 'absence',
      label: t('add.ma.absence'),
      icon: 'calendar',
      run: () => win.open({ w: 'absence', personId }),
    },
    {
      id: 'time',
      label: t('pay.tab.time'),
      icon: 'table',
      run: () => win.open({ w: 'time', month }),
    },
    {
      id: 'person',
      label: t('pay.w.labour'),
      icon: 'user',
      run: () => win.open({ w: 'person', id: personId }),
    },
  ];
  const pencil = (r: PayRowView) => (
    <button
      type="button"
      data-pay-adjust={r.personId}
      className={iconButtonClass('sm')}
      title={t('pay.w.adjust')}
      aria-label={t('pay.w.adjust_of', { name: r.name })}
      onClick={(e) => {
        e.stopPropagation();
        menu.show(e.currentTarget, actions(r.personId));
      }}
    >
      <Icon name="edit" size="sm" />
    </button>
  );
  const bare = (r: PayRowView) =>
    r.noContract ? (
      <span className="text-[12px] text-caution-label">{t('pay.w.no_contract_short')}</span>
    ) : null;
  const open = (personId: string) => win.open({ w: 'how', personId, month, fix });
  const first = rows.some((r) => r.kind !== 'st');
  const box = (
    title: string,
    interns: boolean,
    node: (title: string, list: readonly PayRowView[], interns: boolean) => ReactNode,
  ) => {
    const list = rows.filter((r) => (r.kind === 'st') === interns);
    if (!list.length) return null;
    return (
      <Box
        title={title}
        actions={
          <>
            <span className="text-[12px] font-normal text-muted max-md:hidden">
              {t('pay.w.row_hint')}
            </span>
            {interns !== first ? (
              <button
                type="button"
                data-pay-wide-toggle=""
                aria-pressed={wide}
                className={buttonClass('default', 'sm')}
                onClick={() => onWide(!wide)}
              >
                <Icon name={wide ? 'up' : 'table'} size="sm" />
                {t(wide ? 'pay.wide.less' : 'pay.wide.more')}
              </button>
            ) : null}
          </>
        }
      >
        {node(title, list, interns)}
      </Box>
    );
  };
  const full = (title: string, list: readonly PayRowView[], interns: boolean) => (
    <WideRows
      label={title}
      rows={list}
      interns={interns}
      name={(r) => (
        <>
          {r.name} {bare(r)}
        </>
      )}
      edit={edit ? pencil : undefined}
      onOpen={open}
    />
  );
  const table = (title: string, list: readonly PayRowView[], interns: boolean) => (
    <MiniTable
      label={title}
      empty=""
      columns={[
        { key: 'name', label: t('pay.c.who') },
        { key: 'gross', label: t('pay.c.gross'), numeric: true },
        ...(interns
          ? []
          : [
              { key: 'soc', label: t('pay.how.soc_short'), numeric: true },
              { key: 'tax', label: t('pay.how.tax_short'), numeric: true },
            ]),
        { key: 'advance', label: t('pay.out.adv'), numeric: true },
        { key: 'due', label: t('pay.doc.due'), numeric: true },
        { key: 'left', label: t('pay.c.left'), numeric: true },
        { key: 'cost', label: t('pay.c.cost'), numeric: true },
        ...(edit ? [{ key: 'edit', label: '', actions: true, width: 40 }] : []),
      ]}
      rows={[
        ...list.map((r) => ({
          key: r.personId,
          cells: {
            name: (
              <>
                {r.name}
                <div className="max-w-[360px] text-[12px] whitespace-normal text-muted">
                  {text(r)}
                </div>
                {bare(r)}
              </>
            ),
            gross: fmt(r.gross),
            soc: fmt(r.soc),
            tax: fmt(r.tax),
            advance: fmt(r.advance),
            due: <b>{fmt(r.due)}</b>,
            left: fmt(r.left),
            cost: fmt(r.cost),
            edit: pencil(r),
          },
        })),
        {
          key: 'total',
          total: true,
          cells: {
            name: t('pay.w.total'),
            gross: fmt(sum(list, 'gross')),
            soc: fmt(sum(list, 'soc')),
            tax: fmt(sum(list, 'tax')),
            advance: fmt(sum(list, 'advance')),
            due: fmt(sum(list, 'due')),
            left: fmt(sum(list, 'left')),
            cost: fmt(sum(list, 'cost')),
          },
        },
      ]}
      onOpen={open}
    />
  );
  return (
    <>
      {box(t('pay.tab.ppl'), false, wide ? full : table)}
      {box(t('pay.w.interns'), true, wide ? full : table)}
      {menu.node}
    </>
  );
}

/** Строки «Цифры для отчёта по налогу и взносам». */
function numbersWindow(t: ReturnType<typeof useT>, s: PaySheetView): PayWin {
  const n = s.taxNumbers;
  const line = (id: string, title: string, value: number) => ({ id, title, sum: value });
  return {
    w: 'lines',
    title: t('pay.w.numbers'),
    sub: t('pay.w.numbers_sub', {
      month: monthText(s.month),
      n: n.people,
    }),
    total: false,
    note: t('pay.w.numbers_note'),
    lines: [
      line('taxed', t('pay.w.n_taxed'), n.taxed),
      ...(n.sick ? [line('sick', t('pay.w.n_sick'), n.sick)] : []),
      line('soc', t('pay.w.n_soc'), n.soc),
      line('firm', t('pay.c.firm'), n.firm),
      line('tax', t('pay.c.tax'), n.tax),
      line('top', t('pay.w.top'), n.top),
    ],
  };
}

function FixBox({
  s,
  onCancel,
  canRun,
}: {
  s: PaySheetView;
  onCancel: () => void;
  canRun: boolean;
}) {
  const t = useT();
  const fix = s.fix!;
  return (
    <Box
      title={t('pay.w.fixing')}
      actions={
        canRun ? (
          <button
            type="button"
            data-pay-fix-cancel=""
            className={buttonClass('default', 'sm')}
            onClick={onCancel}
          >
            {t('pay.w.fix_cancel')}
          </button>
        ) : undefined
      }
    >
      <div className="text-[12.5px] text-muted">{t('pay.w.fix_why', { reason: fix.reason })}</div>
      {fix.changes.length ? (
        <MiniTable
          label={t('pay.w.what_changes')}
          empty=""
          columns={[
            { key: 'name', label: t('pay.w.what_changes') },
            { key: 'was', label: t('pay.w.net_was'), numeric: true },
            { key: 'now', label: t('pay.w.net_now'), numeric: true },
            { key: 'paid', label: t('pay.w.already_paid'), numeric: true },
            { key: 'then', label: t('pay.w.what_then') },
          ]}
          rows={fix.changes.map((c) => ({
            key: c.personId,
            wide: ['then'],
            cells: {
              name: c.name,
              was: fmt(c.was),
              now: <b>{fmt(c.now)}</b>,
              paid: fmt(c.paid),
              then:
                c.more > 0
                  ? t('pay.w.then_more', { sum: som(c.more) })
                  : c.more < 0
                    ? t('pay.w.then_over', {
                        sum: som(-c.more),
                      })
                    : t('pay.w.then_even'),
            },
          }))}
        />
      ) : (
        <div className="text-[12.5px] text-muted">{t('pay.w.fix_same')}</div>
      )}
    </Box>
  );
}

export function SheetWindow({ open, onClose, id }: WindowProps & { id: string }) {
  const t = useT();
  const query = useQuery(paySheetQuery(id));
  const s = query.data;
  const [wide, setWide] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="wide"
      expand={wide}
      title={s ? t('pay.doc.no', { n: s.no }) : t('pay.c.doc')}
      sub={s ? t('pay.w.for_month', { month: monthText(s.month) }) : undefined}
      footer={s ? <SheetFooter s={s} /> : <DoneFooter onClose={onClose} />}
    >
      <Gate query={query}>{(x) => <SheetBody s={x} wide={wide} onWide={setWide} />}</Gate>
    </Modal>
  );
}

const leftOf = (s: PaySheetView) => (s.open ? 0 : sum(s.rows, 'left'));

function SheetBody({
  s,
  wide,
  onWide,
}: {
  s: PaySheetView;
  wide: boolean;
  onWide: (wide: boolean) => void;
}) {
  const t = useT();
  const toast = useToast();
  const win = usePayWin();
  const { data: options } = useQuery(payOptionsQuery);
  const { save, busy } = usePaySave();
  const run = !!options?.can.run;
  const edit = run && s.open;
  const draft = edit && !s.fix;
  const put = (json: object, text?: string) =>
    save('put', `/sheets/${s.id}`, { version: s.version, ...json }, { text });
  const short = (personId: string) => s.people.find((p) => p.id === personId)?.short ?? '';
  const configured = [
    ...(s.config.off.length
      ? [
          t('pay.w.cfg_off', {
            names: s.config.off.map(short).filter(Boolean).join(', '),
          }),
        ]
      : []),
    ...Object.entries(s.config.met)
      .filter(([, list]) => list.length)
      .map(([personId, list]) =>
        t('pay.w.cfg_without', {
          name: short(personId),
          methods: list.map((k) => t(`ma.met.${k}`)).join('», «'),
        }),
      ),
  ].join('; ');
  const setDate = (value: string) => {
    if (!value) return;
    const first = `${s.month}-01`;
    if (value < first)
      return toast(t('pay.w.date_early', { date: formatDateRu(first) }), {
        bad: true,
        icon: 'alert',
      });
    if (options && value > options.today)
      return toast(t('pay.w.date_late'), {
        bad: true,
        icon: 'alert',
      });
    void put({ accruedOn: value });
  };
  const months = [...new Set([...s.months, s.month])].sort().reverse();
  return (
    <div data-pay-sheet={s.stage} className="flex flex-col gap-3">
      <Box>
        <Head
          items={[
            [
              t('pay.w.accrual_month'),
              draft && !s.hasOuts && months.length > 1 ? (
                <select
                  key="m"
                  data-pay-field="month"
                  aria-label={t('pay.w.accrual_month')}
                  className={inputClass()}
                  value={s.month}
                  disabled={busy}
                  onChange={(e) => void put({ month: e.target.value })}
                >
                  {monthOptions(months).map(([v, text]) => (
                    <option key={v} value={v}>
                      {text}
                    </option>
                  ))}
                </select>
              ) : (
                monthTitle(s.month)
              ),
            ],
            [
              t('pay.c.accrued'),
              draft ? (
                <input
                  key={s.accruedOn}
                  type="date"
                  data-pay-field="accruedOn"
                  aria-label={t('pay.c.accrued')}
                  className={inputClass()}
                  defaultValue={s.accruedOn}
                  min={`${s.month}-01`}
                  max={options?.today}
                  disabled={busy}
                  onBlur={(e) => {
                    if (e.target.value !== s.accruedOn) setDate(e.target.value);
                  }}
                />
              ) : (
                formatDateRu(s.accruedOn)
              ),
            ],
            [
              t('pay.c.state'),
              <StatePill key="s" code={s.stage} text={t(`pay.stage.${s.stage}`)} />,
            ],
            [t('pay.c.approved'), s.approvedOn ? formatDateRu(s.approvedOn) : '—'],
            [t('pay.c.people'), s.rows.length],
            [t('pay.c.gross'), som(sum(s.rows, 'gross'))],
            [t('pay.c.net'), som(sum(s.rows, 'net'))],
            [t('pay.c.left'), s.open ? '—' : som(leftOf(s))],
            [t('pay.c.cost'), som(sum(s.rows, 'cost'))],
          ]}
        />
      </Box>
      {s.fix ? (
        <FixBox
          s={s}
          canRun={run}
          onCancel={() =>
            win.open({
              w: 'ask',
              title: t('pay.w.fix_cancel_ask'),
              text: t('pay.w.fix_cancel_text'),
              ok: t('pay.w.fix_cancel'),
              cancel: t('pay.w.continue'),
              run: () => save('post', `/sheets/${s.id}/fix/cancel`, { version: s.version }),
            })
          }
        />
      ) : null}
      {s.stale ? (
        <Note tone="warn" icon="refresh">
          {t('pay.w.stale')}
        </Note>
      ) : null}
      {configured ? (
        <Note icon="sliders">{t('pay.w.configured', { what: configured })}</Note>
      ) : null}
      <SheetRows
        rows={s.rows}
        month={s.month}
        edit={edit}
        fix={!!s.fix}
        wide={wide}
        onWide={onWide}
      />
      {s.unpaid.length ? (
        <Fold
          box
          title={t('pay.w.unpaid', {
            month: monthText(s.month),
            n: s.unpaid.length,
          })}
        >
          {s.unpaid.map((x, i) => (
            <Row key={i} title={x.contractor} hint={x.person}>
              <b className="text-danger tabular-nums">{som(x.left)}</b>
            </Row>
          ))}
          <div className="text-[12px] text-muted">{t('pay.w.unpaid_hint')}</div>
        </Fold>
      ) : null}
    </div>
  );
}

function SheetFooter({ s }: { s: PaySheetView }) {
  const t = useT();
  const toast = useToast();
  const win = usePayWin();
  const { data: options } = useQuery(payOptionsQuery);
  const menu = useMenu(t('pay.w.more'));
  const actions = useSheetActions();
  const create = usePayCreate();
  const client = useQueryClient();
  const { save, busy } = usePaySave();
  const run = !!options?.can.run;
  const exporter = useListExport(() => payRequest('get', `/sheets/${s.id}/export`));
  const settings = s.config.off.length + Object.values(s.config.met).filter((x) => x.length).length;
  const month = monthText(s.month);
  const approve = () => {
    if (s.stale)
      return toast(t('pay.w.stale_first'), {
        bad: true,
        icon: 'refresh',
      });
    const go = (text: string) => async () => {
      await save(
        'post',
        `/sheets/${s.id}/approve`,
        { version: s.version, print: s.print },
        { text },
      );
    };
    if (s.fix)
      return win.open({
        w: 'ask',
        title: t('pay.w.fix_ask', { month }),
        text: s.fix.changes.length
          ? t('pay.w.fix_ask_text', {
              n: s.fix.changes.length,
              was: som(s.fix.netWas),
              now: som(s.fix.netNow),
            })
          : t('pay.w.fix_ask_same'),
        ok: t('pay.w.fix_save'),
        run: go(t('pay.w.fix_saved')),
      });
    const bare = s.rows.filter((r) => r.noContract).map((r) => r.name);
    win.open({
      w: 'ask',
      title: t('pay.w.approve_ask', { month }),
      text: [
        t('pay.w.approve_text', { net: som(sum(s.rows, 'net')), cost: som(sum(s.rows, 'cost')) }),
        ...(bare.length ? [t('pay.w.approve_bare', { names: bare.join(', ') })] : []),
      ].join(' '),
      ok: t('pay.w.approve'),
      run: go(t('pay.w.approved')),
    });
  };
  const more: ActionEntry[] = [
    ...actions(
      {
        id: s.id,
        title: t('pay.doc.no', { n: s.no }),
        month: s.month,
        version: s.version,
        open: s.open,
        approved: s.approvedOn !== null,
        fixing: !!s.fix,
        shut: s.shut,
        hasOuts: s.hasOuts,
      },
      false,
      () => win.open(numbersWindow(t, s)),
    ),
  ];
  if (options?.can.export)
    more.splice(-1, 0, {
      id: 'excel',
      label: t('pay.w.doc_excel'),
      icon: 'download',
      run: () => void exporter.run(),
    });
  return (
    <>
      <button
        type="button"
        data-pay-more=""
        className={buttonClass('ghost')}
        onClick={(e) => menu.show(e.currentTarget, more)}
      >
        <Icon name="more" size="sm" />
        {t('pay.w.more')}
      </button>
      {menu.node}
      <div className="flex-1" />
      {!run ? null : s.open ? (
        <>
          <button
            type="button"
            data-pay-set=""
            className={buttonClass()}
            onClick={() => win.open({ w: 'sheetSet', id: s.id })}
          >
            <Icon name="sliders" size="sm" />
            {settings ? t('pay.w.configure_n', { n: settings }) : t('pay.w.configure')}
          </button>
          <button
            type="button"
            data-pay-recalc=""
            className={buttonClass()}
            disabled={busy}
            onClick={() =>
              void save('post', `/sheets/${s.id}/recalculate`, undefined).then(async (res) => {
                if (!res.ok) return;
                const now = await client.fetchQuery(paySheetQuery(s.id));
                toast(
                  t('pay.w.recalculated', {
                    was: som(sum(s.rows, 'net')),
                    now: som(sum(now.rows, 'net')),
                  }),
                  { icon: 'check' },
                );
              })
            }
          >
            <Icon name="refresh" size="sm" />
            {t('pay.w.recalc')}
          </button>
          <button
            type="button"
            data-pay-approve=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={approve}
          >
            {s.fix ? t('pay.w.fix_save') : t('pay.w.approve')}
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            data-pay-fix=""
            className={buttonClass()}
            disabled={s.shut}
            title={s.shut ? t('pay.w.shut') : undefined}
            onClick={() => win.open({ w: 'fix', id: s.id, version: s.version, month: s.month })}
          >
            <Icon name="edit" size="sm" />
            {t('pay.w.fix')}
          </button>
          {leftOf(s) > 0 ? (
            <button
              type="button"
              data-pay-out=""
              className={buttonClass('cta')}
              disabled={create.busy}
              onClick={() => void create.list('pay', s.month)}
            >
              {t('pay.w.pay')}
            </button>
          ) : null}
        </>
      )}
    </>
  );
}

/* ── «Настроить документ» ── */

export function SheetSetWindow({ open, onClose, id }: WindowProps & { id: string }) {
  const t = useT();
  const query = useQuery(paySheetQuery(id));
  return query.data ? (
    <SheetSetForm open={open} onClose={onClose} s={query.data} />
  ) : (
    <Modal open={open} onClose={onClose} title={t('pay.w.set_title')}>
      <Gate query={query}>{() => null}</Gate>
    </Modal>
  );
}

function SheetSetForm({ open, onClose, s }: WindowProps & { s: PaySheetView }) {
  const t = useT();
  const toast = useToast();
  const win = usePayWin();
  const { busy, save } = usePaySave();
  const [off, setOff] = useState<readonly string[]>(s.config.off);
  const [met, setMet] = useState<Readonly<Record<string, readonly PayMethod[]>>>(s.config.met);
  const [dirty, setDirty] = useState(false);
  const ok = async () => {
    if (s.people.every((p) => off.includes(p.id)))
      return toast(t('pay.w.set_one'), { bad: true, icon: 'alert' });
    const res = await save(
      'put',
      `/sheets/${s.id}`,
      {
        version: s.version,
        config: { off, met: Object.fromEntries(Object.entries(met).filter(([, x]) => x.length)) },
      },
      { text: t('pay.w.doc_recalculated') },
    );
    if (res.ok) onClose();
  };
  const go = (w: PayWin) => () => {
    onClose();
    win.open(w);
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="wide"
      title={t('pay.w.set_title')}
      sub={t('pay.w.set_sub', {
        month: monthTitle(s.month),
      })}
      ok={t('pay.w.set_ok')}
      busy={busy}
      dirty={dirty}
      onOk={ok}
    >
      <div>
        {s.people.map((p) => (
          <div
            key={p.id}
            data-pay-set-person={p.id}
            className="flex items-start gap-2.5 border-b border-line py-2.5 last:border-b-0"
          >
            <input
              type="checkbox"
              className={CHECKBOX_CLASS}
              aria-label={p.name}
              checked={!off.includes(p.id)}
              onChange={(e) => {
                setDirty(true);
                setOff(e.target.checked ? off.filter((x) => x !== p.id) : [...off, p.id]);
              }}
            />
            <div className="min-w-0 grow">
              <div className="text-[13.5px] font-semibold">{p.name}</div>
              <div className="flex flex-wrap gap-x-3.5 gap-y-1 pt-1">
                {PAY_METHODS.filter((k) => p.methods.includes(k)).map((k) => (
                  <label
                    key={k}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] max-md:min-h-9"
                  >
                    <input
                      type="checkbox"
                      data-pay-set-method={k}
                      className={CHECKBOX_CLASS}
                      checked={!(met[p.id] ?? []).includes(k)}
                      onChange={(e) => {
                        setDirty(true);
                        const was = (met[p.id] ?? []).filter((x) => x !== k);
                        setMet({ ...met, [p.id]: e.target.checked ? was : [...was, k] });
                      }}
                    />
                    {t(`ma.met.${k}`)}
                  </label>
                ))}
                {p.methods.length ? null : <Faint>{t('pay.w.no_lines_short')}</Faint>}
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={go({ w: 'prem', month: s.month })}
        >
          <Icon name="star" size="sm" />
          {t('pay.w.add_prem')}
        </button>
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={go({ w: 'absence' })}
        >
          <Icon name="calendar" size="sm" />
          {t('pay.w.absence_btn')}
        </button>
      </div>
    </PayForm>
  );
}

/* ── «Исправить» ── */

export function FixWindow({
  open,
  onClose,
  id: sheetId,
  version,
  month,
}: WindowProps & { id: string; version: number; month: YearMonth }) {
  const t = useT();
  const id = useId();
  const win = usePayWin();
  const form = usePaySave(['reason']);
  const { v, put, dirty } = useValues({ reason: '' }, form.setErrors);
  const ok = async () => {
    const reason = v.reason.trim();
    if (!noErrors({ reason: !reason && t('pay.w.need_reason') }, form.setErrors)) return;
    const res = await form.save(
      'post',
      `/sheets/${sheetId}/fix`,
      { version, reason },
      {
        text: t('pay.w.fix_started'),
        icon: 'edit',
      },
    );
    if (!res.ok) return;
    onClose();
    win.open({ w: 'sheet', id: sheetId });
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      title={t('pay.w.fix_title', { month: monthText(month) })}
      sub={t('pay.w.fix_title_sub')}
      ok={t('pay.w.fix')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        <TextField
          id={id}
          name="reason"
          full
          required
          label={t('pay.w.fix_reason')}
          placeholder={t('pay.w.fix_reason_ph')}
          value={v.reason}
          error={form.errors.reason}
          onChange={(reason) => put({ reason })}
        />
      </FormGrid>
      <Note>{t('pay.w.fix_note')}</Note>
    </PayForm>
  );
}

/* ── Премия и корректировка ── */

/** Окно ждёт общие сведения вкладки: людей, месяцы. */
export function WithOptions({
  open,
  onClose,
  title,
  children,
}: WindowProps & { title: string; children: (o: PayOptions) => ReactNode }) {
  const query = useQuery(payOptionsQuery);
  return query.data ? (
    children(query.data)
  ) : (
    <Modal open={open} onClose={onClose} title={title}>
      <Gate query={query}>{() => null}</Gate>
    </Modal>
  );
}
export const personOptions = (t: ReturnType<typeof useT>, o: PayOptions) =>
  [['', t('pay.w.choose')], ...o.people.map((p) => [p.id, p.name] as const)] as const;

/** Все месяцы утверждены или закрыты: писать некуда. */
function NoMonths({ open, onClose, title }: WindowProps & { title: string }) {
  const t = useT();
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<DoneFooter onClose={onClose} />}>
      <Note icon="lock">{t('pay.w.all_approved')}</Note>
    </Modal>
  );
}

export function PremiumWindow(
  props: WindowProps & { personId?: string; month?: YearMonth; kind: 'premium' | 'correction' },
) {
  const t = useT();
  const title = props.kind === 'premium' ? t('ma.met.prem') : t('add.ma.corr');
  return (
    <WithOptions open={props.open} onClose={props.onClose} title={title}>
      {(o) =>
        openMonths(o).length ? (
          <PremiumForm {...props} title={title} options={o} />
        ) : (
          <NoMonths open={props.open} onClose={props.onClose} title={title} />
        )
      }
    </WithOptions>
  );
}

function PremiumForm({
  open,
  onClose,
  personId = '',
  month,
  kind,
  title,
  options,
}: WindowProps & {
  personId?: string;
  month?: YearMonth;
  kind: 'premium' | 'correction';
  title: string;
  options: PayOptions;
}) {
  const t = useT();
  const id = useId();
  const requestKey = useRequestKey();
  const correction = kind === 'correction';
  const form = usePaySave(['personId', 'month', 'amount', 'reason']);
  const months = openMonths(options);
  const first = month && months.includes(month) ? month : options.workMonth;
  const { v, put, dirty } = useValues(
    {
      personId,
      month: months.includes(first) ? first : months[0]!,
      way: '+' as '+' | '-' | '=',
      amount: '',
      reason: '',
      everyMonth: false,
    },
    form.setErrors,
  );
  const ok = async () => {
    const amount =
      v.way === '=' && /^0([.,]0+)?$/.test(v.amount.trim()) ? 0 : parseAmount(v.amount);
    const reason = v.reason.trim();
    if (
      !noErrors(
        {
          personId: !v.personId && t('pay.w.need_person'),
          amount: amount === null && t('pay.w.need_sum'),
          reason: !reason && t('pay.w.need_reason'),
        },
        form.setErrors,
      )
    )
      return;
    const res = await form.save(
      'post',
      '/premiums',
      {
        kind,
        personId: v.personId,
        month: v.month,
        way: v.way,
        amount,
        reason,
        everyMonth: !correction && v.way === '+' && v.everyMonth,
        requestKey,
      },
      correction
        ? { text: t('pay.w.corr_saved'), icon: 'edit' }
        : { text: t('pay.w.prem_saved'), icon: 'star' },
    );
    if (res.ok) onClose();
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      title={title}
      sub={correction ? t('pay.w.corr_title_sub') : t('pay.w.prem_sub')}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <FormGrid>
        <SelectField
          id={id}
          name="personId"
          required
          label={t('pay.w.to_whom')}
          value={v.personId}
          options={personOptions(t, options)}
          error={form.errors.personId}
          onChange={(x) => put({ personId: x })}
        />
        <SelectField
          id={id}
          name="way"
          label={t('pay.w.do_what')}
          value={v.way}
          hint={correction ? undefined : t('pay.w.no_fines')}
          options={
            correction
              ? [
                  ['+', t('pay.w.way_plus')],
                  ['-', t('pay.w.way_minus')],
                  ['=', t('pay.w.way_exact')],
                ]
              : [
                  ['+', t('pay.w.prem_plus')],
                  ['-', t('pay.w.prem_minus')],
                ]
          }
          onChange={(x) => put({ way: x as '+' | '-' | '=' })}
        />
        <TextField
          id={id}
          name="amount"
          required
          numeric
          label={correction ? t('pay.w.sum_before_tax') : t('pay.w.sum_som')}
          value={v.amount}
          error={form.errors.amount}
          onChange={(amount) => put({ amount })}
        />
        <SelectField
          id={id}
          name="month"
          required
          label={t('pay.c.month')}
          value={v.month}
          options={monthOptions(months)}
          error={form.errors.month}
          onChange={(x) => put({ month: x })}
        />
        <TextField
          id={id}
          name="reason"
          full
          required
          label={t('pay.w.reason')}
          placeholder={correction ? t('pay.w.corr_ph') : t('pay.w.prem_ph')}
          value={v.reason}
          error={form.errors.reason}
          onChange={(reason) => put({ reason })}
        />
      </FormGrid>
      {correction ? (
        <>
          <CorrectionResult personId={v.personId} month={v.month} way={v.way} amount={v.amount} />
          <div className="text-[12px] text-muted">{t('pay.w.corr_hint')}</div>
        </>
      ) : v.way === '+' ? (
        <CheckRow
          kind="check"
          data-pay-every=""
          checked={v.everyMonth}
          onChange={(everyMonth) => put({ everyMonth })}
          label={t('pay.w.every_month')}
        />
      ) : null}
    </PayForm>
  );
}

function CorrectionResult({
  personId,
  month,
  way,
  amount,
}: {
  personId: string;
  month: YearMonth;
  way: '+' | '-' | '=';
  amount: string;
}) {
  const t = useT();
  const { data } = useQuery({ ...payGrossQuery(personId, month), enabled: !!personId });
  if (!personId) return <div className="text-[12.5px] text-muted">{t('pay.w.corr_pick')}</div>;
  const now = data?.gross ?? 0;
  const n = parseAmount(amount) ?? 0;
  const then = !amount.trim() ? now : way === '=' ? n : way === '-' ? now - n : now + n;
  return (
    <Box>
      <Total label={t('pay.w.gross_now')} value={som(now)} />
      <Total strong label={t('pay.w.gross_then')} value={som(then)} />
    </Box>
  );
}

/** «Причина» и красная кнопка: отмена выплаты, удаление премии или отсутствия (прототип `maDelAsk`). */
export function ReasonWindow({
  open,
  onClose,
  title,
  sub,
  ok: label,
  path,
  done,
  close,
}: WindowProps & {
  title: string;
  sub: string;
  ok: string;
  path: string;
  done: string;
  close?: PayWin['w'];
}) {
  const t = useT();
  const id = useId();
  const win = usePayWin();
  const form = usePaySave(['reason']);
  const { v, put, dirty } = useValues({ reason: '' }, form.setErrors);
  const ok = async () => {
    const reason = v.reason.trim();
    if (!noErrors({ reason: !reason && t('pay.w.need_reason') }, form.setErrors)) return;
    const res = await form.save('post', path, { reason }, { text: done, icon: 'trash' });
    if (!res.ok) return;
    onClose();
    if (close) win.close(close);
  };
  return (
    <PayForm
      open={open}
      onClose={onClose}
      size="narrow"
      danger
      title={title}
      sub={sub}
      ok={label}
      busy={form.busy}
      dirty={dirty}
      onOk={ok}
    >
      <TextField
        id={id}
        name="reason"
        full
        required
        label={t('pay.w.reason')}
        value={v.reason}
        error={form.errors.reason}
        onChange={(reason) => put({ reason })}
      />
    </PayForm>
  );
}
