import {
  aiOrgName,
  aiReportMonths,
  aiUserContacts,
  listAiOrgs,
  withUserContext,
} from '@buhuchet/db';
import {
  addMonths,
  AI_PAGE_SIZE,
  aiAdminAccessOf,
  FEATURES,
  formatDateRu,
  formatSomWithUnit,
  daysInMonth,
  monthLabel,
} from '@buhuchet/domain';
import {
  AdminOrgCard,
  AdminOrgContractorList,
  AdminOrgFiles,
  AdminOrgReport,
  AdminOrgStaffList,
  AdminSubscriptionCard,
  ReportList,
} from '@buhuchet/shared';
import { z } from 'zod';
import {
  AiRefusal,
  AiToolError,
  defineAiTool,
  type AiToolAnswer,
  type AiToolContext,
  type Tr,
} from '../tool';
import {
  contact,
  dash,
  describeList,
  idArg,
  listQuery,
  moment,
  page,
  searchArg,
  seesContacts,
  size,
  table,
  visible,
} from './admin-common';
import { HISTORY_ROWS, historyRow } from './admin-history';

const monthArg = z
  .string()
  .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
  .optional();

/** Организации (прототип `AIA_TOOLS.orgs`): кто давно не заходил — сверху, ни разу не заходившие — первыми. */
export const adminOrgsTool = defineAiTool({
  name: 'admin_organizations',
  who: 'admin',
  section: 'orgs',
  title: 'ai.tool.admin_organizations',
  description:
    'Организации платформы: сколько контрагентов, когда кто-нибудь из сотрудников входил в последний раз, действия и сданные отчёты за текущий месяц, заблокирована ли. Сверху те, где дольше всех не заходили. В последнем столбце — код организации для admin_organization. Вызывай на «какие организации давно не заходили», «кто работает», «найди организацию».',
  input: z.strictObject({ q: searchArg, page }),
  describe: describeList,
  async run(a, ctx) {
    const { t, today } = ctx;
    const list = await withUserContext(ctx.deps.db, ctx.caller.userId, (tx) =>
      listAiOrgs(tx, {
        q: a.q,
        limit: AI_PAGE_SIZE,
        offset: (a.page - 1) * AI_PAGE_SIZE,
        from: `${today.slice(0, 7)}-01`,
        to: today,
      }),
    );
    return table(
      t,
      { ...list, page: a.page },
      {
        found: t('ai.adm.orgs_found', { n: list.total }),
        none: t('ai.adm.orgs_none'),
        note: t('ai.adm.data_note'),
        head: ['org', 'cps', 'last_login', 'actions', 'submitted', 'id'].map((k) =>
          t(`ai.col.${k}`),
        ),
        row: (x) => [
          x.active ? x.name : `${x.name} (${t('ai.adm.blocked')})`,
          String(x.contractors),
          x.lastLoginAt ? moment(x.lastLoginAt.toISOString()) : t('ai.adm.no_activity'),
          String(x.actions),
          String(x.submitted),
          x.id,
        ],
        links: [{ label: t('ai.link.adm_act'), url: ctx.link('/app/orgs/act') }],
      },
    );
  },
});

/** Вкладки карточки организации в Админке. */
const PARTS = [
  'card',
  'contractors',
  'reports',
  'staff',
  'money',
  'settings',
  'files',
  'subscription',
  'history',
] as const;
type Part = (typeof PARTS)[number];
/** Вкладки-списки: у них есть поиск и страницы. */
const LISTS: ReadonlySet<Part> = new Set(['contractors', 'reports', 'staff']);

type Row = [string, string];
const yes = (v: boolean, t: Tr) => t(v ? 'ai.adm.yes' : 'ai.adm.no');
const money = (v: { charged: number; paid: number }, t: Tr) =>
  t('ai.adm.f_fee_v', {
    начислено: formatSomWithUnit(v.charged),
    оплачено: formatSomWithUnit(v.paid),
  });

/** «Сводка» и «Основное». */
function summaryRows(card: AdminOrgCard, ctx: AiToolContext): Row[] {
  const { t } = ctx;
  const { org, profile, summary: s } = card;
  const f = (k: string, v: string): Row => [t(`ai.adm.f_${k}`), v];
  return [
    f(
      'state',
      org.active
        ? t('ai.adm.works')
        : org.blockedReason
          ? t('orgs.card.blocked_reason', { reason: visible(ctx)(org.blockedReason) })
          : t('ai.adm.blocked'),
    ),
    f('created', [moment(org.audit.createdAt), org.audit.createdBy].filter(Boolean).join(', ')),
    f('inn', dash(org.inn)),
    f('form', profile.legalForm ? t(`org.form.${profile.legalForm}`) : '—'),
    f('owner', card.owner ? `${card.owner.fullName}, ${card.owner.login}` : '—'),
    f('head', dash(profile.head)),
    f('okpo', dash(profile.okpo)),
    f('phone', contact(ctx, profile.phone)),
    f('email', contact(ctx, profile.email)),
    f('address', dash(profile.address)),
    f('accounts', visible(ctx)(dash(profile.accounts.join('; ')))),
    f('staff', t('ai.adm.f_staff_v', { n: s.staff, blocked: s.staffBlocked })),
    f('contractors', String(s.contractors.regular + s.contractors.oneoff)),
    f(
      'contractors_more',
      t('ai.adm.f_contractors_v', {
        разовых: s.contractors.oneoff,
        пауза: s.contractors.paused,
        архив: s.contractors.archived,
      }),
    ),
    f('open', t('ai.adm.f_open_v', { n: s.reports.open, late: s.reports.overdue })),
    f('tasks', String(s.tasks)),
    f('files', `${s.files.count}, ${size(s.files.bytes, t)}`),
    f('telegram', String(s.telegram)),
    f('logins', String(s.logins30)),
    f('fee_month', money(card.money.feeMonth, t)),
    ...(card.lead ? [f('lead', `${card.lead.title}, ${moment(card.lead.at)}`)] : []),
    ...(card.leadFiles.length
      ? [f('lead_files', visible(ctx)(card.leadFiles.map((x) => x.name).join(', ')))]
      : []),
    ...card.blocks.slice(0, HISTORY_ROWS).map((h): Row => {
      const [at, who, what] = historyRow(h, ctx);
      return [t('orgs.card.blocks'), `${at}, ${who}: ${what}`];
    }),
  ];
}

const moneyRows = (card: AdminOrgCard, t: Tr): Row[] => [
  [t('ai.adm.f_fee_month'), money(card.money.feeMonth, t)],
  [t('ai.adm.f_fee_year'), money(card.money.feeYear, t)],
  ...card.money.taxes.map((x): Row => [
    t('ai.adm.f_taxes', { месяц: monthLabel(x.month) }),
    money({ charged: x.sum, paid: x.paid }, t),
  ]),
];

function settingsRows(card: AdminOrgCard, t: Tr): Row[] {
  const s = card.settings;
  if (!s) return [];
  const f = (k: string, v: string): Row => [t(`orgs.card.set.${k}`), v];
  return [
    f('report_confirm', yes(s.reportConfirm, t)),
    f('wait_days', t('orgs.card.set.wait_days_value', { n: s.confirmWaitDays })),
    f('task_confirm', yes(s.taskConfirm, t)),
    f('pay_first', yes(s.payBeforeSubmit, t)),
    ...FEATURES.map((x): Row => [t(`org.feature.${x}`), yes(s.features[x] ?? false, t)]),
    [t('orgs.card.set.types', { n: s.reportTypes.length }), dash(s.reportTypes.join(', '))],
    ...s.roles.map((r): Row => [
      t('ai.adm.f_role', { роль: r.name }),
      t('ai.adm.f_role_v', { прав: r.permissions, сотрудников: r.employees }),
    ]),
    f('remind', s.remindDays.join(', ') || '0'),
    f('hour', s.digestTime),
    f('overdue_repeat', yes(s.overdueRepeat, t)),
  ];
}

/** «Подписка»: срок, пакет, память и чеки. Подтвердить оплату ИИ не может. */
function subscriptionRows(card: AdminSubscriptionCard, t: Tr): Row[] {
  const f = (k: string, v: string): Row => [t(`ai.adm.s_${k}`), v];
  const { sub } = card;
  return [
    f('status', t(`subs.st.${card.status}`)),
    ...(sub
      ? [
          f('plan', sub.free ? t('subs.kind.free') : sub.planName),
          f('till', formatDateRu(sub.paidUntil)),
          f('seats', t('ai.adm.s_seats_v', { занято: card.seatsUsed, всего: sub.seats })),
        ]
      : []),
    f(
      'memory',
      card.bytesLimit === null
        ? size(card.bytesUsed, t)
        : t('ai.adm.s_memory_v', {
            занято: size(card.bytesUsed, t),
            всего: size(card.bytesLimit, t),
          }),
    ),
    ...(card.renew ? [f('renew', formatSomWithUnit(card.renew.total))] : []),
    ...card.payments
      .slice(0, HISTORY_ROWS)
      .map((p): Row => [
        t('ai.adm.s_pay', { когда: moment(p.createdAt) }),
        `${p.planName}, ${formatSomWithUnit(p.amount)}, ${t(`subs.pay.${p.status}`)}`,
      ]),
  ];
}

/** Файлы списком: без ссылок, содержимое ИИ не получает. */
function fileRows(card: AdminOrgCard, files: AdminOrgFiles, t: Tr): Row[] {
  return [
    [
      t('ai.adm.s_memory'),
      files.limitBytes === null
        ? size(files.usedBytes, t)
        : t('ai.adm.s_memory_v', {
            занято: size(files.usedBytes, t),
            всего: size(files.limitBytes, t),
          }),
    ],
    ...card.files.recent.map((x): Row => [
      x.name,
      [moment(x.at), x.contractor, x.by, size(x.bytes, t)].filter(Boolean).join(', '),
    ]),
  ];
}

/** Карточка организации и её списки — то же, что видно в Админке (решение заказчика 25.12.2026). */
export const adminOrgTool = defineAiTool({
  name: 'admin_organization',
  who: 'admin',
  section: 'orgs',
  title: 'ai.tool.admin_organization',
  description:
    'Одна организация глазами Админки. `part` — вкладка карточки: card — сводка и основное: ИНН, ОКПО, владелец, телефон, почта, адрес, счета; contractors — её контрагенты с ИНН, режимом и тарифом; reports — отчёты со сроками и суммами (код отчёта — для admin_report); staff — сотрудники, телефон, Telegram и последний вход; money — плата за обслуживание и налоги клиентов; settings — включённые модули, правила, роли; files — занятая память и последние файлы списком, без содержимого; subscription — срок, пакет, чеки; history — кто и что менял. Паролей и ключей в ответах нет.',
  input: z.strictObject({
    id: idArg('Код организации из admin_organizations'),
    part: z.enum(PARTS).default('card'),
    q: searchArg,
    page,
  }),
  describe: (a, t) =>
    `${t(`ai.args.org_${a.part}`)}${LISTS.has(a.part) ? `. ${describeList(a, t)}` : ''}`,
  async run(a, ctx): Promise<AiToolAnswer> {
    const { t } = ctx;
    const id = encodeURIComponent(a.id);
    const base = `/admin/organizations/${id}`;
    const query = listQuery({ page: a.page, q: a.q });
    const links = [
      { label: t('ai.link.adm_org'), url: ctx.link(`/app/orgs/list#orgs/${id}`) },
      { label: t('ai.link.adm_orgs'), url: ctx.link('/app/orgs/list') },
    ];
    if (a.part === 'contractors') {
      const list = await ctx.get(AdminOrgContractorList, `${base}/contractors`, query);
      return table(t, list, {
        found: t('ai.adm.cps_found', { n: list.total }),
        none: t('ai.adm.cps_none'),
        note: t('ai.adm.data_note'),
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
        note: t('ai.adm.data_note'),
        head: ['cp', 'report', 'due', 'status', 'sum', 'id'].map((k) => t(`ai.col.${k}`)),
        row: (x) => [
          x.contractor.name,
          `${x.type.shortName}, ${x.periodFull}`,
          formatDateRu(x.dueDate) + (x.overdue ? ` (${t('ai.due.over')})` : ''),
          t(`status.report.${x.status}`),
          x.amount === null ? '—' : formatSomWithUnit(x.amount),
          x.id,
        ],
        links,
      });
    }
    if (a.part === 'staff') {
      const list = await ctx.get(AdminOrgStaffList, `${base}/staff`, query);
      const users = list.items.map((x) => ({ id: x.userId, orgId: a.id }));
      const contacts = seesContacts(ctx)
        ? await withUserContext(ctx.deps.db, ctx.caller.userId, (tx) => aiUserContacts(tx, users))
        : null;
      const answer = table(t, list, {
        found: t('ai.adm.staff_found', { n: list.total }),
        none: t('ai.adm.staff_none'),
        note: t('ai.adm.data_note'),
        head: ['fio', 'login', 'role', 'phone', 'last_login', 'telegram'].map((k) =>
          t(`ai.col.${k}`),
        ),
        row: (x) => [
          x.fullName,
          x.login,
          x.role,
          contacts ? dash(contacts.get(x.userId)?.phone) : t('ai.hidden'),
          moment(x.lastLoginAt),
          x.telegram ? contacts?.get(x.userId)?.telegram || t('ai.adm.tg_yes') : t('ai.adm.tg_no'),
        ],
        links,
      });
      return { ...answer, secrets: [...(contacts?.values() ?? [])].map((x) => x.telegram ?? '') };
    }
    const card = await ctx.get(AdminOrgCard, `${base}/card`);
    const title = `${card.org.name}. ${t(`ai.args.org_${a.part}`)}.`;
    if (a.part === 'history') {
      // Раздел «Подписки» закрыт — перемены подписки не читаются и здесь.
      const subs = aiAdminAccessOf(ctx.caller.platformAccess, 'subs').read;
      const rows = card.history
        .filter((h) => subs || h.entity !== 'subscription')
        .slice(0, HISTORY_ROWS)
        .map((h) => historyRow(h, ctx));
      return {
        answer: {
          t: title,
          head: ['when', 'who', 'what'].map((k) => t(`ai.col.${k}`)),
          rows,
          x: t('ai.adm.data_note'),
        },
        rows: rows.length,
        links,
      };
    }
    // Подписка — свой раздел доступов: закрыт он, закрыта и эта вкладка.
    if (a.part === 'subscription' && !aiAdminAccessOf(ctx.caller.platformAccess, 'subs').read) {
      throw new AiRefusal(t('ai.stop.adm_closed', { раздел: t('ai.adm.subs') }));
    }
    const rows =
      a.part === 'money'
        ? moneyRows(card, t)
        : a.part === 'settings'
          ? settingsRows(card, t)
          : a.part === 'files'
            ? fileRows(card, await ctx.get(AdminOrgFiles, `${base}/files`), t)
            : a.part === 'subscription'
              ? subscriptionRows(
                  await ctx.get(AdminSubscriptionCard, `/admin/subscriptions/${id}`),
                  t,
                )
              : summaryRows(card, ctx);
    return {
      answer: {
        t: title,
        head: [t('ai.col.what'), t('ai.col.value')],
        rows,
        x: t('ai.adm.data_note'),
      },
      rows: 1,
      links,
    };
  },
});

/** Месяцев в своде отчётов: нынешний и пять до него (прототип v224 `AIA_TOOLS.repm`). */
const MONTHS = 6;

export const adminReportMonthsTool = defineAiTool({
  name: 'admin_report_months',
  who: 'admin',
  section: 'orgs',
  title: 'ai.tool.admin_report_months',
  description:
    'Свод отчётов по месяцам срока сдачи: всего, сдано, просрочено, без суммы. Без `org` — по всем организациям. Без `from` и `to` — последние шесть месяцев. Вызывай на «сколько отчётов сдано и просрочено по месяцам».',
  input: z.strictObject({
    org: idArg('Код организации из admin_organizations; нет — все организации').optional(),
    from: monthArg.describe('С какого месяца, ГГГГ-ММ'),
    to: monthArg.describe('По какой месяц, ГГГГ-ММ'),
  }),
  describe: (a, t) =>
    [
      t(a.org ? 'ai.args.org_one' : 'ai.args.org_every'),
      a.from || a.to ? t('ai.args.months', { с: a.from ?? '…', по: a.to ?? '…' }) : '',
    ]
      .filter(Boolean)
      .join('. '),
  async run(a, ctx) {
    const { t, today } = ctx;
    const to = a.to ?? today.slice(0, 7);
    const from = a.from ?? addMonths(to, 1 - MONTHS);
    if (from > to || from < addMonths(to, -23)) throw new AiToolError(t('ai.adm.months_range'));
    const { rows, org } = await withUserContext(ctx.deps.db, ctx.caller.userId, async (tx) => ({
      org: a.org ? await aiOrgName(tx, a.org) : t('ai.args.org_every'),
      rows: await aiReportMonths(tx, {
        orgId: a.org ?? null,
        from: `${from}-01`,
        to: `${to}-${daysInMonth(to)}`,
        today,
      }),
    }));
    if (org === null) throw new AiToolError(t('ai.adm.orgs_none'));
    return {
      answer: {
        t: rows.length
          ? t('ai.adm.months_found', { организация: org })
          : t('ai.adm.months_none', { организация: org }),
        head: ['month', 'total', 'done', 'late_n', 'no_sum'].map((k) => t(`ai.col.${k}`)),
        rows: rows.map((r) => [
          monthLabel(r.month),
          String(r.total),
          String(r.done),
          String(r.overdue),
          String(r.noSum),
        ]),
      },
      rows: rows.length,
      links: [{ label: t('ai.link.adm_orgs'), url: ctx.link('/app/orgs/list') }],
    };
  },
});

export const adminReportTool = defineAiTool({
  name: 'admin_report',
  who: 'admin',
  section: 'orgs',
  title: 'ai.tool.admin_report',
  description:
    'Один отчёт организации целиком: контрагент, период, срок, статус, сумма и оплата, ответственный, файлы списком, история статусов. Коды организации и отчёта бери из admin_organization, part=reports.',
  input: z.strictObject({
    org: idArg('Код организации из admin_organizations'),
    id: idArg('Код отчёта из admin_organization, part=reports'),
  }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run(a, ctx) {
    const { t } = ctx;
    const org = encodeURIComponent(a.org);
    const r = await ctx.get(
      AdminOrgReport,
      `/admin/organizations/${org}/reports/${encodeURIComponent(a.id)}`,
    );
    const f = (k: string, v: string): Row => [t(`ai.col.${k}`), v];
    const rows: Row[] = [
      f('cp', `${r.contractor.name}, ${t('ai.adm.f_inn')} ${r.contractor.inn}`),
      f('report', `${r.type.name}, ${r.periodFull}`),
      f('due', formatDateRu(r.dueDate) + (r.overdue ? ` (${t('ai.due.over')})` : '')),
      f('status', t(`status.report.${r.status}`)),
      ...(r.submittedOn ? [f('submitted_on', formatDateRu(r.submittedOn))] : []),
      f(
        'sum',
        r.act === 'sub'
          ? t('ai.adm.no_sum')
          : r.amount === null
            ? t('ai.adm.sum_empty')
            : formatSomWithUnit(r.amount),
      ),
      ...(r.amount === null
        ? []
        : [
            f('paid', formatSomWithUnit(r.paid)),
            f('pay_due', r.payDue ? formatDateRu(r.payDue) : '—'),
          ]),
      f('resp', dash(r.responsible?.shortName)),
      f(
        'files',
        r.files.length ? r.files.map((x) => `${x.name} (${size(x.bytes, t)})`).join(', ') : '0',
      ),
      ...r.statusHistory
        .slice(-HISTORY_ROWS)
        .map((h): Row => [
          moment(h.at),
          [
            `${h.from ? `${t(`status.report.${h.from}`)} → ` : ''}${t(`status.report.${h.to}`)}`,
            h.actor,
            h.reason && visible(ctx)(h.reason),
          ]
            .filter(Boolean)
            .join(', '),
        ]),
    ];
    return {
      answer: {
        t: `${r.type.shortName}, ${r.contractor.name}.`,
        head: [t('ai.col.what'), t('ai.col.value')],
        rows,
        x: t('ai.adm.data_note'),
      },
      rows: 1,
      links: [{ label: t('ai.link.adm_org'), url: ctx.link(`/app/orgs/list#orgs/${org}`) }],
    };
  },
});
