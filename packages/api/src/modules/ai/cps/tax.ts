import {
  gkedNames,
  listTaxBenefits,
  listTaxRegimes,
  lockContractor,
  readContractorFields,
  type AiProposalLineInput,
  type AiProposalLineRow,
  type ContractorFields,
  type Tx,
} from '@buhuchet/db';
import { RecordChangedError, type Translate } from '@buhuchet/domain';
import { z } from 'zod';
import { checkContractor, ownEmployeeOf, scopeSqlOf } from '../../contractors/common';
import { contractorWriter, updateContractorIn } from '../../contractors/save';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { aiText, contractorsOf, innArg, sameName } from '../tools/propose-common';
import {
  capLines,
  CP_LINES_MAX,
  OK,
  openCp,
  refusalWords,
  rowsOf,
  rowStop,
  same,
  titleOf,
} from './common';
import { cpPicker, picksOf } from './pick';

/*
 * «Изменить режим, льготы, статусы, ГКЭД» (П14; прототип v221 `AI_ROW.cp_tax`): всегда ждёт «Принять». Строка —
 * одно поле; поля, которые по отдельности карточка не примет (режим вместе с новым ГКЭД), — одной строкой.
 * Проверяет и записывает код «Изменить» карточки, сроки отчётов по статусам пересчитывает он же. Право на режим,
 * которое нужно подтвердить, подтверждают только в карточке.
 */

const FIELDS = ['regimeCode', 'regime2Code', 'benefits', 'gked', 'gkedExtra'] as const;
type Field = (typeof FIELDS)[number];
type Values = Partial<Pick<ContractorFields, Field>>;

/** Название поля в словаре: ключи словаря — без заглавных букв. */
const fieldKey = (k: Field) => `ai.cps.f.${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`;

const pickValues = (from: Values, keys: readonly Field[]): Values =>
  Object.fromEntries(keys.map((k) => [k, from[k] ?? null]));

const keysOf = (v: Record<string, unknown>) => FIELDS.filter((k) => k in v);

/** Названия справочников для ячеек: в таблице — как в карточке, а не кодами. */
async function namesOf(tx: Tx, values: readonly Values[]) {
  const regimes = await listTaxRegimes(tx, { all: true });
  const benefits = await listTaxBenefits(tx, { all: true });
  const gked = await gkedNames(tx, [...new Set(values.flatMap((v) => (v.gked ? [v.gked] : [])))]);
  return {
    regimes,
    benefits,
    text(field: Field, v: Values, t: Tr): string {
      const list = (items: readonly string[]) => items.join(', ') || t('ai.cps.v.empty');
      switch (field) {
        case 'regimeCode':
        case 'regime2Code':
          return regimes.find((r) => r.code === v[field])?.name ?? t('ai.cps.v.none');
        case 'benefits':
          return list(
            (v.benefits ?? []).map((b) => benefits.find((x) => x.code === b.code)?.name ?? b.code),
          );
        case 'gked':
          return v.gked ? `${v.gked} ${gked.get(v.gked) ?? ''}`.trim() : t('ai.cps.v.none');
        case 'gkedExtra':
          return list(v.gkedExtra ?? []);
      }
    },
  };
}

/** Примет ли карточка такие значения: код проверок «Изменить», ничего не записывая. */
async function taxProblem(
  ctx: Pick<AiKindContext, 'tx' | 'caller' | 't' | 'today'>,
  id: string,
  before: ContractorFields,
  patch: Values,
): Promise<string | null> {
  const { tx, caller, t, today } = ctx;
  const { subject } = caller.access!;
  const next = { ...before, ...patch };
  const no = await refusalWords(() =>
    checkContractor(tx, next, {
      before: { id, fields: before },
      gkedConfirm: false,
      employeeId: subject.employeeId,
      ownEmployeeId: ownEmployeeOf(subject),
      today,
      t: t as Translate,
    }),
  );
  if (!no) return null;
  if (no.code === 'gked_confirm_required') {
    const fields = { ...next, address: '', enRates: [], singleTax: [] };
    const picker = await cpPicker(tx, [fields], { today, t: t as Translate });
    return t('ai.cps.why.confirm', {
      режим: picker.gked(fields).confirm[0]?.regimeName ?? '',
    });
  }
  const notes = no.details.notes as string[] | undefined;
  return (no.code === 'gked_blocked' && notes?.[0]) || no.message;
}

/** Записать значения кодом «Изменить» карточки; `confirmed` — отмена возвращает уже подтверждённое право. */
async function write(
  ctx: AiKindContext,
  id: string,
  was: Values,
  to: Values,
  confirmed = false,
): Promise<{ confirmed: boolean }> {
  const { deps, tx, caller } = ctx;
  const { subject } = caller.access!;
  const row = await lockContractor(tx, id, scopeSqlOf(subject));
  const before = row && (await readContractorFields(tx, row));
  if (row && !same(pickValues(before!, keysOf(was)), was)) {
    throw new RecordChangedError('contractor', id, row.version);
  }
  const who = await contractorWriter(deps, {
    orgId: caller.orgId!,
    userId: caller.userId,
    subject,
  });
  await updateContractorIn(tx, who, id, {
    ...to,
    version: row?.version ?? 0,
    ...(confirmed ? { gkedConfirm: true } : {}),
  });
  return { confirmed: !!before?.gkedConfirmation };
}

const patchOf = (l: Pick<AiProposalLineRow, 'after'>) => l.after as Values;

export const cpTaxKind: AiProposalKind = {
  code: 'cp_tax',
  who: 'staff',
  act: 'cp_tax',
  section: 'cps',
  bell: 'other',
  head: ['ai.col.cp', 'ai.cps.col.field', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check(ctx, lines) {
    const { t, tx } = ctx;
    const rows = await rowsOf(ctx, lines);
    const names = await namesOf(tx, []);
    const out = [];
    for (const l of lines) {
      const row = rows.get(l.entityId ?? '');
      const stop = rowStop(row, t);
      if (stop) {
        out.push({ why: stop });
        continue;
      }
      const before = await readContractorFields(tx, row!);
      const keys = keysOf(l.after);
      const now = pickValues(before, keys);
      if (!same(now, l.before)) {
        const moved = keys.filter((k) => !same(now[k], (l.before as Values)[k]));
        const сейчас = moved.map((k) => names.text(k, now, t)).join('; ');
        out.push({ why: t('ai.prop.changed_now', { сейчас }), changed: true });
        continue;
      }
      const why = await taxProblem(ctx, row!.id, before, patchOf(l));
      out.push(why ? { why } : OK);
    }
    return out;
  },
  async apply(ctx, line) {
    const from = line.before as Values;
    const to = patchOf(line);
    const { confirmed } = await write(ctx, line.entityId!, from, to);
    return {
      resultId: line.entityId,
      undo: { from: { ...from, ...(confirmed ? { confirmed } : {}) }, to: { ...to } },
    };
  },
  /** Какие отчёты станут обязательны и какие перестанут подходить: сами назначения не меняются. */
  async hints({ tx, t, today, ...ctx }, lines) {
    const rows = await rowsOf({ tx, ...ctx }, lines);
    const regular = [...rows.values()].filter((r) => r.kind === 'regular');
    if (!regular.length) return [];
    const picks = await picksOf(tx, regular);
    const next = new Map(
      regular.map((r) => [
        r.id,
        Object.assign(
          {},
          picks.get(r.id)!.fields,
          ...lines.filter((l) => l.entityId === r.id).map(patchOf),
        ) as typeof picks extends Map<string, infer P extends { fields: unknown }>
          ? P['fields']
          : never,
      ]),
    );
    const picker = await cpPicker(tx, next.values(), { today, t: t as Translate });
    return regular.flatMap((r) => {
      const f = next.get(r.id)!;
      const assigned = picks.get(r.id)!.assigned.map((a) => a.reportTypeCode);
      const missing = picker.missing(f, assigned);
      const extra = picker.extra(f, assigned);
      const что = [
        missing.length ? t('ai.cps.hint.missing', { что: picker.shorts(missing) }) : '',
        extra.length
          ? t(missing.length ? 'ai.cps.hint.extra' : 'ai.cps.hint.extra_low', {
              что: picker.shorts(extra),
            })
          : '',
      ]
        .filter(Boolean)
        .join(' ');
      return что ? [t('ai.cps.hint.tax', { кто: r.name, что })] : [];
    });
  },
  undo: {
    async now(ctx, lines) {
      const rows = await rowsOf(ctx, lines);
      const out = [];
      for (const l of lines) {
        const row = rows.get(l.entityId ?? '');
        out.push(
          row ? pickValues(await readContractorFields(ctx.tx, row), keysOf(l.undo.to)) : null,
        );
      }
      return out as (Record<string, unknown> | null)[];
    },
    async revert(ctx, line) {
      const { confirmed, ...from } = line.undo.from as Values & { confirmed?: boolean };
      await write(ctx, line.entityId!, line.undo.to as Values, from, confirmed);
    },
  },
  open: openCp,
};

const nameArg = (what: string) => aiText(300).min(1).optional().describe(what);
const listArg = (what: string) => z.array(aiText(300).min(1)).max(30).optional().describe(what);

export const proposeCpTaxTool = defineAiTool({
  name: 'propose_contractor_tax',
  who: 'staff',
  section: 'cps',
  act: 'cp_tax',
  title: 'ai.tool.propose_contractor_tax',
  description:
    'Предложить смену режима налогообложения, дополнительного режима, льгот и особых статусов, основного и дополнительных ГКЭД. Контрагент — по ИНН, названия — как в справочниках платформы (инструмент dictionary). Всегда ждёт «Принять». Назначенные отчёты сами не меняются: какие стали обязательны, платформа покажет сотруднику. Если право на режим нужно подтвердить, сотрудник меняет режим в карточке.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          regime: nameArg('Новый режим: название или код'),
          regime2: aiText(300)
            .optional()
            .describe('Дополнительный режим: название или код; пустая строка — убрать'),
          addStatuses: listArg('Какие льготы и статусы добавить: названия или коды'),
          removeStatuses: listArg('Какие льготы и статусы снять: названия или коды'),
          gked: nameArg('Новый основной ГКЭД: код подкласса, 47.11.0'),
          addGked: listArg('Какие дополнительные ГКЭД добавить: коды'),
          removeGked: listArg('Какие дополнительные ГКЭД убрать: коды'),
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
      const names = await namesOf(
        tx,
        [...records.values(), ...rows].map((r) => ({ gked: r.gked ?? null })),
      );
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      const seen = new Set<string>();
      const check = { tx, caller, t, today };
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
        const before = await readContractorFields(tx, records.get(cp.id)!);
        const codeOf = (list: readonly { code: string; name: string }[], what: string) => {
          const hit = list.find((x) => sameName(x.code, what) || sameName(x.name, what));
          if (!hit) skipped.push(t('ai.cps.skip.unknown', { кто: cp.name, что: what }));
          return hit?.code;
        };
        const wanted: Values = {};
        if (r.regime) wanted.regimeCode = codeOf(names.regimes, r.regime);
        if (r.regime2 !== undefined)
          wanted.regime2Code = r.regime2 ? codeOf(names.regimes, r.regime2) : null;
        if (r.gked) wanted.gked = r.gked;
        if (r.addStatuses || r.removeStatuses) {
          const off = new Set((r.removeStatuses ?? []).map((x) => codeOf(names.benefits, x)));
          const add = (r.addStatuses ?? []).flatMap((x) => codeOf(names.benefits, x) ?? []);
          const kept = before.benefits.filter((b) => !off.has(b.code));
          wanted.benefits = [
            ...kept,
            ...[...new Set(add)]
              .filter((code) => !kept.some((b) => b.code === code))
              .map((code) => ({ code, validFrom: null, validTo: null })),
          ].sort((a, b) => (a.code < b.code ? -1 : 1));
        }
        if (r.addGked || r.removeGked) {
          const off = new Set(r.removeGked);
          wanted.gkedExtra = [
            ...new Set([...before.gkedExtra.filter((x) => !off.has(x)), ...(r.addGked ?? [])]),
          ];
        }
        const keys = keysOf(wanted).filter((k) => {
          if (wanted[k] === undefined) return false;
          if (!same(wanted[k], before[k])) return true;
          skipped.push(t('ai.cps.skip.same', { кто: cp.name, что: t(fieldKey(k)) }));
          return false;
        });
        if (!keys.length) continue;
        const patch = pickValues(wanted, keys);
        const почему = await taxProblem(check, cp.id, before, patch);
        if (почему) {
          skipped.push(t('ai.cps.skip.cp', { кто: cp.name, почему }));
          continue;
        }
        const alone: boolean[] = [];
        for (const k of keys)
          alone.push(
            keys.length === 1 || !(await taxProblem(check, cp.id, before, pickValues(wanted, [k]))),
          );
        // Поля, которые карточка принимает только вместе, — одной строкой: отметить половину нельзя.
        // ОТКЛОНЕНИЕ: docs/deviations.md#И2-2
        const groups = alone.every(Boolean) ? keys.map((k) => [k]) : [keys];
        for (const group of groups) {
          const was = pickValues(before, group);
          const to = pickValues(wanted, group);
          lines.push({
            entity: 'contractor',
            entityId: cp.id,
            cells: [
              cp.name,
              group.map((k) => t(fieldKey(k))).join('; '),
              group.map((k) => names.text(k, was, t)).join('; '),
              group.map((k) => names.text(k, to, t)).join('; '),
            ],
            before: { ...was },
            after: { ...to },
          });
        }
      }
      capLines(lines, skipped, t);
      return { lines, skipped };
    });
    return propose(ctx, cpTaxKind, {
      title: draft.lines.length ? titleOf(draft.lines, 'ai.cps.title.cp_tax', t) : '',
      ...draft,
    });
  },
});
