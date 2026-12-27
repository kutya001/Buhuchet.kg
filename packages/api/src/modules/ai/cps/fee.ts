import {
  addTariff,
  editTariff,
  feeImpactOf,
  FeeRefusedError,
  feeSubjectsOf,
  tariffEntriesOf,
  withdrawTariff,
  type AiContractorRow,
  type AiProposalLineInput,
  type FeeSubject,
} from '@buhuchet/db';
import {
  addMonths,
  feeFirstMonth,
  formatSomWithUnit,
  monthLabelGen,
  MONEY_AMOUNT_MAX,
  monthOf,
  OP_REASON_MAX,
  RecordChangedError,
  tariffAt,
  tariffProblem,
  type Tariff,
  type TariffPeriod,
  type YearMonth,
} from '@buhuchet/domain';
import { z } from 'zod';
import { scopeSqlOf } from '../../contractors/common';
import { feeFail } from '../../fees/common';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { monthArg } from '../tools/find-contractor';
import { aiText, contractorsOf, innArg } from '../tools/propose-common';
import { CP_LINES_MAX, OK, openCp, rowsOf, rowStop, same, titleOf } from './common';

/*
 * «Изменить стоимость обслуживания» (версия 222, П3; прототип v222 `AI_ROW.cp_fee`): только владелец
 * организации — сервер проверяет это при запросе, «Принять» и отмене (`AI_ACTION_RULES.cp_fee.owner`). Всегда
 * ждёт «Принять», пишет `addTariff` — код окна «Новая ставка». Деньги этим не проводятся.
 */

interface Rate {
  amount: number;
  period: TariffPeriod;
}
interface Change extends Rate {
  from: YearMonth;
  why: string;
}
const changeOf = (l: { after: Record<string, unknown> }) => l.after as unknown as Change;

/** Ставка месяца и версия записи, которая действует именно с него. */
interface Now {
  rate: Rate | null;
  version: number | null;
}

const rateOf = (x: Tariff | null): Rate | null => x && { amount: x.amount, period: x.period };

const rateText = (x: Rate | null, t: Tr) =>
  x
    ? t('ai.cps.v.fee', {
        сумма: formatSomWithUnit(x.amount),
        период: t(x.period === 'Y' ? 'fee.tariffs.per_year' : 'fee.tariffs.per_month'),
      })
    : t('ai.cps.v.fee_none');

type Entries = Awaited<ReturnType<typeof tariffEntriesOf>>;
const entryAt = (entries: Entries, contractorId: string, from: YearMonth) =>
  entries.find((e) => e.contractorId === contractorId && e.from === from) ?? null;
const nowOf = (subject: FeeSubject, entries: Entries, from: YearMonth): Now => ({
  rate: rateOf(tariffAt(subject.tariffs, from)),
  version: entryAt(entries, subject.id, from)?.version ?? null,
});

const feeStop = (row: AiContractorRow | undefined, t: Tr) =>
  rowStop(row, t) ?? (row!.kind === 'oneoff' ? t('ai.cps.why.fee_oneoff') : null);

/** Почему такую ставку не внести — словами прототипа. */
function problem(subject: FeeSubject, ch: Change, now: Now, today: string, t: Tr): string | null {
  const input = { amount: ch.amount, from: ch.from, reason: ch.why, fromStart: false };
  const code = tariffProblem(subject, input, today);
  if (code === 'month_early') {
    return t('ai.cps.why.fee_early', {
      месяц: monthLabelGen(feeFirstMonth(subject, subject.fromStart)),
    });
  }
  if (same(now.rate, { amount: ch.amount, period: ch.period })) return t('ai.cps.why.fee_same');
  if (code === 'reason_required') return t('ai.cps.why.fee_reason');
  return code && t(`err.tariff_${code}`);
}

/** Отказ слоя денег — тем же ответом, что у экрана: строка получит его причину. */
async function inFeeErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof FeeRefusedError) feeFail(err.status, err.code, err.params);
    throw err;
  }
}

const scopeCtx = ({ caller, today }: AiKindContext) => ({
  today,
  scope: scopeSqlOf(caller.access!.subject),
});

export const cpFeeKind: AiProposalKind = {
  code: 'cp_fee',
  site: 'ai.chat.site.fee',
  who: 'staff',
  act: 'cp_fee',
  section: 'fee',
  bell: 'other',
  head: ['ai.col.cp', 'ai.cps.col.from', 'ai.prop.col.was', 'ai.prop.col.to', 'ai.cps.col.reason'],
  diff: true,
  async check(ctx, lines) {
    const { t, tx, today } = ctx;
    const rows = await rowsOf(ctx, lines);
    const ids = [...rows.keys()];
    const subjects = await feeSubjectsOf(tx, ids);
    const entries = await tariffEntriesOf(tx, ids);
    return lines.map((l) => {
      const row = rows.get(l.entityId ?? '');
      const stop = feeStop(row, t);
      if (stop) return { why: stop };
      const subject = subjects.get(row!.id)!;
      const ch = changeOf(l);
      const now = nowOf(subject, entries, ch.from);
      if (!same(now, l.before)) {
        return { why: t('ai.prop.changed_now', { сейчас: rateText(now.rate, t) }), changed: true };
      }
      const why = problem(subject, ch, now, today, t);
      return why ? { why } : OK;
    });
  },
  async apply(ctx, line) {
    const id = line.entityId!;
    const { amount, period, from, why } = changeOf(line);
    const before = entryAt(await tariffEntriesOf(ctx.tx, [id]), id, from);
    const saved = await inFeeErrors(() =>
      addTariff(
        ctx.tx,
        id,
        {
          amount,
          period,
          from,
          reason: why,
          note: '',
          fromStart: false,
          version: (line.before as unknown as Now).version,
        },
        scopeCtx(ctx),
      ),
    );
    const entry = entryAt(await tariffEntriesOf(ctx.tx, [id]), id, from)!;
    return {
      resultId: id,
      undo: {
        from: { rate: rateOf(before) },
        to: { id: saved.id, rate: { amount, period }, version: entry.version },
      },
    };
  },
  undo: {
    async now(ctx, lines) {
      if (!ctx.caller.features.fee) return lines.map(() => null);
      const rows = await rowsOf(ctx, lines);
      const entries = await tariffEntriesOf(ctx.tx, [...rows.keys()]);
      return lines.map((l) => {
        const row = rows.get(l.entityId ?? '');
        if (!row || row.serviceStatus === 'archived' || row.kind === 'oneoff') return null;
        const entry = entryAt(entries, row.id, changeOf(l).from);
        return {
          id: entry?.id ?? null,
          rate: rateOf(entry),
          version: entry?.version ?? null,
        };
      });
    },
    async revert(ctx, line) {
      const id = line.entityId!;
      const was = line.undo.from.rate as Rate | null;
      const { id: tariffId, version } = line.undo.to as { id: string; version: number };
      const reason = ctx.t('ai.cps.fee.undo_reason');
      await inFeeErrors(async () => {
        if (!was) {
          await withdrawTariff(ctx.tx, id, tariffId, { reason, version }, scopeCtx(ctx));
          return;
        }
        const { changed } = await editTariff(
          ctx.tx,
          id,
          tariffId,
          { ...was, from: changeOf(line).from, reason, version },
          scopeCtx(ctx),
        );
        if (!changed) throw new RecordChangedError('contractor_tariff', tariffId, version);
      });
    },
  },
  /** Что будет с долгом — до «Принять», как в окне «Новая ставка». */
  async hints(ctx, lines) {
    const { t } = ctx;
    const out: string[] = [];
    for (const l of lines) {
      const { amount, period, from } = changeOf(l);
      const impact =
        l.entityId &&
        (await feeImpactOf(
          ctx.tx,
          l.entityId,
          [{ type: 'tariff', amount, period, from }],
          scopeCtx(ctx),
        ));
      if (!impact) continue;
      const кто = l.cells[0]!;
      const next = impact.span?.next;
      out.push(
        [
          impact.debtBefore === impact.debtAfter
            ? t('ai.cps.hint.fee_same', { кто })
            : t('ai.cps.hint.fee_debt', {
                кто,
                было: formatSomWithUnit(impact.debtBefore),
                стало: formatSomWithUnit(impact.debtAfter),
              }),
          next &&
            t('ai.cps.hint.fee_next', {
              месяц: monthLabelGen(next.from),
              ставка: rateText(next, t),
            }),
        ]
          .filter(Boolean)
          .join(' '),
      );
    }
    return out;
  },
  open: openCp,
};

export const proposeCpFeeTool = defineAiTool({
  name: 'propose_service_fee',
  who: 'staff',
  section: 'fee',
  act: 'cp_fee',
  title: 'ai.tool.propose_service_fee',
  description:
    'Предложить новую стоимость обслуживания контрагента с месяца. Доступно только владельцу организации. Контрагент — по ИНН, сумма — в сомах. Месяц не назван — со следующего. Для прошлого, текущего месяца или уже внесённой ставки нужна причина: спроси её у владельца. Всегда ждёт «Принять». Оплату этот инструмент не принимает и не проводит.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          amount: z
            .number()
            .min(0)
            .max(MONEY_AMOUNT_MAX / 100)
            .describe('Новая стоимость в сомах, до двух знаков после точки: 15000'),
          period: z
            .enum(['month', 'year'])
            .optional()
            .describe('За месяц или за год; не указано — как у действующей ставки'),
          month: monthArg
            .optional()
            .describe('С какого месяца действует, ГГГГ-ММ; не указан — со следующего'),
          reason: aiText(OP_REASON_MAX).optional().describe('Причина изменения'),
        }),
      )
      .min(1)
      .max(CP_LINES_MAX),
  }),
  describe: (a, t) =>
    a.rows.length === 1
      ? t('ai.args.inn', { инн: a.rows[0]!.inn })
      : t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t, today } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const cpOf = await contractorsOf(
        tx,
        rows.map((r) => r.inn),
        scopeSqlOf(caller.access!.subject),
        t,
      );
      const found = rows.map((r) => cpOf(r.inn));
      const records = await rowsOf(
        { tx, caller },
        found.map((c) => ({ entityId: typeof c === 'string' ? null : c.id })),
      );
      const ids = [...records.keys()];
      const subjects = await feeSubjectsOf(tx, ids);
      const entries = await tariffEntriesOf(tx, ids);
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      const seen = new Set<string>();
      for (const [i, r] of rows.entries()) {
        const cp = found[i]!;
        if (typeof cp === 'string') {
          skipped.push(cp);
          continue;
        }
        if (seen.has(cp.id)) {
          skipped.push(t('ai.cps.skip.twice', { кто: cp.name }));
          continue;
        }
        seen.add(cp.id);
        const skip = (почему: string) =>
          skipped.push(t('ai.cps.skip.cp', { кто: cp.name, почему }));
        const stop = feeStop(records.get(cp.id), t);
        if (stop) {
          skip(stop);
          continue;
        }
        const subject = subjects.get(cp.id)!;
        const from = r.month ?? addMonths(monthOf(today), 1);
        const now = nowOf(subject, entries, from);
        const ch: Change = {
          amount: Math.round(r.amount * 100),
          period: r.period ? (r.period === 'year' ? 'Y' : 'M') : (now.rate?.period ?? 'M'),
          from,
          why: r.reason ?? '',
        };
        const why = problem(subject, ch, now, today, t);
        if (why) {
          skip(why);
          continue;
        }
        lines.push({
          entity: 'contractor',
          entityId: cp.id,
          cells: [
            cp.name,
            monthLabelGen(from),
            rateText(now.rate, t),
            rateText(ch, t),
            ch.why || '—',
          ],
          before: { ...now },
          after: { ...ch },
        });
      }
      return { lines, skipped };
    });
    return propose(ctx, cpFeeKind, {
      title: draft.lines.length ? titleOf(draft.lines, 'ai.cps.title.cp_fee', t) : '',
      ...draft,
    });
  },
});
