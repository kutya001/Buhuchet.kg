import { AI_USER_FILTERS, listAiUsers, withUserContext } from '@buhuchet/db';
import { AI_PAGE_SIZE } from '@buhuchet/domain';
import { AdminUserCard } from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool } from '../tool';
import { dash, describeList, idArg, moment, page, searchArg, table } from './admin-common';
import { HISTORY_ROWS, historyRow } from './admin-history';

/*
 * Учётные записи для ИИ администратора (версия 224, П6; прототип v224 `AIA_TOOLS.users`, `AIA_TOOLS.user`): только
 * чтение. Телефона, почты, имени в Telegram, паролей, кодов и сеансовых ключей в ответах нет.
 */

export const adminUsersTool = defineAiTool({
  name: 'admin_users',
  who: 'admin',
  section: 'users',
  title: 'ai.tool.admin_users',
  description:
    'Учётные записи сотрудников всех организаций: логин, организация, роль, последний вход, привязан ли Telegram, заблокирована ли. `filter`: no_telegram — без Telegram, blocked — заблокированные. В последнем столбце — код для admin_user. Изменить учётную запись через ИИ нельзя, телефона и почты в ответе нет.',
  input: z.strictObject({
    q: searchArg.describe('Часть ФИО, логина или названия организации'),
    org: idArg('Код организации из admin_organizations').optional(),
    filter: z.enum(AI_USER_FILTERS).default('all'),
    page,
  }),
  describe: (a, t) => `${t(`ai.args.users_${a.filter}`)}. ${describeList(a, t)}`,
  async run(a, ctx) {
    const { t } = ctx;
    const list = await withUserContext(ctx.deps.db, ctx.caller.userId, (tx) =>
      listAiUsers(tx, {
        q: a.q,
        orgId: a.org,
        filter: a.filter,
        limit: AI_PAGE_SIZE,
        offset: (a.page - 1) * AI_PAGE_SIZE,
      }),
    );
    return table(
      t,
      { ...list, page: a.page },
      {
        found: t('ai.adm.users_found', { n: list.total }),
        none: t('ai.adm.users_none'),
        note: t('ai.adm.data_note'),
        head: ['fio', 'login', 'org', 'role', 'last_login', 'telegram', 'status', 'id'].map((k) =>
          t(`ai.col.${k}`),
        ),
        row: (x) => [
          x.fullName,
          x.login,
          x.orgName,
          x.role,
          x.lastLoginAt ? moment(x.lastLoginAt.toISOString()) : t('ai.adm.no_activity'),
          t(x.telegram ? 'ai.adm.tg_yes' : 'ai.adm.tg_no'),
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
  },
});

const SESSIONS = 10;

export const adminUserTool = defineAiTool({
  name: 'admin_user',
  who: 'admin',
  section: 'users',
  title: 'ai.tool.admin_user',
  description:
    'Карточка одной учётной записи: организация, роль и её права, состояние, Telegram, что у сотрудника в работе, входы, обучение, сообщения бота, история. Паролей, кодов, телефона и почты нет. Каждое открытие видно в истории этой записи.',
  input: z.strictObject({ id: idArg('Код учётной записи из admin_users') }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run({ id }, ctx) {
    const { t } = ctx;
    const card = await ctx.get(AdminUserCard, `/admin/users/${encodeURIComponent(id)}/card`);
    const { user, employee, work, sessions, kb, telegram } = card;
    const rows: [string, string, string][] = [];
    const add = (tab: string, field: string, value: string) =>
      rows.push([t(`ai.adm.tab_${tab}`), field, value]);
    const main = (k: string, v: string) => add('main', t(`ai.adm.f_${k}`), v);
    main('org', dash(user.orgName));
    main('login', user.login);
    main('role_name', dash(user.role));
    main(
      'state',
      card.states
        .map((s) => t(`accounts.card.state.${s}`, { n: employee?.loginFailures ?? 0 }))
        .join(', '),
    );
    main('created', moment(user.audit.createdAt));
    main('last_login', user.lastLoginAt ? moment(user.lastLoginAt) : t('ai.adm.no_activity'));
    if (employee) {
      main(
        'telegram',
        employee.telegram
          ? t('ai.adm.tg_since', { когда: moment(employee.telegram.linkedAt) })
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
      add('kb', t('ai.adm.f_articles'), String(kb.articles.count));
      add('kb', t('ai.adm.f_videos'), String(kb.videos.count));
    }
    if (telegram) {
      const failed = telegram.rows.filter((m) => m.status === 'error').length;
      add('telegram', t('ai.adm.f_messages'), String(telegram.count));
      add('telegram', t('ai.adm.f_failed'), String(failed));
    }
    for (const h of card.history.slice(0, HISTORY_ROWS)) {
      const [at, who, what] = historyRow(h, t);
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
      links: [
        {
          label: t('ai.link.adm_user'),
          url: ctx.link(`/app/accounts#accounts/${encodeURIComponent(user.login)}`),
        },
      ],
    };
  },
});
