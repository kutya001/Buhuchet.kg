import {
  lockContractor,
  phoneCodes,
  type AiContractorRow,
  type AiProposalLineInput,
  type AiProposalLineRow,
} from '@buhuchet/db';
import {
  CONTRACTOR_MESSAGES,
  CONTRACTOR_TEXT_MAX,
  contractorFieldProblems,
  formatDateRu,
  formatPhone,
  importPhone,
  phoneProblem,
  RecordChangedError,
  type PhoneCode,
} from '@buhuchet/domain';
import { IsoDate, type UpdateContractorRequest } from '@buhuchet/shared';
import { z } from 'zod';
import { scopeSqlOf } from '../../contractors/common';
import { contractorWriter, updateContractorIn } from '../../contractors/save';
import { inCallerContext, propose, type AiKindContext, type AiProposalKind } from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { aiText, contractorsOf, innArg } from '../tools/propose-common';
import { capLines, CP_LINES_MAX, OK, openCp, rowsOf, rowStop, same, titleOf } from './common';

/*
 * «Изменить название, контакты, договор, примечание» (П14; прототип v221 `AI_ROW.cp_edit`): строка — одно поле.
 * Сверяется поле с «Было», а не версия карточки: одной просьбой меняют несколько полей. Телефон и почта в
 * предложении лежат словами «скрыто» и «изменено» — их видит только человек в окне (`windowCells`).
 */

const FIELDS = ['name', 'phone', 'email', 'head', 'contact', 'contract', 'note'] as const;
type Field = (typeof FIELDS)[number];
interface Contract {
  no: string;
  date: string | null;
}
type Value = string | Contract;

const SECRET: ReadonlySet<string> = new Set<Field>(['phone', 'email']);

function valueOf(row: AiContractorRow, field: Field): Value {
  if (field === 'email') return row.registration.email ?? '';
  if (field === 'contract') return { no: row.contractNo, date: row.contractDate };
  return row[field];
}

function textOf(field: Field, v: Value, codes: readonly PhoneCode[], t: Tr): string {
  if (typeof v !== 'string') {
    if (!v.no && !v.date) return t('ai.cps.v.none');
    if (!v.date) return t('ai.cps.v.contract_no', { no: v.no });
    const дата = formatDateRu(v.date);
    return v.no
      ? t('ai.cps.v.contract', { no: v.no, дата })
      : t('cp.contract.no_number', { date: дата });
  }
  if (field === 'phone') return v ? formatPhone(v, codes) : t('ai.cps.v.none_m');
  return v || t('ai.cps.v.none');
}

/** Поле — данными «Изменить» карточки. */
function patchOf(
  row: AiContractorRow,
  field: Field,
  v: Value,
): Omit<UpdateContractorRequest, 'version'> {
  if (typeof v !== 'string') return { contractNo: v.no, contractDate: v.date };
  if (field === 'email') {
    const { email: _was, ...rest } = row.registration;
    return { registration: v ? { ...rest, email: v } : rest };
  }
  return { [field]: v };
}

const fieldOf = (l: { after: Record<string, unknown> }) => l.after.field as Field;

/** «Было» и «Станет» для человека: у телефона и почты — сами значения. */
const wordsOf = (l: Pick<AiProposalLineRow, 'before' | 'after' | 'cells'>) => [
  (l.before?.text as string | undefined) ?? l.cells[2]!,
  (l.after.text as string | undefined) ?? l.cells[3]!,
];

/** Что не так со значением: те же правила, что у формы карточки. */
function valueProblem(
  row: AiContractorRow,
  field: Field,
  v: Value,
  codes: readonly PhoneCode[],
  t: Tr,
): string | null {
  // Карточку без ГКЭД экран не сохраняет, пока его не укажут, — и ИИ тоже.
  if (!row.gked) return t('err.gked_required.edit');
  if (field === 'phone') return phoneProblem(v as string, codes);
  if (field !== 'email') return null;
  const [bad] = contractorFieldProblems({
    ...row,
    gkedExtra: [],
    benefits: [],
    registration: { email: v as string },
  });
  return bad ? CONTRACTOR_MESSAGES[bad.problem] : null;
}

/** Записать поле: карточка блокируется, поле сверяется ещё раз — и сохраняет код «Изменить». */
async function write(ctx: AiKindContext, id: string, field: Field, was: Value, to: Value) {
  const { deps, tx, caller } = ctx;
  const { subject } = caller.access!;
  const row = await lockContractor(tx, id, scopeSqlOf(subject));
  if (row && !same(valueOf(row, field), was)) {
    throw new RecordChangedError('contractor', id, row.version);
  }
  const who = await contractorWriter(deps, {
    orgId: caller.orgId!,
    userId: caller.userId,
    subject,
  });
  await updateContractorIn(tx, who, id, {
    ...(row ? patchOf(row, field, to) : {}),
    version: row?.version ?? 0,
  });
}

export const cpEditKind: AiProposalKind = {
  code: 'cp_edit',
  who: 'staff',
  act: 'cp_edit',
  section: 'cps',
  bell: 'other',
  head: ['ai.col.cp', 'ai.cps.col.field', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check(ctx, lines) {
    const { t, tx } = ctx;
    const rows = await rowsOf(ctx, lines);
    const codes = await phoneCodes(tx);
    return lines.map((l) => {
      const row = rows.get(l.entityId ?? '');
      const stop = rowStop(row, t);
      if (stop) return { why: stop };
      const field = fieldOf(l);
      if (!same(valueOf(row!, field), l.before?.value)) {
        return { why: t('ai.cps.why.field'), changed: true };
      }
      const why = valueProblem(row!, field, l.after.value as Value, codes, t);
      return why ? { why } : OK;
    });
  },
  async apply(ctx, line) {
    const field = fieldOf(line);
    const from = line.before!.value as Value;
    const to = line.after.value as Value;
    await write(ctx, line.entityId!, field, from, to);
    return { resultId: line.entityId, undo: { from: { value: from }, to: { value: to } } };
  },
  undo: {
    cells: (l) => wordsOf(l).reverse() as [string, string],
    async now(ctx, lines) {
      const rows = await rowsOf(ctx, lines);
      return lines.map((l) => {
        const row = rows.get(l.entityId ?? '');
        return row ? { value: valueOf(row, fieldOf(l)) } : null;
      });
    },
    async revert(ctx, line) {
      const { from, to } = line.undo;
      await write(ctx, line.entityId!, fieldOf(line), to.value as Value, from.value as Value);
    },
  },
  windowCells: (l) => [l.cells[0]!, l.cells[1]!, ...wordsOf(l)],
  chatCells: (l, t) => [
    l.cells[0]!,
    l.cells[1]!,
    SECRET.has(fieldOf(l)) ? t('ai.chat.hidden') : wordsOf(l)[0]!,
    wordsOf(l)[1]!,
  ],
  open: openCp,
};

const text = (max: number, what: string) => aiText(max).optional().describe(what);

export const proposeCpEditTool = defineAiTool({
  name: 'propose_contractor_edit',
  who: 'staff',
  section: 'cps',
  act: 'cp_edit',
  title: 'ai.tool.propose_contractor_edit',
  description:
    'Предложить правку данных контрагента: название, телефон, почта, руководитель, контактное лицо, договор, примечание. Контрагент — по ИНН, сам ИНН не меняется. Укажи только те поля, которые нужно изменить; пустая строка очищает поле (кроме названия и телефона). Прежние телефон и почту ответ не показывает. Тариф, архив и удаление этим инструментом не меняются.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          name: aiText(CONTRACTOR_TEXT_MAX.name).min(1).optional().describe('Новое название'),
          phone: aiText(40)
            .min(1)
            .optional()
            .describe('Новый телефон с кодом страны: +996555123456'),
          email: text(200, 'Новая почта'),
          head: text(CONTRACTOR_TEXT_MAX.person, 'Руководитель'),
          contact: text(CONTRACTOR_TEXT_MAX.person, 'Контактное лицо'),
          contractNo: text(CONTRACTOR_TEXT_MAX.contractNo, 'Номер договора'),
          contractDate: IsoDate.optional().describe('Дата договора, ГГГГ-ММ-ДД'),
          note: text(CONTRACTOR_TEXT_MAX.note, 'Примечание'),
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
    const { deps, caller, t } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const scope = scopeSqlOf(caller.access!.subject);
      const cpOf = await contractorsOf(
        tx,
        rows.map((r) => r.inn),
        scope,
        t,
      );
      const codes = await phoneCodes(tx);
      const found = rows.map((r) => cpOf(r.inn));
      const records = await rowsOf(
        { tx, caller },
        found.map((c) => ({ entityId: typeof c === 'string' ? null : c.id })),
      );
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
        const row = records.get(cp.id)!;
        const phone = r.phone === undefined ? undefined : importPhone(r.phone, codes);
        const wanted: Partial<Record<Field, Value>> = {
          name: r.name,
          // Номер, который не разобрать, уходит в проверку как есть — причина будет словами.
          phone: phone && ('phone' in phone ? phone.phone : r.phone),
          email: r.email,
          head: r.head,
          contact: r.contact,
          contract:
            r.contractNo === undefined && r.contractDate === undefined
              ? undefined
              : {
                  no: r.contractNo ?? row.contractNo,
                  date: r.contractDate ?? (r.contractNo === '' ? null : row.contractDate),
                },
          note: r.note,
        };
        for (const field of FIELDS) {
          const to = wanted[field];
          if (to === undefined) continue;
          const was = valueOf(row, field);
          const что = t(`ai.cps.f.${field}`);
          if (same(was, to)) {
            skipped.push(t('ai.cps.skip.same', { кто: cp.name, что }));
            continue;
          }
          const почему = valueProblem(row, field, to, codes, t);
          if (почему) {
            skipped.push(t('ai.cps.skip.why', { кто: cp.name, что, почему }));
            continue;
          }
          const hide = SECRET.has(field);
          lines.push({
            entity: 'contractor',
            entityId: cp.id,
            cells: [
              cp.name,
              что,
              hide ? t('ai.cps.v.hidden') : textOf(field, was, codes, t),
              hide ? t('ai.cps.v.changed') : textOf(field, to, codes, t),
            ],
            before: {
              value: was,
              ...(hide ? { text: textOf(field, was, codes, t) } : {}),
            },
            after: { field, value: to, ...(hide ? { text: textOf(field, to, codes, t) } : {}) },
          });
        }
      }
      capLines(lines, skipped, t);
      return { lines, skipped };
    });
    return propose(ctx, cpEditKind, {
      title: draft.lines.length ? titleOf(draft.lines, 'ai.cps.title.cp_edit', t) : '',
      ...draft,
    });
  },
});
