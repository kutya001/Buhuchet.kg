import {
  aiUndoRows,
  dmAdminDashFacts,
  dmAdminTemplate,
  markAiUndone,
  publishDmDash,
  saveDmDashDraft,
  withUserContext,
  writePlatformHistory,
  type AiProposalRecord,
  type DmAdminTemplate,
  type Tx,
} from '@buhuchet/db';
import {
  DASH_AGGS,
  DASH_GRID_COLUMNS,
  DASH_ITEMS_MAX,
  DASH_KINDS,
  DASH_LEVELS,
  DASH_MODES,
  DASH_PAGES_MAX,
  DASH_ROWS_MAX,
  DASH_SLICER_STYLES,
  DASH_SORTS,
  DASH_Y_MAX,
  dashApplyOps,
  dashDiffTexts,
  dashEmpty,
  DashIndex,
  dashItemCount,
  dashItemFields,
  dashItemText,
  DashOpsError,
  dashProblem,
  RecordChangedError,
  type Dash,
} from '@buhuchet/domain';
import { DashBody } from '@buhuchet/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { dashCols, dashSame } from '../../datamart/dash-views';
import { propose, type AiProposalKind } from '../proposals';
import { AiToolError, defineAiTool, type AiToolContext, type Tr } from '../tool';
import { idArg } from './admin-common';
import { inWords, namesText, templatePage } from './admin-templates';
import { aiText } from './propose-common';

/*
 * Дашборды шаблонов «Витрины данных» для ИИ администратора (версия 226, решение заказчика 27.12.2026; прототип
 * v226 `admin/ai-admin-dm.js`: `dashget`, `dashnew`, `dashpub`). ИИ называет элементы и поля, раскладку и
 * остальное даёт конструктор; человек видит изменения словами. Правка ложится в черновик дашборда, публикация —
 * своим предложением и всегда по кнопке; прежний вид можно вернуть. У готовых шаблонов дашборд через ИИ не
 * меняется. Личные виды сотрудников не трогаются.
 */

type Facts = Awaited<ReturnType<typeof dmAdminDashFacts>>;
const bodyOf = (x: { body: unknown } | null) => (x ? (x.body as Dash) : null);
/** Что правят и показывают: черновик, а без него — опубликованный. */
const current = (f: Facts) => bodyOf(f.draft ?? f.published);
const dashPage = (id: string) => `${templatePage(id)}&dash=1`;
const nameOf = (x: Pick<DmAdminTemplate, 'name' | 'code'>) => `${x.name} (${x.code})`;
const stamp = (f: Facts) => ({
  draft: f.draft?.version ?? null,
  // Черновик могли отменить и начать заново: у нового номер правки снова первый.
  at: f.draft?.at.toISOString() ?? null,
  number: f.published?.number ?? 0,
});

async function load({ deps, caller, t }: AiToolContext, id: string) {
  const found = await withUserContext(deps.db, caller.userId, async (tx) => {
    const tpl = await dmAdminTemplate(tx, id);
    return tpl && { tpl, facts: await dmAdminDashFacts(tx, id) };
  });
  if (!found) throw new AiToolError(t('ai.prop.gone'));
  return found;
}

/** Почему дашборд сейчас не записать: шаблона нет, готовый, черновик или версия уже другие. */
async function dashStop(
  tx: Tx,
  t: Tr,
  line: { entityId: string | null; before: Record<string, unknown> | null },
): Promise<{ why: string; changed?: boolean } | { why: null; tpl: DmAdminTemplate; facts: Facts }> {
  const tpl = await dmAdminTemplate(tx, line.entityId!, { lock: true });
  if (!tpl) return { why: t('ai.prop.gone') };
  if (tpl.builtin) return { why: t('ai.dash.builtin') };
  const facts = await dmAdminDashFacts(tx, tpl.id);
  if (!dashSame(stamp(facts), line.before)) {
    return { why: t('ai.dash.changed_since'), changed: true };
  }
  return { why: null, tpl, facts };
}

const history = (tx: Tx, id: string, number?: { from: number; to: number }) =>
  writePlatformHistory(tx, {
    entity: 'dm_template',
    entityId: id,
    ...(number
      ? {
          action: 'dm_dash_publish' as const,
          changes: [{ field: 'dashNumber', from: number.from || null, to: number.to }],
        }
      : { action: 'dm_dash_draft' as const }),
  });

const diffText = (tpl: DmAdminTemplate, was: Dash | null, now: Dash, t: Tr) =>
  dashDiffTexts(dashCols(tpl), was, now, t).join('\n') || t('ai.dash.same');

export const dashKind: AiProposalKind = {
  code: 'dash',
  who: 'admin',
  section: 'dash',
  bell: 'other',
  head: ['ai.dm.col.name', 'ai.dash.col.diff', 'ai.dash.col.total'],
  async check({ tx, t }, lines) {
    const out: { why: string | null; changed?: boolean }[] = [];
    for (const l of lines) {
      const r = await dashStop(tx, t, l);
      const bad = r.why === null && dashProblem(l.after.body as Dash, dashCols(r.tpl));
      if (bad) out.push({ why: t('err.dm_dash_bad') });
      else out.push(r.why === null ? { why: null } : r);
    }
    return out;
  },
  async apply({ tx }, line) {
    const id = line.entityId!;
    const version = (line.before as { draft: number | null }).draft;
    if (!(await saveDmDashDraft(tx, id, line.after.body, version))) {
      throw new RecordChangedError('dm_dashboard_draft', id, 0);
    }
    await history(tx, id);
    return { resultId: id };
  },
  hints: async ({ t }) => [t('ai.dash.draft_hint')],
  chatText: ({ t }, l) =>
    Promise.resolve({
      text: `${l.cells[0]}\n\n${l.cells[1]}\n\n${t('ai.dash.col.total')}: ${l.cells[2]}`,
    }),
  open: (l) => ({ k: 'nav', id: dashPage(l.entityId!) }),
};

/** Прежний вид, если после этой публикации дашборд не публиковали и её ещё не возвращали. */
async function backOf(tx: Tx, p: Pick<AiProposalRecord, 'id'>) {
  const [row] = (await aiUndoRows(tx, p.id)).filter((r) => r.undo);
  if (!row?.entityId || row.undoneAt) return null;
  const tpl = await dmAdminTemplate(tx, row.entityId, { lock: true });
  const facts = tpl && (await dmAdminDashFacts(tx, tpl.id));
  if (!tpl || !facts?.published || facts.published.number !== row.undo!.to.number) return null;
  return {
    lineId: row.lineId,
    tpl,
    draft: facts.draft,
    number: facts.published.number,
    body: row.undo!.from.body as Dash,
  };
}

export const dashPublishKind: AiProposalKind = {
  code: 'dash_pub',
  who: 'admin',
  section: 'dash',
  bell: 'other',
  head: ['ai.dm.col.name', 'ai.dash.col.ver', 'ai.dash.col.diff'],
  always: true,
  cardFromCode: 'ai.chat.site.pub',
  async check({ tx, t }, lines) {
    const out: { why: string | null; changed?: boolean }[] = [];
    for (const l of lines) {
      const r = await dashStop(tx, t, l);
      const draft = r.why === null ? bodyOf(r.facts.draft) : null;
      if (r.why !== null) out.push(r);
      else if (!draft) out.push({ why: t('ai.dash.no_draft') });
      else {
        // Столбец шаблона могли убрать уже после черновика.
        const bad = dashProblem(draft, dashCols(r.tpl), true);
        out.push({
          why: bad ? t(bad === 'empty' ? 'err.dm_dash_empty' : 'err.dm_dash_bad') : null,
        });
      }
    }
    return out;
  },
  async apply({ tx, t }, line) {
    const id = line.entityId!;
    // Публикуем ровно тот черновик, который одобрили: сайт мог сохранить другой уже после проверки.
    const r = await dashStop(tx, t, line);
    if (r.why !== null) throw new RecordChangedError('dm_dashboard', id, 0);
    const { published, draft } = r.facts;
    const from = published?.number ?? 0;
    const to = draft && (await publishDmDash(tx, id, draft.body, from));
    if (!to) throw new RecordChangedError('dm_dashboard', id, from);
    await history(tx, id, { from, to });
    // Первую публикацию возвращать не к чему.
    if (!published) return { resultId: id };
    return { resultId: id, undo: { from: { body: published.body }, to: { number: to } } };
  },
  hints: async ({ t }) => [t('ai.dash.pub_hint')],
  chatText: ({ t }, l) =>
    Promise.resolve({
      text: `${l.cells[0]}\n${t('ai.dash.col.ver')}: ${l.cells[1]}\n\n${l.cells[2]}`,
    }),
  extra: async ({ tx }, p) => ({
    restore: p.state === 'done' && (await backOf(tx, p)) !== null,
  }),
  async restore({ tx, t }, p) {
    const back = await backOf(tx, p);
    const gone = back && dashProblem(back.body, dashCols(back.tpl), true);
    if (!back || gone || !(await markAiUndone(tx, back.lineId))) {
      return apiFail(409, 'ai_no_restore', t(gone ? 'err.dm_dash_bad' : 'ai.undo.changed'));
    }
    const { id } = back.tpl;
    const from = back.number;
    const to = await publishDmDash(tx, id, back.body, from);
    if (!to) throw new RecordChangedError('dm_dashboard', id, from);
    await history(tx, id, { from, to });
    // Публикация убирает черновик, а начатый после неё черновик — чужая работа: он остаётся.
    if (back.draft) await saveDmDashDraft(tx, id, back.draft.body, null);
  },
  open: (l) => ({ k: 'nav', id: dashPage(l.entityId!) }),
};

const templateId = idArg('Код записи шаблона из admin_templates');

export const adminDashTool = defineAiTool({
  name: 'admin_dashboard',
  who: 'admin',
  section: 'dash',
  title: 'ai.tool.admin_dashboard',
  description:
    'Дашборд шаблона «Витрины данных»: страницы, элементы словами, их номера и место, поля шаблона. Вызывай перед admin_propose_dashboard: номера элементов и коды полей бери отсюда.',
  input: z.strictObject({ id: templateId }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run({ id }, ctx) {
    const { t } = ctx;
    const { tpl, facts } = await load(ctx, id);
    const dash = current(facts);
    const cols = dashCols(tpl);
    const idx = new DashIndex(cols);
    const n = dash ? dashItemCount(dash) : 0;
    const published = facts.published
      ? t('ai.dash.state_pub', { n: facts.published.number })
      : t('ai.dash.state_none');
    const fields = cols.map((c) => `${c.code} (${c.name}, ${c.type})`).join(', ');
    return {
      answer: {
        t: n
          ? t('ai.dash.found', {
              название: tpl.name,
              состояние: facts.draft ? t('ai.dash.state_draft', { что: published }) : published,
              n,
            })
          : t('ai.dash.none', { название: tpl.name }),
        head: ['ai.dash.col.page', 'ai.col.id', 'ai.dash.col.item', 'ai.dash.col.place'].map((k) =>
          t(k),
        ),
        rows: (dash?.pages ?? []).flatMap((p) =>
          p.items.map((i) => [p.n, i.id, dashItemText(idx, i, t), [i.x, i.y, i.w, i.h].join(', ')]),
        ),
        x: t('ai.dash.fields', { поля: fields }),
      },
      rows: n,
      links: [{ label: t('ai.link.adm_dash'), url: ctx.link(`/app/${dashPage(tpl.id)}`) }],
    };
  },
});

const field = z.string().min(1).max(60);
const title = aiText(120);
const itemId = z.string().min(1).max(40);
const spec = {
  title: title.nullable().optional().describe('Заголовок; null — название по полям'),
  values: z
    .array(
      z.strictObject({
        field: field.optional().describe('Код поля; не нужен у how=count'),
        how: z.enum(DASH_AGGS).describe('dcount — количество разных, share — доля от итога'),
        name: title.min(1).optional().describe('Своё название ряда'),
      }),
    )
    .min(1)
    .max(6)
    .optional()
    .describe('Что считать'),
  axis: field.nullable().optional().describe('Ось: поле-текст или дата; у matrix — строки'),
  axis2: field.nullable().optional().describe('Второй уровень строк matrix'),
  legend: field.nullable().optional().describe('Легенда; у matrix — столбцы'),
  rows: z.array(field).max(40).optional().describe('Поля строк у table'),
  field: field.optional().describe('Поле среза у sl'),
  slicer: z.enum(DASH_SLICER_STYLES).optional().describe('Вид среза у sl'),
  level: z.enum(DASH_LEVELS).optional().describe('Дата на оси: год, квартал, месяц, день'),
  sort: z
    .enum(DASH_SORTS)
    .optional()
    .describe('n — по названию, va и vd — по значению вверх и вниз'),
  mode: z.enum(DASH_MODES).optional().describe('stack — с накоплением, pct — 100 %'),
  goal: z.number().nullable().optional().describe('Цель у kpi'),
  x: z
    .number()
    .int()
    .min(0)
    .max(DASH_GRID_COLUMNS - 1)
    .optional(),
  y: z.number().int().min(0).max(DASH_Y_MAX).optional(),
  width: z.number().int().min(1).max(DASH_GRID_COLUMNS).optional().describe('Из 12 колонок'),
  height: z.number().int().min(1).max(DASH_ROWS_MAX).optional(),
};
const kind = z.enum(DASH_KINDS);

export const proposeDashTool = defineAiTool({
  name: 'admin_propose_dashboard',
  who: 'admin',
  section: 'dash',
  write: true,
  title: 'ai.tool.admin_propose_dashboard',
  description:
    'Предложить дашборд шаблона «Витрины данных» или его правку: добавить, изменить, убрать элементы, назвать страницу. Место и поля, которые ты не назвал, подставит конструктор. Сохраняется черновиком дашборда, публикация — admin_propose_dashboard_publish. Виды: card — число, multi — несколько чисел, kpi — с целью, col, bar, line, area, combo, pie, donut, tree, funnel, scatter, wf — каскадная, table, matrix, sl — срез. У готовых шаблонов дашборд не меняется: сначала копия через admin_propose_template.',
  input: z.strictObject({
    id: templateId,
    add: z
      .array(
        z.strictObject({
          kind,
          page: title.min(1).optional().describe('Название страницы; новой нет — появится'),
          ...spec,
        }),
      )
      .max(DASH_ITEMS_MAX)
      .default([]),
    change: z
      .array(
        z.strictObject({
          id: itemId.describe('Номер элемента из admin_dashboard'),
          kind: kind.optional(),
          ...spec,
        }),
      )
      .max(DASH_ITEMS_MAX)
      .default([])
      .describe('Только то, что меняется'),
    remove: z.array(itemId).max(DASH_ITEMS_MAX).default([]).describe('Номера элементов'),
    pages: z
      .array(z.strictObject({ was: title.min(1), to: title.min(1) }))
      .max(DASH_PAGES_MAX)
      .default([])
      .describe('Переименовать страницы'),
  }),
  describe: (a, t) =>
    `${t('ai.args.id', { код: a.id })}. ${t('ai.args.rows', {
      n: a.add.length + a.change.length + a.remove.length + a.pages.length,
    })}`,
  run: (a, ctx) =>
    inWords(ctx, async () => {
      const { t } = ctx;
      const { tpl, facts } = await load(ctx, a.id);
      if (tpl.builtin) throw new AiToolError(t('ai.dash.builtin'));
      const cols = dashCols(tpl);
      const was = current(facts);
      const base = was ?? dashEmpty(t('dm.de.page_name', { n: 1 }));
      let now: Dash;
      try {
        now = dashApplyOps(base, cols, a, () => randomUUID().slice(0, 13));
      } catch (err) {
        if (err instanceof DashOpsError) {
          throw new AiToolError(t(`ai.dash.err.${err.code}`, { что: err.what }));
        }
        throw err;
      }
      const problem = dashProblem(now, cols);
      if (problem === 'unknown_field') {
        const known = new Set(cols.map((c) => c.code));
        const lost = now.pages
          .flatMap((p) => p.items)
          .filter((i) => dashItemFields(i).some((f) => !known.has(f)))
          .map((i) => `${i.ttl ?? t(`dm.dd.kind.${i.k}`)} (${i.id})`);
        throw new AiToolError(
          lost.length ? t('ai.dash.lost', { что: namesText(lost, t) }) : t('err.dm_dash_bad'),
        );
      }
      if (problem || !DashBody.safeParse(now).success) throw new AiToolError(t('err.dm_dash_bad'));
      if (was && dashSame(was, now)) return { answer: { t: t('ai.prop.nothing') }, rows: 0 };
      return propose(ctx, dashKind, {
        title: t('ai.dash.prop', { название: tpl.name }),
        lines: [
          {
            entity: 'dm_dashboard',
            entityId: tpl.id,
            cells: [nameOf(tpl), diffText(tpl, was, now, t), String(dashItemCount(now))],
            before: stamp(facts),
            after: { body: now },
          },
        ],
        ...viewsNote(facts, t),
      });
    }),
});

const viewsNote = (f: Facts, t: Tr) =>
  f.views ? { note: t('ai.dash.views', { n: f.views }) } : {};

export const proposeDashPublishTool = defineAiTool({
  name: 'admin_propose_dashboard_publish',
  who: 'admin',
  section: 'dash',
  write: true,
  title: 'ai.tool.admin_propose_dashboard_publish',
  description:
    'Предложить опубликовать черновик дашборда: новый вид сразу увидят все, кому открыт шаблон. Публикует кнопка администратора, прежний вид можно вернуть. Вызывай только по его просьбе.',
  input: z.strictObject({ id: templateId }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  run: ({ id }, ctx) =>
    inWords(ctx, async () => {
      const { t } = ctx;
      const { tpl, facts } = await load(ctx, id);
      const draft = bodyOf(facts.draft);
      if (tpl.builtin) throw new AiToolError(t('ai.dash.builtin'));
      if (!draft) throw new AiToolError(t('ai.dash.no_draft'));
      const problem = dashProblem(draft, dashCols(tpl), true);
      if (problem) {
        throw new AiToolError(t(problem === 'empty' ? 'err.dm_dash_empty' : 'err.dm_dash_bad'));
      }
      return propose(ctx, dashPublishKind, {
        title: t('ai.dash.prop_pub', { название: tpl.name }),
        lines: [
          {
            entity: 'dm_dashboard',
            entityId: tpl.id,
            cells: [
              nameOf(tpl),
              String((facts.published?.number ?? 0) + 1),
              diffText(tpl, bodyOf(facts.published), draft, t),
            ],
            before: stamp(facts),
            after: {},
          },
        ],
        ...viewsNote(facts, t),
      });
    }),
});
