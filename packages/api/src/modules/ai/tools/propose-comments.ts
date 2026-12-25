import {
  addTaskComment,
  findTasksByTitle,
  getTask,
  lockTask,
  type AiProposalLineInput,
} from '@buhuchet/db';
import { TASK_COMMENT_MAX } from '@buhuchet/domain';
import { z } from 'zod';
import { taskAccessOf, taskNotFound } from '../../tasks/common';
import { inCallerContext, propose, type AiProposalKind } from '../proposals';
import { defineAiTool } from '../tool';
import { aiText } from './propose-common';

/* «Комментарий к задаче» (П6; прототип `aiTools.cmt`, `AI_ROW.cmt`): пишет `addTaskComment`, как карточка. */

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;

export const commentsKind: AiProposalKind = {
  code: 'comments',
  who: 'staff',
  section: 'tasks',
  bell: 'tasks',
  head: ['ai.prop.col.task', 'ai.prop.col.comment'],
  async check({ tx, caller, t }, lines) {
    const where = taskAccessOf(caller.access!.subject);
    const seen = new Map<string, boolean>();
    for (const l of lines) {
      if (!seen.has(l.entityId!)) seen.set(l.entityId!, !!(await getTask(tx, l.entityId!, where)));
    }
    return lines.map((l) => ({ why: seen.get(l.entityId!) ? null : t('ai.prop.task.gone') }));
  },
  async apply({ tx, caller }, line) {
    const id = line.entityId!;
    if (!(await getTask(tx, id, taskAccessOf(caller.access!.subject)))) taskNotFound();
    if (!(await lockTask(tx, id))) taskNotFound();
    await addTaskComment(tx, id, line.after.text as string);
    return { resultId: id };
  },
  open: (l) => ({ k: 'task', id: l.entityId! }),
};

export const proposeCommentsTool = defineAiTool({
  name: 'propose_task_comments',
  who: 'staff',
  section: 'tasks',
  write: true,
  title: 'ai.tool.propose_task_comments',
  description:
    'Предложить комментарии к задачам. Задача — ссылкой или номером из неё (`?task=…`), а если их нет — точным названием. Сотрудник примет комментарий сам.',
  input: z.strictObject({
    comments: z
      .array(
        z.strictObject({
          task: z
            .string()
            .trim()
            .min(1)
            .max(500)
            .describe('Ссылка на задачу, её номер или название'),
          text: aiText(TASK_COMMENT_MAX).min(1).describe('Текст комментария'),
        }),
      )
      .min(1)
      .max(50),
  }),
  describe: (a, t) => t('ai.args.rows', { n: a.comments.length }),
  async run({ comments }, ctx) {
    const { deps, caller, t } = ctx;
    const draft = await inCallerContext(deps, caller, async (tx) => {
      const where = taskAccessOf(caller.access!.subject);
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      for (const x of comments) {
        const id = UUID.exec(x.task)?.[0];
        const found = id
          ? await getTask(tx, id, where).then((r) => (r ? [{ id: r.id, title: r.title }] : []))
          : await findTasksByTitle(tx, x.task, where);
        if (found.length !== 1) {
          skipped.push(
            t(found.length ? 'ai.prop.skip.task_many' : 'ai.prop.skip.task', { что: x.task }),
          );
          continue;
        }
        const task = found[0]!;
        lines.push({
          entity: 'task_comment',
          entityId: task.id,
          cells: [task.title, x.text],
          after: { text: x.text },
        });
      }
      return { lines, skipped };
    });
    return propose(ctx, commentsKind, {
      title:
        draft.lines.length === 1
          ? t('ai.prop.title.comment', { что: draft.lines[0]!.cells[0]! })
          : t('ai.prop.title.comments', { n: draft.lines.length }),
      ...draft,
    });
  },
});
