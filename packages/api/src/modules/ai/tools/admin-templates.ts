import {
  aiUndoRows,
  dmAdminDashFacts,
  dmAdminTemplate,
  dmTemplateCodes,
  markAiUndone,
  withUserContext,
  type AiProposalLineRow,
  type AiProposalRecord,
  type DmAdminTemplate,
  type DmResult,
  type DmTemplateCheckMark,
  type DmTemplateValues,
  type Tx,
} from '@buhuchet/db';
import {
  dashItemFields,
  DM_AUDIENCES,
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
  dmCopyCode,
  dmHasContractorColumn,
  RecordChangedError,
  type Dash,
  type DmEditorColumn,
  type DmModule,
} from '@buhuchet/domain';
import { DmAdminTemplateCard, DmAdminTemplateList, DmTemplateParamInput } from '@buhuchet/shared';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import { dashSame } from '../../datamart/dash-views';
import { withRunSlot } from '../../datamart/output';
import {
  dmValuesOf,
  editorColumns,
  runDmCheck,
  usageOf,
  writeDmTemplate,
  type DmCheckOutcome,
} from '../../datamart/templates-admin';
import { lineRefusal, propose, type AiProposalKind } from '../proposals';
import { AiRefusal, AiToolError, defineAiTool, type AiToolContext, type Tr } from '../tool';
import { dash, describeList, idArg, listQuery, page, searchArg, table } from './admin-common';
import { aiText } from './propose-common';

/*
 * Шаблоны «Витрины данных» для ИИ администратора (версии 224 и 226, П6; прототип v226 `admin/ai-admin-dm.js`:
 * `dmnew`, `dmedit`, `dmpub`). Запрос проверяется на демо-организации тем же исполнителем, что «Проверить»; ИИ
 * получает число строк, время или причину отказа — самих строк нет. Новый шаблон — черновик, публикация — своим
 * предложением. Правка опубликованного действует сразу после «Принять» и всегда его ждёт; прежний вид можно
 * вернуть. Готовый шаблон не меняется: правка ложится в копию.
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
    const columns = x.columns.map((c) =>
      named(c.code, [c.name, c.type, c.total && t('dm.cat.total')]),
    );
    const params = x.params.map((p) =>
      named(p.code, [
        p.name,
        p.type,
        p.required && t('ai.dm.required'),
        p.default && t('ai.dm.default', { что: p.default }),
      ]),
    );
    return {
      answer: {
        t: `${x.name} (${x.code}), ${t(`dm.tpl.state.${x.state}`)}.`,
        head: [t('ai.col.what'), t('ai.col.value')],
        rows: [
          [t('ai.col.for'), t(`dm.tpl.kind.${x.audience}`)],
          [t('ai.col.module'), x.module ? t(`dm.mod.${x.module}`) : '—'],
          [t('ai.col.desc'), dash(x.description)],
          [t('ai.dm.col.columns'), dash(columns.join(', '))],
          [t('ai.dm.params'), dash(params.join(', '))],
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
  /** Правка готового шаблона: новый черновик — его копия. */
  from?: { id: string; name: string } | null;
}
type Values = DmTemplateValues;
const dataOf = (l: Pick<AiProposalLineRow, 'after'>) => l.after as unknown as TemplateData;
/** Адрес окна шаблона на сайте. */
export const templatePage = (id: string) => `dm/tpl?tpl=${id}`;
export const stateOf = (t: Tr, tpl: Pick<DmAdminTemplate, 'state'>) =>
  t(`dm.tpl.state.${tpl.state}`);

const named = (name: string, about: readonly (string | false | null)[]) =>
  `${name} (${about.filter(Boolean).join(', ')})`;

/** Шаблон словами целиком: от вида, модуля, права и столбца «Контрагент» зависит, кто увидит строки. */
function valuesText(v: Values, t: Tr): string {
  const params = v.params.map((p) =>
    named(p.name, [
      t(`ai.run.type.${p.type.replace(':', '_')}`),
      p.required && t('ai.dm.required'),
      p.default && t('ai.dm.default', { что: t(`dm.pdef.${p.default}`) }),
    ]),
  );
  const columns = v.columns.map((c) =>
    named(c.name, [t(`dm.ctype.${c.type}`), c.total && t('dm.cat.total')]),
  );
  return [
    `${v.name} (${v.code}), ${t(`dm.tpl.kind.${v.audience}`)}`,
    ...(v.description ? [v.description] : []),
    ...(v.module ? [`${t('ai.col.module')}: ${t(`dm.mod.${v.module}`)}`] : []),
    ...(v.needPermission ? [t('dm.cat.need_fee')] : []),
    `${t('ai.dm.col.columns')}: ${columns.join(', ')}`,
    ...(params.length ? [`${t('ai.dm.params')}: ${params.join(', ')}`] : []),
    '',
    v.query,
  ].join('\n');
}

const valuesOf = (x: DmAdminTemplate): Values => ({
  code: x.code,
  name: x.name,
  description: x.description,
  audience: x.audience,
  module: x.module,
  needPermission: x.needPermission,
  access: x.access,
  orgIds: x.orgIds,
  params: x.params,
  columns: x.columns,
  query: x.query,
});
/** То, что меняет ИИ: доступ организаций он не трогает, и «Вернуть» его не меняет. */
const edited = ({ access: _access, orgIds: _orgIds, ...v }: Values) => v;

/** Прежний вид, если после этой правки шаблон не меняли и её ещё не возвращали. */
async function backOf(tx: Tx, p: Pick<AiProposalRecord, 'id'>) {
  const [row] = (await aiUndoRows(tx, p.id)).filter((r) => r.undo);
  const tpl = row?.entityId ? await dmAdminTemplate(tx, row.entityId, { lock: true }) : null;
  if (!row || !tpl || row.undoneAt || !dashSame(edited(valuesOf(tpl)), row.undo!.to)) return null;
  return { lineId: row.lineId, tpl, from: row.undo!.from as unknown as Omit<Values, 'access'> };
}

/** Общее у черновика и у правки того, чем уже пользуются. */
const templateBase = {
  who: 'admin',
  section: 'dm',
  bell: 'other',
  head: ['ai.dm.col.name', 'ai.dm.col.what', 'ai.prop.col.was', 'ai.prop.col.to'],
  diff: true,
  async check(ctx, lines) {
    const out: { why: string | null; changed?: boolean }[] = [];
    const codes = await dmTemplateCodes(ctx.tx);
    for (const l of lines) {
      if (!l.entityId) {
        const taken = codes.has(dataOf(l).values.code);
        out.push({ why: taken ? ctx.t('err.dm_code_taken') : null });
        continue;
      }
      const tpl = await dmAdminTemplate(ctx.tx, l.entityId);
      if (!tpl) out.push({ why: ctx.t('ai.prop.gone') });
      else if (tpl.builtin) out.push({ why: ctx.t('err.dm_builtin') });
      else if (tpl.version === l.before?.version) out.push({ why: null });
      else out.push({ why: ctx.t('ai.prop.changed'), changed: true });
    }
    return out;
  },
  chatText: async ({ t }, line) => {
    const now = valuesText(dataOf(line).values, t);
    const was = line.before?.values as Values | undefined;
    if (!was) return { text: now };
    return {
      text: [t('ai.dm.was'), valuesText(was, t), '', t('ai.dm.now'), now].join('\n'),
    };
  },
  open: (l) => ({ k: 'nav', id: l.resultId ? templatePage(l.resultId) : 'dm/tpl' }),
} satisfies Partial<AiProposalKind>;

const versionOf = (line: Pick<AiProposalLineRow, 'entityId' | 'before'>) => {
  const version = line.before?.version;
  if (typeof version !== 'number') throw new RecordChangedError('dm_template', line.entityId!, 0);
  return { id: line.entityId!, version };
};

/** Новый шаблон, копия готового и правка черновика: всё ложится черновиком. */
export const templateKind: AiProposalKind = {
  ...templateBase,
  code: 'dm',
  async apply({ tx, t }, line) {
    const { values, mark, from } = dataOf(line);
    const at = line.entityId ? versionOf(line) : null;
    return { resultId: await writeDmTemplate(tx, at, values, { publish: false, mark, from }, t) };
  },
  hints: ({ t }) => Promise.resolve([t('ai.dm.draft_hint')]),
};

/** Правка опубликованного, отключённого или неработающего шаблона: всегда по кнопке, прежний вид можно вернуть. */
export const templateLiveKind: AiProposalKind = {
  ...templateBase,
  code: 'dm_live',
  always: true,
  cardFromCode: 'ai.chat.site.pub',
  async apply({ tx, t }, line) {
    const { values, mark } = dataOf(line);
    const at = versionOf(line);
    const was = await dmAdminTemplate(tx, at.id, { lock: true });
    if (!was) throw new RecordChangedError('dm_template', at.id, 0);
    const resultId = await writeDmTemplate(tx, at, values, { publish: false, mark }, t);
    // К неработающему возвращать нечего.
    if (was.state === 'broken') return { resultId };
    return { resultId, undo: { from: edited(valuesOf(was)), to: edited(values) } };
  },
  hints: ({ t }, [x]) =>
    Promise.resolve(
      x?.before?.state === 'published'
        ? [t('ai.dm.live_hint'), t('ai.dm.back_hint')]
        : x?.before?.state === 'off'
          ? [t('ai.dm.back_hint')]
          : [],
    ),
  extra: async ({ tx }, p) => ({
    restore: p.state === 'done' && (await backOf(tx, p)) !== null,
  }),
  async restore({ tx, t }, p) {
    const back = await backOf(tx, p);
    if (!back || !(await markAiUndone(tx, back.lineId))) {
      return apiFail(409, 'ai_no_restore', t('ai.undo.changed'));
    }
    const { tpl } = back;
    const values = { ...valuesOf(tpl), ...back.from };
    // Правка сломала шаблон — прежний запрос работал, с ним он снова открыт.
    const mark = tpl.state === 'broken' ? { orgId: tpl.checkedOrgId, error: null } : undefined;
    const at = { id: tpl.id, version: tpl.version };
    await writeDmTemplate(tx, at, values, { publish: false, mark }, t);
  },
};

/** «Кто увидит» отчёт после публикации. */
const whoSees = (x: Pick<DmAdminTemplate, 'audience' | 'access' | 'orgIds'>, t: Tr) =>
  x.audience === 'admin'
    ? t('ai.dm.who_admin')
    : x.access === 'all'
      ? t('ai.dm.who_all')
      : t('ai.dm.who_some', { n: x.orgIds.length });

/** Публикация черновика — всегда по кнопке человека (решение заказчика 27.12.2026). */
export const templatePublishKind: AiProposalKind = {
  code: 'dm_pub',
  who: 'admin',
  section: 'dm',
  bell: 'other',
  head: ['ai.dm.col.name', 'ai.dm.col.who'],
  always: true,
  cardFromCode: 'ai.chat.site.pub',
  async check({ tx, t }, lines) {
    const out: { why: string | null; changed?: boolean }[] = [];
    for (const l of lines) {
      const tpl = await dmAdminTemplate(tx, l.entityId!);
      if (!tpl) out.push({ why: t('ai.prop.gone') });
      else if (tpl.state !== 'draft') {
        out.push({ why: t('ai.dm.pub_state', { состояние: stateOf(t, tpl) }) });
      } else if (tpl.version === l.before?.version) out.push({ why: null });
      else out.push({ why: t('ai.prop.changed'), changed: true });
    }
    return out;
  },
  async apply({ tx, t }, line) {
    const tpl = await dmAdminTemplate(tx, line.entityId!, { lock: true });
    const version = line.before?.version;
    if (!tpl || tpl.version !== version) {
      throw new RecordChangedError('dm_template', line.entityId!, tpl?.version ?? 0);
    }
    const mark = line.after.mark as DmTemplateCheckMark;
    const at = { id: tpl.id, version: tpl.version };
    return { resultId: await writeDmTemplate(tx, at, valuesOf(tpl), { publish: true, mark }, t) };
  },
  hints: async ({ t }) => [t('ai.dm.pub_hint')],
  async chatText({ tx, t }, line) {
    const tpl = await dmAdminTemplate(tx, line.entityId!);
    if (!tpl) return { text: t('ai.prop.gone') };
    const who = `${t('ai.dm.col.who')}: ${whoSees(tpl, t)}`;
    return { text: `${who}\n\n${valuesText(valuesOf(tpl), t)}` };
  },
  open: (l) => ({ k: 'nav', id: templatePage(l.entityId!) }),
};

const fieldCode = z.string().regex(new RegExp(DM_FIELD_RE));
const label = aiText(DM_LABEL_MAX).min(1);

const input = z.strictObject({
  id: idArg(
    'Код записи из admin_templates, чтобы изменить шаблон; не названное останется прежним. Нет — новый шаблон',
  ).optional(),
  name: aiText(DM_NAME_MAX).min(1).optional().describe('Название шаблона'),
  code: z
    .string()
    .regex(new RegExp(DM_CODE_RE))
    .optional()
    .describe('Код латиницей через дефис, например no-sum-by-staff; у опубликованного не меняется'),
  description: aiText(DM_DESCRIPTION_MAX).optional().describe('Что показывает, одной фразой'),
  audience: z
    .enum(DM_AUDIENCES)
    .optional()
    .describe(
      'org — для организаций (обычно), admin — только администратору платформы, по всем организациям сразу',
    ),
  module: z
    .enum(DM_MODULES)
    .optional()
    .describe('К какому модулю относится: от него зависит право; у admin не нужен'),
  fee: z
    .boolean()
    .optional()
    .describe(
      'В ответе есть плата за обслуживание: нужно ещё право «Видеть плату за обслуживание»',
    ),
  query: aiText(DM_QUERY_MAX)
    .min(1)
    .optional()
    .describe('Один SELECT по таблицам из admin_docs; данные организации отбираются сами'),
  columns: z
    .array(
      z.strictObject({
        code: fieldCode.describe('Имя столбца в ответе запроса'),
        name: label.describe('Подпись по-русски'),
        type: z.enum(DM_COLUMN_TYPES).describe('cp — скрытый код контрагента для области «Свои»'),
        total: z.boolean().optional().describe('Считать итог; не назван — прежний'),
      }),
    )
    .max(DM_COLUMNS_MAX)
    .default([])
    .describe('Подписи столбцов; не названные — прежние или имя из запроса'),
  params: z
    .array(
      z.strictObject({
        code: fieldCode,
        name: label,
        type: z.enum(DM_PARAM_TYPES),
        required: z.boolean().optional().describe('Не назван — прежний'),
        default: z
          .enum(DM_PARAM_DEFAULTS)
          .nullable()
          .optional()
          .describe('Не назван — прежний, null — без него'),
      }),
    )
    .max(DM_PARAMS_MAX)
    .default([])
    .describe('Параметры запроса `:имя`; не названные остаются прежними'),
});

/** Названное ИИ и прежнее, о чём он не сказал: и записи целиком, и настройки названной записи. */
const merged = <N extends { code: string }, T extends { code: string }>(
  now: readonly N[],
  was: readonly T[],
  one: (x: N, old: T | undefined) => T,
): T[] => [
  ...now.map((x) =>
    one(
      x,
      was.find((y) => y.code === x.code),
    ),
  ),
  ...was.filter((x) => !now.some((y) => y.code === x.code)),
];
type Input = z.output<typeof input>;
const mergedParams = (now: Input['params'], was: Values['params']) =>
  merged(now, was, (x, old) => ({
    ...x,
    required: x.required ?? old?.required ?? false,
    // Прежнее значение по умолчанию подходит только к прежнему типу.
    default: x.default === undefined ? (old?.type === x.type ? old.default : null) : x.default,
  }));
const mergedColumns = (now: Input['columns'], was: DmEditorColumn[]) =>
  merged(now, was, (x, old) => ({
    ...x,
    total: x.total ?? (old?.type === x.type && old.total),
  }));

async function checkQuery(
  v: Pick<Values, 'audience' | 'query' | 'params'> & { columns: readonly DmEditorColumn[] },
  { deps, caller, t }: AiToolContext,
): Promise<Extract<DmCheckOutcome, { ok: true }>> {
  const out = await withRunSlot(deps, caller.userId, t, () =>
    runDmCheck(
      deps,
      // Всегда демо-организация: чужих карточек эта проверка не открывает, предел запросов — у самого ИИ.
      { adminId: caller.userId, guard: () => Promise.resolve() },
      { ...v, published: null, orgId: null, nameFor: () => null },
      t,
    ),
  );
  if (!out.ok) {
    // Запрос «Для администратора» идёт по всем организациям: значения из их строк ИИ не получает.
    const hide = v.audience === 'admin' && out.hidden;
    const why = hide ? t('ai.dm.err_hidden', { код: hide }) : out.message;
    throw new AiToolError(t('ai.dm.check_failed', { причина: why }));
  }
  const cols = dmColumnsProblem(out.columns, null);
  if (cols) {
    throw new AiToolError(
      t(`err.dm_check_${cols.code}`, 'column' in cols ? { column: cols.column } : {}),
    );
  }
  return out;
}

/** Число строк и время — только у проверки на демо: по всем организациям и число выдаёт данные. */
const checkedText = (v: Pick<Values, 'audience'>, out: { res: DmResult }, t: Tr) =>
  v.audience === 'admin'
    ? t('ai.dm.checked_all')
    : t('ai.dm.checked', { n: out.res.rows.length, мс: out.res.ms });

const NAMES_MAX = 5;
/** «А, Б и ещё 3»: примечание короткое, сколько бы столбцов ни пропало. */
export function namesText(names: readonly string[], t: Tr): string {
  const shown = names.slice(0, NAMES_MAX).join(', ');
  const rest = names.length - NAMES_MAX;
  return rest > 0 ? t('ai.dm.and_more', { что: shown, n: rest }) : shown;
}

/** Кого заденет правка шаблона, которым уже пользуются (прототип `aiaDmWarn`). */
async function warnings(
  tx: Tx,
  now: Date,
  tpl: DmAdminTemplate,
  v: Pick<Values, 'columns' | 'params' | 'module' | 'needPermission'>,
  t: Tr,
): Promise<string[]> {
  if (tpl.state === 'draft') return [];
  const use = (await usageOf(tx, now, [tpl])).get(tpl.id);
  const uses = { орг: use?.orgs ?? 0, ток: use?.toks ?? 0 };
  const lost = tpl.columns.filter((c) => !v.columns.some((x) => x.code === c.code));
  const org = tpl.audience === 'org';
  // Код контрагента в отчёте не показан: без него меняется не таблица, а кто её видит.
  const noScope = org && dmHasContractorColumn(tpl.columns) && !dmHasContractorColumn(v.columns);
  const module = org && v.module !== tpl.module;
  const gone = [
    ...lost.filter((c) => c.type !== 'cp').map((c) => t('ai.dm.gone_column', { название: c.name })),
    ...tpl.params
      .filter((p) => !v.params.some((x) => x.code === p.code))
      .map((p) => t('ai.dm.gone_param', { название: p.name })),
  ];
  const asks = (p?: Values['params'][number]) => !!p?.required && !p.default;
  const must = v.params.filter((p) => asks(p) && !asks(tpl.params.find((x) => x.code === p.code)));
  const facts = await dmAdminDashFacts(tx, tpl.id);
  const dash = (facts.published?.body ?? null) as Dash | null;
  const codes = new Set(lost.map((c) => c.code));
  const items = (dash?.pages ?? [])
    .flatMap((p) => p.items)
    .filter((i) => dashItemFields(i).some((f) => codes.has(f)))
    .map((i) => (i.ttl ? `«${i.ttl}»` : t(`dm.dd.kind.${i.k}`)));
  const live = org ? 'ai.dm.live' : 'ai.dm.live_admin';
  const state = { published: live, broken: 'ai.dm.broken', off: 'ai.dm.off' } as const;
  return [
    t(state[tpl.state], uses),
    ...(noScope ? [t('ai.dm.no_scope')] : []),
    ...(tpl.needPermission && !v.needPermission ? [t('ai.dm.no_fee')] : []),
    ...(module
      ? [
          t('ai.dm.new_module', {
            был: t(`dm.mod.${tpl.module}`),
            стал: t(`dm.mod.${v.module}`),
          }),
        ]
      : []),
    ...(gone.length ? [t('ai.dm.gone', { что: namesText(gone, t) })] : []),
    ...(must.length
      ? [
          t('ai.dm.new_required', {
            что: namesText(
              must.map((p) => `«${p.name}»`),
              t,
            ),
          }),
        ]
      : []),
    ...(items.length ? [t('ai.dm.gone_items', { что: namesText(items, t) })] : []),
  ];
}

/** Шаблон, который правят, или готовый, из которого делают копию; новый — ничего. */
async function sourceOf(a: z.output<typeof input>, ctx: AiToolContext) {
  const { deps, caller, t } = ctx;
  const { tpl, codes } = await withUserContext(deps.db, caller.userId, async (tx) => ({
    tpl: a.id ? await dmAdminTemplate(tx, a.id) : null,
    codes: await dmTemplateCodes(tx),
  }));
  if (a.id && !tpl) throw new AiToolError(t('ai.prop.gone'));
  const copy = tpl?.builtin ? tpl : null;
  const own = copy ? null : tpl;
  if (own && own.state !== 'draft') {
    if (a.code && a.code !== own.code) throw new AiToolError(t('err.dm_code_locked'));
    if (a.audience && a.audience !== own.audience) throw new AiToolError(t('err.dm_kind_locked'));
  }
  // У вида «Для администратора» списка организаций нет: смена вида потеряла бы его, и назад шаблон открылся бы всем.
  if (tpl?.access === 'selected' && a.audience && a.audience !== tpl.audience) {
    throw new AiToolError(t('ai.dm.kind_access'));
  }
  // Копии с тем же кодом не бывает: код даёт платформа, как у кнопки «Копировать».
  const code = copy && (!a.code || a.code === copy.code) ? dmCopyCode(copy.code, codes) : a.code;
  if (code && code !== own?.code && codes.has(code)) throw new AiToolError(t('err.dm_code_taken'));
  const name =
    copy && (!a.name || a.name === copy.name)
      ? t('dm.tpl.copy_name', { name: copy.name }).slice(0, DM_NAME_MAX)
      : a.name;
  return { own, copy, base: tpl, code: code ?? own?.code, name: name ?? own?.name };
}

async function proposeTemplate(a: z.output<typeof input>, ctx: AiToolContext) {
  const { deps, caller, t } = ctx;
  const { own, copy, base, code, name } = await sourceOf(a, ctx);
  const audience = a.audience ?? base?.audience ?? 'org';
  const query = a.query ?? base?.query;
  const module = a.module ?? base?.module ?? null;
  if (!code || !name || !query || (audience === 'org' && !module)) {
    const need = [!name && 'name', !code && 'code', !query && 'query'];
    if (audience === 'org' && !module) need.push('module');
    throw new AiToolError(t('ai.dm.need', { что: need.filter(Boolean).join(', ') }));
  }
  const out = await checkQuery(
    {
      audience,
      query,
      params: mergedParams(a.params, base?.params ?? []),
      columns: mergedColumns(a.columns, base ? editorColumns(base.columns) : []),
    },
    ctx,
  );
  const fee = a.fee ?? !!base?.needPermission;
  const values = await dmValuesOf(
    {
      name,
      code,
      description: a.description ?? base?.description ?? null,
      audience,
      module: module as DmModule | null,
      needPermission: fee ? DM_EXTRA_PERMISSIONS[0] : null,
      // Кому открыт шаблон, решает человек: при правке доступ остаётся прежним.
      access: base?.access ?? 'all',
      orgIds: base ? [...base.orgIds] : [],
      query,
      params: z.array(DmTemplateParamInput).parse(out.params),
      columns: out.columns,
      publish: false,
      checkOrgId: null,
    },
    t,
  );
  const live = !!own && own.state !== 'draft';
  // Неработающему и без перемен помогает сама проверка: с ней он снова открыт.
  if (own && own.state !== 'broken' && dashSame(edited(valuesOf(own)), edited(values))) {
    return { answer: { t: t('ai.prop.nothing') }, rows: 0 };
  }
  const data: TemplateData = {
    values,
    mark: { orgId: out.orgId, error: null },
    from: copy && { id: copy.id, name: copy.name },
  };
  const warn = own
    ? await withUserContext(deps.db, caller.userId, (tx) =>
        warnings(tx, deps.clock.now(), own, values, t),
      )
    : [];
  return propose(ctx, live ? templateLiveKind : templateKind, {
    title: copy
      ? t('ai.dm.prop_copy', { название: copy.name })
      : t(live ? 'ai.dm.prop_live' : own ? 'ai.dm.prop_edit' : 'ai.dm.prop_new', {
          название: name,
        }),
    lines: [
      {
        entity: 'dm_template',
        entityId: own?.id ?? null,
        cells: [
          `${name} (${code})`,
          t('ai.dm.what'),
          own ? valuesText(valuesOf(own), t) : t('ai.dm.no_was'),
          valuesText(values, t),
        ],
        before: own && { version: own.version, state: own.state, values: valuesOf(own) },
        after: { ...data },
      },
    ],
    note: [
      ...(copy ? [t('ai.dm.copy_note', { название: copy.name })] : []),
      ...warn,
      checkedText(values, out, t),
    ].join('\n'),
  });
}

/** Отказ проверки окна шаблона («Предыдущий запрос ещё идёт», неверный запрос) — словами. */
export async function inWords<T>(ctx: AiToolContext, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AiToolError || err instanceof AiRefusal) throw err;
    throw new AiToolError((await lineRefusal(err, ctx.t)).why);
  }
}

export const proposeTemplateTool = defineAiTool({
  name: 'admin_propose_template',
  who: 'admin',
  section: 'dm',
  write: true,
  title: 'ai.tool.admin_propose_template',
  description:
    'Предложить шаблон запроса «Витрины данных» или правку имеющегося (`id`), в том числе опубликованного: она действует сразу после одобрения, прежний вид можно вернуть. Готовый шаблон платформы не меняется — правка ляжет в копию. Таблицы и поля бери из admin_docs, пример запроса — из admin_template. Запрос проверяется на демо-организации: в ответе число строк и время или причина отказа, самих строк нет; у шаблона для администратора — и без числа строк. Новый сохраняется черновиком: публикация — admin_propose_template_publish. Предупреждения из ответа передай человеку.',
  input,
  describe: (a, t) =>
    [a.name, t('ai.args.id', { код: a.code ?? a.id ?? '—' })].filter(Boolean).join('. '),
  run: (a, ctx) => inWords(ctx, () => proposeTemplate(a, ctx)),
});

export const proposeTemplatePublishTool = defineAiTool({
  name: 'admin_propose_template_publish',
  who: 'admin',
  section: 'dm',
  write: true,
  title: 'ai.tool.admin_propose_template_publish',
  description:
    'Предложить опубликовать черновик шаблона «Витрины данных»: запрос проверяется заново, публикует кнопка администратора. Вызывай только по его просьбе.',
  input: z.strictObject({ id: idArg('Код записи черновика из admin_templates') }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  run: ({ id }, ctx) =>
    inWords(ctx, async () => {
      const { deps, caller, t } = ctx;
      const tpl = await withUserContext(deps.db, caller.userId, (tx) => dmAdminTemplate(tx, id));
      if (!tpl) throw new AiToolError(t('ai.prop.gone'));
      if (tpl.state !== 'draft') {
        throw new AiToolError(t('ai.dm.pub_state', { состояние: stateOf(t, tpl) }));
      }
      const columns = editorColumns(tpl.columns);
      const out = await checkQuery({ ...tpl, columns }, ctx);
      // Состав столбцов черновика — тот, что отвечает база: иначе его ещё не проверяли.
      if (!columns.length || columns.some((c) => !out.res.columns.includes(c.code))) {
        throw new AiToolError(t('err.dm_check_required'));
      }
      return propose(ctx, templatePublishKind, {
        title: t('ai.dm.prop_pub', { название: tpl.name }),
        lines: [
          {
            entity: 'dm_template',
            entityId: tpl.id,
            cells: [`${tpl.name} (${tpl.code})`, whoSees(tpl, t)],
            before: { version: tpl.version },
            after: { mark: { orgId: out.orgId, error: null } },
          },
        ],
        note: checkedText(tpl, out, t),
      });
    }),
});
