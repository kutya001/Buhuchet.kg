import { AI_USER_FILTERS, aiUserContacts, listAiUsers, withUserContext } from '@buhuchet/db';
import {
  AI_PAGE_SIZE,
  formatDateRu,
  journalKindKey,
  periodLabel,
  type ReportPeriod,
} from '@buhuchet/domain';
import { AdminUserCard } from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool, type AiToolContext } from '../tool';
import {
  contact,
  dash,
  describeList,
  idArg,
  moment,
  page,
  searchArg,
  seesContacts,
  table,
  visible,
} from './admin-common';
import { HISTORY_ROWS, historyRow } from './admin-history';

/*
 * Учётные записи для ИИ администратора (версия 224, П6; прототип v224 `AIA_TOOLS.users`, `AIA_TOOLS.user`): только
 * чтение, всё, что видно в карточке (версия 226). Телефон и имя в Telegram — по выключателю «Телефоны и почта»; паролей,
 * кодов и сеансовых ключей в ответах нет.
 */

export const adminUsersTool = defineAiTool({
  name: 'admin_users',
  who: 'admin',
  section: 'users',
  title: 'ai.tool.admin_users',
  description:
    'Учётные записи сотрудников всех организаций: логин, организация, роль, телефон, последний вход, Telegram, заблокирована ли. `filter`: no_telegram — без Telegram, blocked — заблокированные. В последнем столбце — код для admin_user. Изменить учётную запись через ИИ нельзя, паролей в ответе нет.',
  input: z.strictObject({
    q: searchArg.describe('Часть ФИО, логина или названия организации'),
    org: idArg('Код организации из admin_organizations').optional(),
    filter: z.enum(AI_USER_FILTERS).default('all'),
    page,
  }),
  describe: (a, t) => `${t(`ai.args.users_${a.filter}`)}. ${describeList(a, t)}`,
  async run(a, ctx) {
    const { t } = ctx;
    const { list, contacts } = await withUserContext(ctx.deps.db, ctx.caller.userId, async (tx) => {
      const list = await listAiUsers(tx, {
        q: a.q,
        orgId: a.org,
        filter: a.filter,
        limit: AI_PAGE_SIZE,
        offset: (a.page - 1) * AI_PAGE_SIZE,
      });
      const contacts = seesContacts(ctx) ? await aiUserContacts(tx, list.items) : null;
      return { list, contacts };
    });
    const answer = table(
      t,
      { ...list, page: a.page },
      {
        found: t('ai.adm.users_found', { n: list.total }),
        none: t('ai.adm.users_none'),
        note: t('ai.adm.data_note'),
        head: [
          'fio',
          'login',
          'org',
          'role',
          'phone',
          'last_login',
          'telegram',
          'status',
          'id',
        ].map((k) => t(`ai.col.${k}`)),
        row: (x) => [
          x.fullName,
          x.login,
          x.orgName,
          x.role,
          contacts ? dash(contacts.get(x.id)?.phone) : t('ai.hidden'),
          x.lastLoginAt ? moment(x.lastLoginAt.toISOString()) : t('ai.adm.no_activity'),
          x.telegram ? contacts?.get(x.id)?.telegram || t('ai.adm.tg_yes') : t('ai.adm.tg_no'),
          t(
            x.status === 'active'
              ? 'accounts.card.state.active'
              : `accounts.card.state.${x.status === 'blocked' ? 'blocked_admin' : 'blocked_owner'}`,
          ),
          x.id,
        ],
        links: [{ label: t('ai.link.adm_users'), url: ctx.link('/app/accounts') }],
      },
    );
    return { ...answer, secrets: [...(contacts?.values() ?? [])].map((x) => x.telegram ?? '') };
  },
});

const SESSIONS = 10;

/** Списки карточки: в ней самой — только сколько, строки — по `list`. */
const LISTS = [
  'contractors',
  'due',
  'inWork',
  'overdue',
  'done',
  'tasks',
  'kpi',
  'articles',
  'videos',
  'messages',
] as const;
type ListName = (typeof LISTS)[number];
/** Подпись списка — та же, что у числа в карточке. */
const LIST_LABEL: Readonly<Record<ListName, string>> = {
  contractors: 'w_contractors',
  due: 'w_due',
  inWork: 'w_inwork',
  overdue: 'w_overdue',
  done: 'w_done',
  tasks: 'w_tasks',
  kpi: 'w_kpi',
  articles: 'f_articles',
  videos: 'f_videos',
  messages: 'f_messages',
};

/** Строки одного списка карточки: столбцы экрана, до 50 на страницу; карточка держит первые 200. */
function listRows(card: AdminUserCard, name: ListName, { t }: AiToolContext) {
  const { work, kb, telegram } = card;
  const none = { count: 0, rows: [] };
  switch (name) {
    case 'contractors': {
      const { count, rows } = work?.contractors ?? none;
      const row = (r: (typeof rows)[number]) => [
        r.name,
        dash(r.inn),
        dash(r.regime),
        t(`status.service.${r.serviceStatus}`),
      ];
      return { count, head: ['name', 'inn', 'regime', 'status'], rows: rows.map(row) };
    }
    case 'tasks': {
      const { count, rows } = work?.tasks ?? none;
      const row = (r: (typeof rows)[number]) => [
        r.title,
        dash(r.contractor),
        r.dueDate ? formatDateRu(r.dueDate) : '—',
        t(`status.task.${r.status}`),
      ];
      return { count, head: ['task', 'cp', 'due', 'status'], rows: rows.map(row) };
    }
    case 'kpi': {
      const { count, rows } = work?.kpi ?? none;
      const row = (r: (typeof rows)[number]) => [r.contractor, r.indicator, r.value, moment(r.at)];
      return { count, head: ['cp', 'indicator', 'value', 'when'], rows: rows.map(row) };
    }
    case 'articles': {
      const { count, rows } = kb?.articles ?? none;
      const row = (r: (typeof rows)[number]) => [r.title, r.section, moment(r.readAt)];
      return { count, head: ['name', 'section', 'when'], rows: rows.map(row) };
    }
    case 'videos': {
      const { count, rows } = kb?.videos ?? none;
      const row = (r: (typeof rows)[number]) => [
        r.title,
        `${r.pct} %`,
        t(`video.view.${r.status}`),
        moment(r.lastAt),
      ];
      return { count, head: ['name', 'watched', 'status', 'when'], rows: rows.map(row) };
    }
    case 'messages': {
      const { count, rows } = telegram ?? none;
      const row = (r: (typeof rows)[number]) => [
        moment(r.at),
        t(journalKindKey(r.kind)),
        t(`tgadm.st.${r.status}`),
        dash(r.error),
      ];
      return { count, head: ['when', 'kind', 'status', 'error'], rows: rows.map(row) };
    }
    default: {
      const { count, rows } = work?.[name] ?? none;
      const row = (r: (typeof rows)[number]) => [
        r.contractor,
        r.type,
        periodLabel(
          { period: r.period as ReportPeriod, start: r.periodStart, event: r.eventDate },
          t,
        ),
        formatDateRu(r.dueDate),
        t(`status.report.${r.status}`),
      ];
      return { count, head: ['cp', 'report', 'period', 'due', 'status'], rows: rows.map(row) };
    }
  }
}

export const adminUserTool = defineAiTool({
  name: 'admin_user',
  who: 'admin',
  section: 'users',
  title: 'ai.tool.admin_user',
  description:
    'Карточка одной учётной записи: логин, телефон, организация, роль и её права, состояние, Telegram, что у сотрудника в работе, входы, обучение, сообщения бота, история. `list` — строки одного списка: его контрагенты, отчёты к сдаче (due), в работе (inWork), просроченные, сданные, задачи, показатели, статьи, видео, сообщения бота. Паролей и кодов нет. Каждое открытие видно в истории этой записи.',
  input: z.strictObject({
    id: idArg('Код учётной записи из admin_users'),
    list: z.enum(LISTS).optional(),
    page,
  }),
  describe: (a, t) =>
    [
      t('ai.args.id', { код: a.id }),
      a.list ? t(`ai.adm.${LIST_LABEL[a.list]}`) : '',
      a.page > 1 ? t('ai.args.page', { n: a.page }) : '',
    ]
      .filter(Boolean)
      .join('. '),
  async run({ id, list, page: at }, ctx) {
    const { t } = ctx;
    const card = await ctx.get(AdminUserCard, `/admin/users/${encodeURIComponent(id)}/card`);
    const { user, employee, work, sessions, kb, telegram } = card;
    const links = [
      {
        label: t('ai.link.adm_user'),
        url: ctx.link(`/app/accounts#accounts/${encodeURIComponent(user.login)}`),
      },
    ];
    if (list) {
      const { count, head, rows } = listRows(card, list, ctx);
      const items = rows.slice((at - 1) * AI_PAGE_SIZE, at * AI_PAGE_SIZE);
      const label = t(`ai.adm.${LIST_LABEL[list]}`);
      return table(
        t,
        { total: rows.length, page: at, items },
        {
          found:
            `${user.fullName}. ${label}: ${count}.` +
            (count > rows.length ? ` ${t('ai.adm.first_n', { n: rows.length })}` : ''),
          none: `${user.fullName}. ${label}: 0.`,
          note: t('ai.adm.data_note'),
          head: head.map((k) => t(`ai.col.${k}`)),
          row: (r) => r.map(visible(ctx)),
          links,
        },
      );
    }
    const rows: [string, string, string][] = [];
    const add = (tab: string, field: string, value: string) =>
      rows.push([t(`ai.adm.tab_${tab}`), field, value]);
    const main = (k: string, v: string) => add('main', t(`ai.adm.f_${k}`), v);
    main('org', dash(user.orgName));
    main('login', user.login);
    main('role_name', dash(user.role));
    const own = (k: string, v: string) => add('main', t(`accounts.card.main.${k}`), v);
    if (employee) own('short', employee.shortName);
    const kind = user.isPlatformAdmin ? 'admin' : employee?.isOwner ? 'owner' : 'employee';
    own('kind', t(`accounts.card.main.kind.${kind}`));
    main(
      'state',
      card.states
        .map((s) => t(`accounts.card.state.${s}`, { n: employee?.loginFailuresMax ?? 0 }))
        .join(', '),
    );
    main(
      'created',
      [moment(user.audit.createdAt), user.audit.createdBy].filter(Boolean).join(', '),
    );
    main('last_login', user.lastLoginAt ? moment(user.lastLoginAt) : t('ai.adm.no_activity'));
    if (employee) {
      own(
        'failures',
        t('accounts.card.main.failures_value', {
          n: employee.loginFailures,
          max: employee.loginFailuresMax,
        }),
      );
      main('phone', contact(ctx, employee.phoneText));
      main(
        'telegram',
        employee.telegram
          ? `${contact(ctx, employee.telegram.name)}, ${t('ai.adm.tg_since', { когда: moment(employee.telegram.linkedAt) })}`
          : t('ai.adm.tg_no'),
      );
      for (const g of employee.roleGroups) {
        const scope = g.scope ? ` (${t(`accounts.card.scope.${g.scope}`)})` : '';
        add('rights', t(`roles.group.${g.group}`) + scope, g.permissions.join(', '));
      }
    }
    if (work) {
      for (const k of [
        'contractors',
        'due',
        'inWork',
        'overdue',
        'done',
        'tasks',
        'kpi',
      ] as const) {
        add('work', t(`ai.adm.w_${k.toLowerCase()}`), String(work[k].count));
      }
    }
    add(
      'sessions',
      t('ai.adm.f_sessions'),
      t('ai.adm.sessions_v', { открыто: sessions.open, всего: sessions.total }),
    );
    for (const s of sessions.rows.slice(0, SESSIONS)) {
      const state = s.open
        ? t('ai.adm.session_open')
        : t(`accounts.card.ses.reason.${s.endReason ?? 'closed'}`);
      add('sessions', moment(s.startedAt), [s.device, state].filter(Boolean).join(', '));
    }
    if (kb) {
      const p = kb.progress;
      if (p) {
        const level = p.levels[p.level]?.name ?? '—';
        add('kb', t('ai.adm.f_level'), t('ai.adm.level_v', { уровень: level, процент: p.pct }));
      }
      add('kb', t('ai.adm.f_articles'), String(kb.articles.count));
      add('kb', t('ai.adm.f_videos'), String(kb.videos.count));
    }
    if (telegram) {
      const failed = telegram.rows.filter((m) => m.status === 'error').length;
      add('telegram', t('ai.adm.f_messages'), String(telegram.count));
      add('telegram', t('ai.adm.f_failed'), String(failed));
    }
    for (const h of card.history.slice(0, HISTORY_ROWS)) {
      const [at, who, what] = historyRow(h, ctx);
      add('history', at, `${who}: ${what}`);
    }
    return {
      answer: {
        t: t('ai.adm.user_card', { кто: user.fullName, организация: user.orgName }),
        head: ['tab', 'field', 'value'].map((k) => t(`ai.col.${k}`)),
        rows,
        x: t('ai.adm.data_note'),
      },
      rows: 1,
      secrets: [employee?.telegram?.name ?? ''],
      links,
    };
  },
});
