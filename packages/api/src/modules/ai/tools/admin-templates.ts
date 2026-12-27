import {
  dmAdminTemplate,
  dmTemplateCodes,
  withUserContext,
  type AiProposalLineRow,
  type DmTemplateCheckMark,
  type DmTemplateValues,
} from '@buhuchet/db';
import {
  DM_CODE_RE,
  DM_COLUMN_TYPES,
  DM_COLUMNS_MAX,
  DM_DESCRIPTION_MAX,
  DM_EXTRA_PERMISSIONS,
  DM_FIELD_RE,
  DM_LABEL_MAX,
  DM_MODULES,
  DM_NAME_MAX,
  DM_PARAM_DEFAULTS,
  DM_PARAM_TYPES,
  DM_PARAMS_MAX,
  DM_QUERY_MAX,
  dmColumnsProblem,
  RecordChangedError,
} from '@buhuchet/domain';
import { DmAdminTemplateCard, DmAdminTemplateList, DmTemplateParamInput } from '@buhuchet/shared';
import { z } from 'zod';
import { withRunSlot } from '../../datamart/output';
import {
  dmValuesOf,
  editorColumns,
  runDmCheck,
  writeDmTemplate,
  type DmCheckOutcome,
} from '../../datamart/templates-admin';
import { lineRefusal, propose, type AiKindContext, type AiProposalKind } from '../proposals';
import { AiToolError, defineAiTool, type AiToolContext } from '../tool';
import { dash, describeList, idArg, listQuery, page, searchArg, table } from './admin-common';
import { aiText } from './propose-common';

/*
 * Шаблоны «Витрины данных» для ИИ администратора (версия 224, П6; прототип v224 `AIA_TOOLS.dmlist`, `dmsql`,
 * `dmnew`, `dmedit`). Запрос проверяется на демо-организации тем же исполнителем, что «Проверить»; ИИ получает
 * столбцы, число строк, время или причину отказа — самих строк нет. Сохраняется черновиком: организации его не
 * видят, публикует человек. Шаблоны Админки (их запрос видит все организации), готовые и опубликованные через ИИ
 * не меняются.
 */

export const adminTemplatesTool = defineAiTool({
  name: 'admin_templates',
  who: 'admin',
  section: 'dm',
  title: 'ai.tool.admin_templates',
  description:
    'Шаблоны запросов «Витрины данных»: название, код, для кого, состояние, модуль. Вызывай, чтобы узнать, какие шаблоны уже есть, перед созданием нового. Код записи нужен для admin_template.',
  input: z.strictObject({ q: searchArg, page }),
  describe: describeList,
  async run(a, ctx) {
    const { t } = ctx;
    const list = await ctx.get(DmAdminTemplateList, '/admin/dm/templates', listQuery(a));
    return table(t, list, {
      found: t('ai.dm.found', { n: list.total }),
      none: t('ai.dm.none'),
      head: ['name', 'tpl_code', 'for', 'status', 'module', 'id'].map((k) => t(`ai.col.${k}`)),
      row: (x) => [
        x.name,
        x.code,
        t(`dm.tpl.kind.${x.audience}`),
        t(`dm.tpl.state.${x.state}`),
        x.module ? t(`dm.mod.${x.module}`) : '—',
        x.id,
      ],
      links: [{ label: t('ai.link.adm_dm'), url: ctx.link('/app/dm/tpl') }],
    });
  },
});

export const adminTemplateTool = defineAiTool({
  name: 'admin_template',
  who: 'admin',
  section: 'dm',
  title: 'ai.tool.admin_template',
  description:
    'Один шаблон «Витрины данных»: описание, столбцы, параметры и текст запроса SELECT. Строк с данными в ответе нет. Пример для нового шаблона.',
  input: z.strictObject({ id: idArg('Код записи из admin_templates') }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run({ id }, ctx) {
    const { t } = ctx;
    const x = await ctx.get(DmAdminTemplateCard, `/admin/dm/templates/${encodeURIComponent(id)}`);
    const names = (xs: readonly { code: string; name: string; type: string }[]) =>
      dash(xs.map((c) => `${c.code} (${c.name}, ${c.type})`).join(', '));
    return {
      answer: {
        t: `${x.name} (${x.code}), ${t(`dm.tpl.state.${x.state}`)}.`,
        head: [t('ai.col.what'), t('ai.col.value')],
        rows: [
          [t('ai.col.for'), t(`dm.tpl.kind.${x.audience}`)],
          [t('ai.col.module'), x.module ? t(`dm.mod.${x.module}`) : '—'],
          [t('ai.col.desc'), dash(x.description)],
          [t('ai.dm.col.columns'), names(x.columns)],
          [t('ai.dm.params'), names(x.params)],
        ],
        x: x.query,
      },
      rows: 1,
      links: [{ label: t('ai.link.adm_dm'), url: ctx.link('/app/dm/tpl') }],
    };
  },
});

interface TemplateData {
  values: DmTemplateValues;
  mark: DmTemplateCheckMark;
  /** Чем кончилась проверка: строк и миллисекунд. */
  n: number;
  ms: number;
}
const dataOf = (l: Pick<AiProposalLineRow, 'after'>) => l.after as unknown as TemplateData;
const columnsText = (v: DmTemplateValues) => v.columns.map((c) => c.name).join(', ');

/** Править можно только свой черновик «Для организаций». */
async function draftProblem(
  { tx, t }: Pick<AiKindContext, 'tx' | 't'>,
  id: string,
): Promise<{ why: string } | { tpl: NonNullable<Awaited<ReturnType<typeof dmAdminTemplate>>> }> {
  const tpl = await dmAdminTemplate(tx, id);
  if (!tpl) return { why: t('ai.prop.gone') };
  if (tpl.builtin) return { why: t('err.dm_builtin') };
  if (tpl.audience !== 'org') return { why: t('ai.dm.admin_only') };
  if (tpl.state !== 'draft') {
    return { why: t('ai.dm.not_draft', { состояние: t(`dm.tpl.state.${tpl.state}`) }) };
  }
  return { tpl };
}

export const templateKind: AiProposalKind = {
  code: 'dm',
  who: 'admin',
  section: 'dm',
  bell: 'other',
  head: ['ai.dm.col.name', 'ai.col.tpl_code', 'ai.dm.col.columns', 'ai.dm.col.query'],
  async check(ctx, lines) {
    const out: { why: string | null; changed?: boolean }[] = [];
    const codes = await dmTemplateCodes(ctx.tx);
    for (const l of lines) {
      if (!l.entityId) {
        const taken = codes.has(dataOf(l).values.code);
        out.push({ why: taken ? ctx.t('err.dm_code_taken') : null });
        continue;
      }
      const r = await draftProblem(ctx, l.entityId);
      if ('why' in r) out.push(r);
      else if (r.tpl.version === l.before?.version) out.push({ why: null });
      else out.push({ why: ctx.t('ai.prop.changed'), changed: true });
    }
    return out;
  },
  async apply({ tx, t }, line) {
    const { values, mark } = dataOf(line);
    const version = line.before?.version;
    if (line.entityId && typeof version !== 'number') {
      throw new RecordChangedError('dm_template', line.entityId, 0);
    }
    const at = line.entityId ? { id: line.entityId, version: version as number } : null;
    return { resultId: await writeDmTemplate(tx, at, values, { publish: false, mark }, t) };
  },
  async hints({ t }, lines) {
    const x = lines[0] && dataOf(lines[0]);
    return x ? [t('ai.dm.checked', { n: x.n, мс: x.ms }), t('ai.dm.draft_hint')] : [];
  },
  chatText: async ({ t }, line) => {
    const { values: v } = dataOf(line);
    return {
      text: [
        `${v.name} (${v.code})`,
        ...(v.description ? [v.description] : []),
        // От модуля, права и столбца «Контрагент» зависит, кто увидит строки: в чате они видны до нажатия.
        `${t('ai.col.module')}: ${v.module ? t(`dm.mod.${v.module}`) : '—'}`,
        ...(v.needPermission ? [t('dm.cat.need_fee')] : []),
        `${t('ai.dm.col.columns')}: ${v.columns.map((c) => `${c.name} (${t(`dm.ctype.${c.type}`)})`).join(', ')}`,
        ...(v.params.length
          ? [`${t('ai.dm.params')}: ${v.params.map((p) => p.name).join(', ')}`]
          : []),
        '',
        v.query,
      ].join('\n'),
    };
  },
  open: () => ({ k: 'nav', id: 'dm/tpl' }),
};

const fieldCode = z.string().regex(new RegExp(DM_FIELD_RE));
const label = aiText(DM_LABEL_MAX).min(1);

const input = z.strictObject({
  id: idArg('Код записи черновика из admin_templates; нет — новый шаблон').optional(),
  name: aiText(DM_NAME_MAX).min(1).describe('Название шаблона'),
  code: z
    .string()
    .regex(new RegExp(DM_CODE_RE))
    .describe('Код латиницей через дефис, например no-sum-by-staff'),
  description: aiText(DM_DESCRIPTION_MAX).default('').describe('Что показывает, одной фразой'),
  module: z.enum(DM_MODULES).describe('К какому модулю относится: от него зависит право'),
  fee: z
    .boolean()
    .default(false)
    .describe(
      'В ответе есть плата за обслуживание: нужно ещё право «Видеть плату за обслуживание»',
    ),
  query: aiText(DM_QUERY_MAX)
    .min(1)
    .describe('Один SELECT по таблицам из admin_docs; данные организации отбираются сами'),
  columns: z
    .array(
      z.strictObject({
        code: fieldCode.describe('Имя столбца в ответе запроса'),
        name: label.describe('Подпись по-русски'),
        type: z.enum(DM_COLUMN_TYPES).describe('cp — скрытый код контрагента для области «Свои»'),
        total: z.boolean().default(false).describe('Считать итог'),
      }),
    )
    .max(DM_COLUMNS_MAX)
    .default([])
    .describe('Подписи столбцов; не названные получат имя из запроса'),
  params: z
    .array(
      z.strictObject({
        code: fieldCode,
        name: label,
        type: z.enum(DM_PARAM_TYPES),
        required: z.boolean().default(false),
        default: z.enum(DM_PARAM_DEFAULTS).nullable().default(null),
      }),
    )
    .max(DM_PARAMS_MAX)
    .default([])
    .describe('Параметры запроса `:имя`'),
});

async function checkQuery(
  a: z.output<typeof input>,
  { deps, caller, t }: AiToolContext,
): Promise<Extract<DmCheckOutcome, { ok: true }>> {
  const out = await withRunSlot(deps, caller.userId, t, () =>
    runDmCheck(
      deps,
      // Всегда демо-организация: чужих карточек эта проверка не открывает, предел запросов — у самого ИИ.
      { adminId: caller.userId, guard: () => Promise.resolve() },
      {
        audience: 'org',
        query: a.query,
        params: a.params,
        columns: a.columns,
        published: null,
        orgId: null,
        nameFor: () => null,
      },
      t,
    ),
  );
  if (!out.ok) throw new AiToolError(t('ai.dm.check_failed', { причина: out.message }));
  return out;
}

async function proposeTemplate(a: z.output<typeof input>, ctx: AiToolContext) {
  const { deps, caller, t } = ctx;
  const before = await withUserContext(deps.db, caller.userId, async (tx) => {
    const id = a.id;
    const found = id ? await draftProblem({ tx, t }, id) : null;
    if (found && 'why' in found) throw new AiToolError(found.why);
    const taken = [...(await dmTemplateCodes(tx))].some(
      (c) => c === a.code && c !== (found && 'tpl' in found ? found.tpl.code : null),
    );
    if (taken) throw new AiToolError(t('err.dm_code_taken'));
    return found && 'tpl' in found ? found.tpl : null;
  });
  const out = await checkQuery(a, ctx);
  const values = await dmValuesOf(
    {
      name: a.name,
      code: a.code,
      description: a.description || null,
      audience: 'org',
      module: a.module,
      needPermission: a.fee ? DM_EXTRA_PERMISSIONS[0] : null,
      // Кому открыт шаблон, решает человек: у черновика доступ остаётся прежним.
      access: before?.access ?? 'all',
      orgIds: before ? [...before.orgIds] : [],
      query: a.query,
      params: z.array(DmTemplateParamInput).parse(out.params),
      columns: out.columns,
      publish: false,
      checkOrgId: null,
    },
    t,
  );
  const cols = dmColumnsProblem(editorColumns(values.columns), null);
  if (cols) {
    throw new AiToolError(
      t(`err.dm_check_${cols.code}`, 'column' in cols ? { column: cols.column } : {}),
    );
  }
  const data: TemplateData = {
    values,
    mark: { orgId: out.orgId, error: null },
    n: out.res.rows.length,
    ms: out.res.ms,
  };
  return propose(ctx, templateKind, {
    title: t(before ? 'ai.dm.prop_edit' : 'ai.dm.prop_new', { название: a.name }),
    lines: [
      {
        entity: 'dm_template',
        entityId: before?.id ?? null,
        cells: [values.name, values.code, columnsText(values), values.query],
        before: before && { version: before.version },
        after: { ...data },
      },
    ],
    note: t('ai.dm.checked', { n: data.n, мс: data.ms }),
  });
}

export const proposeTemplateTool = defineAiTool({
  name: 'admin_propose_template',
  who: 'admin',
  section: 'dm',
  write: true,
  title: 'ai.tool.admin_propose_template',
  description:
    'Предложить шаблон запроса «Витрины данных» для организаций или правку черновика (`id`). Таблицы и поля бери из admin_docs, пример запроса — из admin_template. Запрос проверяется на демо-организации: в ответе столбцы, число строк и время или причина отказа, самих строк нет. Сохраняется черновиком: публикует администратор. Опубликованный шаблон через ИИ не меняется.',
  input,
  describe: (a, t) => [a.name, t('ai.args.id', { код: a.code })].join('. '),
  async run(a, ctx) {
    try {
      return await proposeTemplate(a, ctx);
    } catch (err) {
      if (err instanceof AiToolError) throw err;
      // Отказ проверки окна шаблона («Предыдущий запрос ещё идёт», неверный запрос) — словами.
      throw new AiToolError((await lineRefusal(err, ctx.t)).why);
    }
  },
});
