import {
  aiContractorRows,
  assignContractors,
  employeeActive,
  employeeShortName,
  lockContractor,
  responsibleOptions,
  type AiContractorRow,
  type AiProposalLineInput,
  type Tx,
} from '@buhuchet/db';
import { RecordChangedError } from '@buhuchet/domain';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { checkResponsible, scopeSqlOf } from '../../contractors/common';
import {
  inCallerContext,
  propose,
  type AiKindContext,
  type AiProposalKind,
  type AiUndoLine,
} from '../proposals';
import { defineAiTool, type Tr } from '../tool';
import { aiText, contractorsOf, innArg, sameName } from '../tools/propose-common';
import { CP_LINES_MAX, OK, openCp, rowsOf, rowStop, titleOf } from './common';

/*
 * «Сменить ответственного за контрагента» (П14; прототип v221 `AI_ROW.cp_resp`): переводит `assignContractors` —
 * код «Сменить ответственного» экрана: с контрагентом уходят незавершённые отчёты, открытые задачи и деньги.
 */

const nameOf = async (tx: Tx, id: string | null, t: Tr) =>
  id ? employeeShortName(tx, id) : t('ai.cps.v.nobody');

/** Сменить: контрагент блокируется, ответственный сверяется с «Было» ещё раз. */
async function assign(
  tx: Tx,
  id: string,
  from: string | null,
  to: string,
  scope: SQL | undefined,
): Promise<void> {
  const row = await lockContractor(tx, id, scope);
  if (row && row.responsibleEmployeeId !== from) {
    throw new RecordChangedError('contractor', id, row.version);
  }
  await checkResponsible(tx, to);
  const { archived } = await assignContractors(tx, [id], to, scope);
  if (archived.length) {
    apiFail(409, 'contractor_archived', 'Контрагент в архиве — сначала верните его из архива');
  }
}

/**
 * Отмена без области — только для контрагента, который был за самим сотрудником: он отдал своего, уже не видит его,
 * а вернуть может. Остальных возвращают в пределах области, как на экране.
 */
const wasOwn = (l: AiUndoLine, caller: AiKindContext['caller']) =>
  l.undo.from.id === caller.access!.subject.employeeId;
const backScope = (own: boolean, caller: AiKindContext['caller']) =>
  own ? undefined : scopeSqlOf(caller.access!.subject);

export const cpRespKind: AiProposalKind = {
  code: 'cp_resp',
  who: 'staff',
  act: 'cp_resp',
  section: 'cps',
  bell: 'other',
  head: ['ai.col.cp', 'ai.cps.col.what', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check(ctx, lines) {
    const { t, tx } = ctx;
    const rows = await rowsOf(ctx, lines);
    const out = [];
    for (const l of lines) {
      const row = rows.get(l.entityId ?? '');
      const stop = rowStop(row, t);
      if (stop) out.push({ why: stop });
      else if (row!.responsibleEmployeeId !== (l.before?.id ?? null)) {
        const сейчас = await nameOf(tx, row!.responsibleEmployeeId, t);
        out.push({ why: t('ai.prop.changed_now', { сейчас }), changed: true });
      } else if (!(await employeeActive(tx, l.after.id as string))) {
        out.push({ why: t('ai.cps.why.employee') });
      } else out.push(OK);
    }
    return out;
  },
  async apply({ tx, caller }, line) {
    const from = (line.before?.id ?? null) as string | null;
    const to = line.after.id as string;
    await assign(tx, line.entityId!, from, to, scopeSqlOf(caller.access!.subject));
    return { resultId: line.entityId, undo: { from: { id: from }, to: { id: to } } };
  },
  undo: {
    async now({ tx, caller }: AiKindContext, lines) {
      const rows = new Map<string, AiContractorRow>();
      for (const own of [true, false]) {
        const ids = lines.filter((l) => wasOwn(l, caller) === own).map((l) => l.entityId!);
        for (const [id, row] of await aiContractorRows(tx, ids, backScope(own, caller))) {
          rows.set(id, row);
        }
      }
      return lines.map((l) => {
        const row = rows.get(l.entityId!);
        return row ? { id: row.responsibleEmployeeId } : null;
      });
    },
    async revert({ tx, t, caller }, line) {
      const back = line.undo.from.id as string | null;
      if (!back) return apiFail(409, 'ai_undo_nobody', t('ai.cps.why.no_back'));
      await assign(
        tx,
        line.entityId!,
        line.undo.to.id as string,
        back,
        backScope(wasOwn(line, caller), caller),
      );
    },
  },
  open: openCp,
};

export const proposeCpRespTool = defineAiTool({
  name: 'propose_contractor_responsible',
  who: 'staff',
  section: 'cps',
  act: 'cp_resp',
  title: 'ai.tool.propose_contractor_responsible',
  description:
    'Предложить другого ответственного за контрагента. Контрагент — по ИНН, сотрудник — как на платформе: «Асанова Г. Б.». К новому ответственному перейдут незавершённые отчёты, открытые задачи и остаток денег на налоги.',
  input: z.strictObject({
    rows: z
      .array(
        z.strictObject({
          inn: innArg,
          employee: aiText(200).min(2).describe('Новый ответственный: краткое ФИО'),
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
      const cpOf = await contractorsOf(
        tx,
        rows.map((r) => r.inn),
        scopeSqlOf(caller.access!.subject),
        t,
      );
      const staff = await responsibleOptions(tx);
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
        const что = r.employee;
        const people = staff.filter((e) => sameName(e.shortName, r.employee));
        const key = seen.has(cp.id)
          ? 'ai.cps.skip.twice'
          : people.length > 1
            ? 'ai.cps.skip.employee_many'
            : !people.length
              ? 'ai.cps.skip.employee'
              : null;
        seen.add(cp.id);
        if (key) {
          skipped.push(t(key, { кто: cp.name, что }));
          continue;
        }
        const to = people[0]!;
        const was = records.get(cp.id)!.responsibleEmployeeId;
        if (was === to.id) {
          skipped.push(t('ai.cps.skip.same', { кто: cp.name, что: t('ai.cps.v.responsible') }));
          continue;
        }
        lines.push({
          entity: 'contractor',
          entityId: cp.id,
          cells: [cp.name, t('ai.cps.v.responsible'), await nameOf(tx, was, t), to.shortName],
          before: { id: was },
          after: { id: to.id },
        });
      }
      return { lines, skipped };
    });
    return propose(ctx, cpRespKind, {
      title: draft.lines.length ? titleOf(draft.lines, 'ai.cps.title.cp_resp', t) : '',
      note: t('ai.cps.hint.resp'),
      ...draft,
    });
  },
});
