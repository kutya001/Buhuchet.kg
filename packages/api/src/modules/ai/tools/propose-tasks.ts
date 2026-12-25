import {
  listTaskCategories,
  taskContractorOf,
  taskFormOptions,
  taskOrgSettings,
  type AiProposalLineInput,
} from '@buhuchet/db';
import { formatDateRu, TASK_DESCRIPTION_MAX, TASK_TITLE_MAX } from '@buhuchet/domain';
import { CreateTaskRequest } from '@buhuchet/shared';
import { z } from 'zod';
import { cpScopeOf } from '../../tasks/common';
import { placeTask } from '../../tasks/save';
import { inCallerContext, propose, type AiProposalKind } from '../proposals';
import { defineAiTool } from '../tool';
import { aiText, contractorsOf, innArg, sameName } from './propose-common';

/*
 * «Поставить задачу» (П6; прототип `aiTools.task`, `AI_ROW.task`). Ставит `placeTask` — тот же код, что форма
 * «Новая задача»: исполнитель получает обычное сообщение.
 */

/** Категория, когда ИИ её не назвал: «Другое» справочника. */
const OTHER_CATEGORY = 'Другое';

export const tasksKind: AiProposalKind = {
  code: 'tasks',
  who: 'staff',
  section: 'tasks',
  bell: 'tasks',
  head: ['ai.prop.col.task', 'ai.col.cp', 'ai.prop.col.executor', 'ai.col.due'],
  async check({ tx, caller, t }, lines) {
    const scope = cpScopeOf(caller.access!.subject);
    const cps = new Map<string, boolean>();
    for (const l of lines) {
      const id = l.after.contractorId as string | null;
      if (id && !cps.has(id)) {
        const cp = await taskContractorOf(tx, id, scope);
        cps.set(id, !!cp && !cp.archived);
      }
    }
    return lines.map((l) => {
      const id = l.after.contractorId as string | null;
      return { why: id && !cps.get(id) ? t('ai.prop.cp_gone') : null };
    });
  },
  async apply({ deps, tx, caller, t }, line) {
    const { task, queued } = await placeTask(deps, tx, {
      orgId: caller.orgId!,
      subject: caller.access!.subject,
      body: CreateTaskRequest.parse(line.after),
      t,
    });
    return { resultId: task.id, queued };
  },
  open: (l) => (l.resultId ? { k: 'task', id: l.resultId } : null),
};

export const proposeTasksTool = defineAiTool({
  name: 'propose_tasks',
  who: 'staff',
  section: 'tasks',
  write: true,
  title: 'ai.tool.propose_tasks',
  description:
    'Предложить новые задачи: себе или другому сотруднику, общие или по контрагенту. Сотрудник примет их сам. Если исполнитель не назван, задача ставится самому сотруднику.',
  input: z.strictObject({
    tasks: z
      .array(
        z.strictObject({
          title: aiText(TASK_TITLE_MAX).min(1).describe('Что сделать'),
          description: aiText(TASK_DESCRIPTION_MAX).optional(),
          due: z.iso.date().describe('Срок, ГГГГ-ММ-ДД'),
          inn: innArg.optional(),
          executor: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .optional()
            .describe('Исполнитель: краткое ФИО, как на платформе'),
          category: z.string().trim().min(1).max(200).optional().describe('Категория задачи'),
        }),
      )
      .min(1)
      .max(50),
  }),
  describe: (a, t) =>
    a.tasks.length === 1 ? a.tasks[0]!.title : t('ai.args.rows', { n: a.tasks.length }),
  async run({ tasks }, ctx) {
    const { deps, caller, t } = ctx;
    const { subject, shortName } = caller.access!;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const scope = cpScopeOf(subject);
      const [cpOf, categories, options, settings] = [
        await contractorsOf(
          tx,
          tasks.flatMap((x) => (x.inn ? [x.inn] : [])),
          scope,
          t,
        ),
        await listTaskCategories(tx),
        await taskFormOptions(tx, scope),
        await taskOrgSettings(tx),
      ];
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      for (const x of tasks) {
        const cp = x.inn ? cpOf(x.inn) : null;
        if (typeof cp === 'string') {
          skipped.push(`${x.title}: ${cp}`);
          continue;
        }
        const people = x.executor
          ? options.executors.filter((e) => sameName(e.shortName, x.executor!))
          : [{ id: subject.employeeId, shortName }];
        if (people.length !== 1) {
          skipped.push(
            t(people.length ? 'ai.prop.skip.people_many' : 'ai.prop.skip.people', {
              что: x.title,
              кто: x.executor!,
            }),
          );
          continue;
        }
        const category = categories.find((c) => sameName(c.name, x.category ?? OTHER_CATEGORY));
        if (!category && x.category) {
          skipped.push(
            t('ai.prop.skip.category', {
              что: x.title,
              категория: x.category,
              список: categories.map((c) => c.name).join(', '),
            }),
          );
          continue;
        }
        const executor = people[0]!;
        lines.push({
          entity: 'task',
          entityId: null,
          cells: [
            // Описание человек принимает вместе с задачей — он его видит.
            // ОТКЛОНЕНИЕ: docs/deviations.md#И2-1
            x.description ? `${x.title}\n${x.description}` : x.title,
            cp?.name ?? t('ai.prop.task.no_cp'),
            executor.shortName,
            formatDateRu(x.due),
          ],
          after: {
            title: x.title,
            description: x.description ?? '',
            categoryCode: (category ?? categories.at(-1))!.code,
            contractorId: cp?.id ?? null,
            executorEmployeeId: executor.id,
            term: 'day',
            dueDate: x.due,
            needFile: false,
            confirm: settings.confirmDefault,
          },
        });
      }
      return { lines, skipped };
    });
    const first = draft.lines[0];
    return propose(ctx, tasksKind, {
      title:
        draft.lines.length === 1
          ? t('ai.prop.title.task', { дата: first!.cells[3]! })
          : t('ai.prop.title.tasks', { n: draft.lines.length }),
      ...draft,
    });
  },
});
