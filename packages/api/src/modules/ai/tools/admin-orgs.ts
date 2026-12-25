import { formatDateRu, formatSomWithUnit } from '@buhuchet/domain';
import {
  AdminOrgCard,
  AdminOrgContractorList,
  AdminOrgStaffList,
  OrgActivityList,
  ReportList,
} from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool, type AiToolAnswer } from '../tool';
import {
  dash,
  describeList,
  idArg,
  listQuery,
  moment,
  page,
  searchArg,
  size,
  table,
} from './admin-common';

const PERIODS = { day: 'd', week: 'w', month: 'm', year: 'y' } as const;

/** Организации и их активность (прототип `AIA_TOOLS.orgs`): кто давно не заходил — сверху. */
export const adminOrgsTool = defineAiTool({
  name: 'admin_organizations',
  who: 'admin',
  section: 'orgs',
  title: 'ai.tool.admin_organizations',
  description:
    'Организации платформы и их активность за период: последний вход, действия, сдано отчётов, сколько контрагентов, заблокирована ли. Сверху те, кто дольше не заходил. Код организации для admin_organization — в ссылке строки после `org=`. Вызывай на «какие организации давно не заходили», «кто работает», «найди организацию».',
  input: z.strictObject({
    q: searchArg,
    period: z
      .enum(['day', 'week', 'month', 'year'])
      .default('month')
      .describe('За какой период считать активность: текущие день, неделя, месяц, год'),
    page,
  }),
  describe: (a, t) => `${t(`ai.args.period_${a.period}`)}. ${describeList(a, t)}`,
  async run(a, ctx) {
    const { t } = ctx;
    const list = await ctx.get(OrgActivityList, '/admin/org-activity', {
      ...listQuery({ page: a.page, q: a.q, sort: 'last.asc' }),
      k: PERIODS[a.period],
      off: 0,
    });
    return table(t, list, {
      found: t('ai.adm.orgs_found', { n: list.total }),
      none: t('ai.adm.orgs_none'),
      head: [
        t('orgs.act.col.name'),
        t('orgs.act.col.last'),
        t('orgs.act.col.n'),
        t('orgs.act.col.sub'),
        t('orgs.act.col.cps'),
        t('ai.col.id'),
      ],
      row: (x) => [
        x.active ? x.name : `${x.name} (${t('ai.adm.blocked')})`,
        x.last
          ? `${formatDateRu(x.last.slice(0, 10))} ${x.last.slice(11)}`
          : t('ai.adm.no_activity'),
        String(x.n),
        String(x.sub),
        String(x.cps),
        x.id,
      ],
      links: [{ label: t('ai.link.adm_act'), url: ctx.link('/app/orgs/act') }],
    });
  },
});

/** Карточка организации и её списки — то же, что видно в Админке (решение заказчика 25.12.2026). */
export const adminOrgTool = defineAiTool({
  name: 'admin_organization',
  who: 'admin',
  section: 'orgs',
  title: 'ai.tool.admin_organization',
  description:
    'Одна организация глазами Админки. `part`: card — владелец, сотрудники, контрагенты, отчёты, деньги за месяц; contractors — её контрагенты с ИНН, режимом и тарифом; reports — отчёты со сроками и суммами; staff — сотрудники и последний вход.',
  input: z.strictObject({
    id: idArg('Код организации из admin_organizations'),
    part: z.enum(['card', 'contractors', 'reports', 'staff']).default('card'),
    q: searchArg,
    page,
  }),
  describe: (a, t) =>
    `${t(`ai.args.org_${a.part}`)}${a.part === 'card' ? '' : `. ${describeList(a, t)}`}`,
  async run(a, ctx): Promise<AiToolAnswer> {
    const { t } = ctx;
    const base = `/admin/organizations/${encodeURIComponent(a.id)}`;
    const query = listQuery({ page: a.page, q: a.q });
    const links = [{ label: t('ai.link.adm_orgs'), url: ctx.link('/app/orgs/list') }];
    if (a.part === 'contractors') {
      const list = await ctx.get(AdminOrgContractorList, `${base}/contractors`, query);
      return table(t, list, {
        found: t('ai.adm.cps_found', { n: list.total }),
        none: t('ai.adm.cps_none'),
        head: ['name', 'inn', 'regime', 'resp', 'tariff'].map((k) => t(`ai.col.${k}`)),
        row: (x) => [
          x.name,
          x.inn,
          dash(x.regime),
          dash(x.responsible?.shortName),
          x.tariff ? formatSomWithUnit(x.tariff.amount) : '—',
        ],
        links,
      });
    }
    if (a.part === 'reports') {
      const list = await ctx.get(ReportList, `${base}/reports`, query);
      return table(t, list, {
        found: t('ai.adm.reps_found', { n: list.total }),
        none: t('ai.adm.reps_none'),
        head: ['cp', 'report', 'due', 'status', 'sum'].map((k) => t(`ai.col.${k}`)),
        row: (x) => [
          x.contractor.name,
          `${x.type.shortName}, ${x.periodFull}`,
          formatDateRu(x.dueDate) + (x.overdue ? ` (${t('ai.due.over')})` : ''),
          t(`status.report.${x.status}`),
          x.amount === null ? '—' : formatSomWithUnit(x.amount),
        ],
        links,
      });
    }
    if (a.part === 'staff') {
      const list = await ctx.get(AdminOrgStaffList, `${base}/staff`, query);
      return table(t, list, {
        found: t('ai.adm.staff_found', { n: list.total }),
        none: t('ai.adm.staff_none'),
        head: ['fio', 'login', 'role', 'last_login'].map((k) => t(`ai.col.${k}`)),
        row: (x) => [x.fullName, x.login, x.role, moment(x.lastLoginAt)],
        links,
      });
    }
    const card = await ctx.get(AdminOrgCard, `${base}/card`);
    const s = card.summary;
    const rows: [string, string][] = [
      ['state', card.org.active ? t('ai.adm.works') : t('ai.adm.blocked')],
      ['inn', dash(card.org.inn)],
      ['owner', card.owner ? `${card.owner.fullName}, ${card.owner.login}` : '—'],
      ['head', dash(card.profile.head)],
      ['staff', String(s.staff)],
      ['contractors', String(s.contractors.regular + s.contractors.oneoff)],
      ['open', t('ai.adm.f_open_v', { n: s.reports.open, late: s.reports.overdue })],
      ['tasks', String(s.tasks)],
      ['files', size(s.files.bytes, t)],
      ['logins', String(s.logins30)],
      [
        'fee_month',
        t('ai.adm.f_fee_v', {
          начислено: formatSomWithUnit(card.money.feeMonth.charged),
          оплачено: formatSomWithUnit(card.money.feeMonth.paid),
        }),
      ],
    ];
    return {
      answer: {
        t: card.org.name,
        head: [t('ai.col.what'), t('ai.col.value')],
        rows: rows.map(([k, v]) => [t(`ai.adm.f_${k}`), v]),
      },
      rows: 1,
      links,
    };
  },
});
