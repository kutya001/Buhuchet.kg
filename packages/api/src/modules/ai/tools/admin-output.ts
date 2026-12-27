import { aiContractorsNamed, aiEmployeesNamed, aiOrgName, withUserContext } from '@buhuchet/db';
import {
  AI_PAGE_SIZE,
  DM_TEXT_PARAM_MAX,
  dmOutRows,
  dmShownColumns,
  dmText,
  type DmParamType,
} from '@buhuchet/domain';
import { DmCatalog, type DmTemplateCard } from '@buhuchet/shared';
import { z } from 'zod';
import { takeCardView } from '../../admin/card-guard';
import { adminOutput, withRunSlot, type OutputRun } from '../../datamart/output';
import { withDmPoolSlot } from '../../datamart/run';
import { serverTexts } from '../../l10n/texts';
import { lineRefusal } from '../proposals';
import { AiToolError, defineAiTool, type AiToolAnswer, type AiToolContext } from '../tool';
import { idArg, page, table, visible } from './admin-common';

/*
 * Запуск отчёта «Витрины данных» с ответом в чат (версия 226, решение заказчика 27.12.2026; прототип v226
 * `AIA_TOOLS.dmrun`): тот же запуск, что «Показать» в Админке, — опубликованные шаблоны, «глазами организации»
 * с записью в её историю, журнал запросов. Не названа организация или обязательный параметр — ответ говорит,
 * чего не хватает. Строки отчёта в «Журнал ИИ» не копируются.
 */

type Param = DmTemplateCard['params'][number];

const UUID = z.uuid();

const paramHint = (p: Param, { t }: AiToolContext) =>
  `${p.code}: ${p.name} (${[
    t(`ai.run.type.${p.type.replace(':', '_')}`),
    p.required && !p.value ? t('ai.run.required') : '',
    p.value ? t('ai.run.default', { значение: p.value }) : '',
  ]
    .filter(Boolean)
    .join(', ')})`;

const catalogOf = async (ctx: AiToolContext) =>
  (await ctx.get(DmCatalog, '/admin/dm/output')).items;

export const adminOutputListTool = defineAiTool({
  name: 'admin_datamart_reports',
  who: 'admin',
  section: 'run',
  title: 'ai.tool.admin_datamart_reports',
  description:
    'Готовые отчёты «Витрины данных», которые можно запустить с ответом в чат: код, название, для кого, что показывает, какие параметры нужны. Вызывай перед admin_run_datamart_report, на «какие есть отчёты», «запусти отчёт», «покажи должников».',
  input: z.strictObject({ page }),
  describe: (a, t) => (a.page > 1 ? t('ai.args.page', { n: a.page }) : t('ai.args.all')),
  async run(a, ctx) {
    const { t } = ctx;
    const all = (await catalogOf(ctx)).filter((x) => x.state === 'published');
    const items = all.slice((a.page - 1) * AI_PAGE_SIZE, a.page * AI_PAGE_SIZE);
    return table(
      t,
      { total: all.length, page: a.page, items },
      {
        found: t('ai.run.list', { n: all.length }),
        none: t('ai.dm.none'),
        head: ['tpl_code', 'name', 'for', 'desc', 'params'].map((k) => t(`ai.col.${k}`)),
        row: (x) => [
          x.code,
          x.name,
          t(`dm.tpl.kind.${x.audience}`),
          x.description ?? '—',
          x.params.map((p) => paramHint(p, ctx)).join('; ') || '—',
        ],
        links: [{ label: t('ai.link.adm_dm'), url: ctx.link('/app/dm/tpl') }],
      },
    );
  },
});

/** Контрагент или сотрудник, названный словами: в запрос идёт его код; несколько подходящих — переспросить. */
async function personOf(
  type: DmParamType,
  text: string,
  orgId: string | undefined,
  { deps, caller, t }: AiToolContext,
): Promise<{ id: string; name: string }> {
  // Шаблон Админки идёт по всем организациям: имён без организации не ищем, нужен код.
  if (!orgId) throw new AiToolError(t('ai.run.need_code', { что: text }));
  const find = type === 'list:cp' ? aiContractorsNamed : aiEmployeesNamed;
  const found = await withUserContext(deps.db, caller.userId, (tx) => find(tx, orgId, text));
  if (!found.length) throw new AiToolError(t('ai.run.no_one', { что: text }));
  const same = found.filter((x) => x.name.toLowerCase() === text.toLowerCase());
  const pick = same.length === 1 ? same : found;
  if (pick.length > 1) {
    throw new AiToolError(t('ai.run.many', { что: text, кто: pick.map((x) => x.name).join('; ') }));
  }
  return pick[0]!;
}

const input = z.strictObject({
  code: z.string().trim().min(1).max(100).describe('Код отчёта из admin_datamart_reports'),
  org: idArg(
    'Код организации из admin_organizations; обязателен у отчётов «Для организаций»',
  ).optional(),
  params: z
    .record(z.string().max(60), z.string().trim().max(DM_TEXT_PARAM_MAX))
    .default({})
    .describe(
      'Параметры по кодам: месяц 2026-11, дата 2026-11-30, год 2026, да/нет — true или false, контрагент и сотрудник — именем. Не названные возьмут значение по умолчанию',
    ),
  page,
});

async function run(a: z.output<typeof input>, ctx: AiToolContext): Promise<AiToolAnswer> {
  const { deps, caller, t } = ctx;
  const tpl = (await catalogOf(ctx)).find((x) => x.code === a.code);
  if (!tpl) throw new AiToolError(t('ai.run.unknown'));
  const wanted = tpl.params.map((p) => paramHint(p, ctx)).join('; ');
  const ask = (text: string): AiToolAnswer => ({
    answer: { t: text, ...(wanted && { x: t('ai.run.params', { параметры: wanted }) }) },
    rows: 0,
  });
  const orgId = tpl.audience === 'org' ? a.org : undefined;
  if (tpl.audience === 'org' && !orgId) return ask(t('ai.run.which_org', { отчёт: tpl.name }));
  const orgName = orgId
    ? await withUserContext(deps.db, caller.userId, (tx) => aiOrgName(tx, orgId))
    : null;
  if (orgId && orgName === null) throw new AiToolError(t('ai.adm.orgs_none'));
  const extra = Object.keys(a.params).filter((k) => !tpl.params.some((p) => p.code === k));
  if (extra.length) {
    throw new AiToolError(t('ai.run.extra', { что: extra.join(', '), параметры: wanted || '—' }));
  }

  const params: Record<string, string> = {};
  const shown: string[] = [];
  const missing: string[] = [];
  for (const p of tpl.params) {
    const given = (Object.hasOwn(a.params, p.code) && a.params[p.code]) || p.value;
    if (!given) {
      if (p.required) missing.push(p.name);
      continue;
    }
    const person =
      (p.type === 'list:cp' || p.type === 'list:emp') && !UUID.safeParse(given).success
        ? await personOf(p.type, given, orgId, ctx)
        : null;
    params[p.code] = person?.id ?? given;
    shown.push(`${p.name}: ${person?.name ?? given}`);
  }
  if (missing.length) return ask(t('ai.run.missing', { что: missing.join(', ') }));

  const texts = await serverTexts(deps);
  const { out }: OutputRun = await withDmPoolSlot(deps, texts, () =>
    withRunSlot(deps, caller.userId, texts, () =>
      adminOutput(
        deps,
        { adminId: caller.userId, guard: () => takeCardView(deps, caller.userId), via: 'ai' },
        { code: tpl.code, params, ...(orgId && { orgId }) },
        { poolHeld: true },
      ),
    ),
  );
  if (!out.ok) {
    if (out.outcome === 'bad_param') {
      const { param, why } = out;
      const name = tpl.params.find((p) => p.code === param)?.name ?? param;
      const key = why === 'range' ? `${param.startsWith('month') ? 'month' : 'date'}_order` : why;
      throw new AiToolError(`${name}: ${t(`dm.par.err.${key}`)}. ${wanted}`);
    }
    throw new AiToolError(
      out.outcome === 'timeout'
        ? t('err.dm_timeout')
        : `${t('err.dm_template_broken')} ${visible(ctx)(out.adminDetail ?? '')}`,
    );
  }

  const cols = dmShownColumns(out.columns);
  const rows = dmOutRows(out.columns, out.rows);
  const yesNo = { yes: t('dm.out.yes'), no: t('dm.out.no') };
  const totals = cols.flatMap(({ col, index }) =>
    col.total && (col.type === 'num' || col.type === 'money')
      ? [
          `${col.name}: ${dmText(
            col.type,
            rows.reduce((sum, r) => sum + (Number(r.v[index]) || 0), 0),
            yesNo,
          )}`,
        ]
      : [],
  );
  const what = [tpl.name, orgName, ...shown].filter(Boolean).join(', ');
  const see = visible(ctx);
  const query = new URLSearchParams({ tpl: tpl.code, ...(orgId && { org: orgId }) });
  for (const [k, v] of Object.entries(params)) query.set(`p.${k}`, v);
  const answer = table(
    t,
    {
      total: rows.length,
      page: a.page,
      items: rows.slice((a.page - 1) * AI_PAGE_SIZE, a.page * AI_PAGE_SIZE),
    },
    {
      found: [
        `${what}. ${t('ai.run.rows', { n: rows.length })}`,
        out.more ? t('ai.run.more') : '',
        totals.length ? t('ai.run.totals', { итоги: totals.join('; ') }) : '',
      ]
        .filter(Boolean)
        .join(' '),
      none: `${what}. ${t('ai.run.none')}`,
      note: t('ai.adm.data_note'),
      head: cols.map(({ col }) => col.name),
      row: (r) =>
        cols.map(({ col, index }) => {
          const text = dmText(col.type, r.v[index] ?? null, yesNo);
          // Сумма похожа на номер: скрываем только в тексте.
          return col.type === 'text' ? see(text) : text;
        }),
      links: [{ label: t('ai.link.adm_output'), url: ctx.link(`/app/dm/out?${query.toString()}`) }],
    },
  );
  return { ...answer, logged: { t: `${what}. ${t('ai.run.logged', { n: rows.length })}` } };
}

export const adminRunOutputTool = defineAiTool({
  name: 'admin_run_datamart_report',
  who: 'admin',
  section: 'run',
  title: 'ai.tool.admin_run_datamart_report',
  description:
    'Запустить отчёт «Витрины данных» и получить готовую таблицу: по 50 строк, итоги по всему отчёту и ссылка на сайт, где его выгружают в Excel. Не знаешь организацию или обязательный параметр — спроси у администратора, не угадывай. Ничего не меняет; просмотр отчёта организации пишется в её историю.',
  input,
  describe: (a, t) =>
    [
      a.code,
      a.org ? t('ai.args.org_one') : '',
      ...Object.entries(a.params).map(([k, v]) => `${k}: ${v}`),
      a.page > 1 ? t('ai.args.page', { n: a.page }) : '',
    ]
      .filter(Boolean)
      .join(', '),
  async run(a, ctx) {
    try {
      return await run(a, ctx);
    } catch (err) {
      if (err instanceof AiToolError) throw err;
      // «Предыдущий запрос ещё идёт», «Слишком много открытий карточек» — словами.
      throw new AiToolError((await lineRefusal(err, ctx.t)).why);
    }
  },
});
