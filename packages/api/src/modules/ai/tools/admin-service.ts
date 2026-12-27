import { aiRequestAuthor, withUserContext } from '@buhuchet/db';
import {
  formatDateRu,
  formatSomWithUnit,
  LEAD_STATUSES,
  type AdminRequestTabCode,
} from '@buhuchet/domain';
import {
  AdminLeadCard,
  AdminLeadList,
  AdminRequestCard,
  AdminRequestList,
  AdminSubscriptionList,
} from '@buhuchet/shared';
import { z } from 'zod';
import { defineAiTool } from '../tool';
import {
  contact,
  dash,
  describeList,
  idArg,
  listQuery,
  moment,
  page,
  searchArg,
  size,
  table,
  visible,
} from './admin-common';

/* Заявки с сайта, подписки и запросы пользователей (П12; прототип `AIA_TOOLS.leads`, `subs`, `reqs`). */

export const adminLeadsTool = defineAiTool({
  name: 'admin_leads',
  who: 'admin',
  section: 'leads',
  title: 'ai.tool.admin_leads',
  description:
    'Заявки с сайта buhuchet: когда, фирма, имя, телефон, сколько клиентов, статус. Без `status` — только новые. Вызывай на «какие заявки новые», «кто оставил заявку».',
  input: z.strictObject({
    status: z
      .enum([...LEAD_STATUSES, 'all'])
      .default('new')
      .describe(
        'new — новая, in_progress — в работе, connected — подключён, rejected — отказ, all — все',
      ),
    q: searchArg,
    page,
  }),
  describe: (a, t) =>
    [
      a.status === 'all' ? '' : t('ai.args.status', { статус: t(`status.lead.${a.status}`) }),
      describeList(a, t),
    ]
      .filter(Boolean)
      .join('. '),
  async run(a, ctx) {
    const { t } = ctx;
    const list = await ctx.get(
      AdminLeadList,
      '/admin/leads',
      listQuery({
        page: a.page,
        q: a.q,
        ...(a.status !== 'all' && { filters: { status: { type: 'enum', vals: [a.status] } } }),
      }),
    );
    return table(t, list, {
      found: t(a.status === 'new' ? 'ai.adm.leads_new' : 'ai.adm.leads_found', { n: list.total }),
      none: t(a.status === 'new' ? 'ai.adm.leads_new_none' : 'ai.adm.leads_none'),
      note: t('ai.adm.data_note'),
      head: [
        ...['at', 'firm', 'name', 'phone', 'size', 'status'].map((k) => t(`leads.col.${k}`)),
        t('ai.col.id'),
      ],
      row: (x) => [
        moment(x.at),
        dash(x.firm),
        x.name,
        contact(ctx, x.phone),
        dash(x.size),
        t(`status.lead.${x.status}`),
        x.id,
      ],
      link: (x) => ctx.link(`/app/orgs/leads?lead=${x.id}`),
      links: [{ label: t('ai.link.adm_leads'), url: ctx.link('/app/orgs/leads') }],
    });
  },
});

export const adminLeadTool = defineAiTool({
  name: 'admin_lead',
  who: 'admin',
  section: 'leads',
  title: 'ai.tool.admin_lead',
  description:
    'Одна заявка с сайта: контакты, комментарий заявителя, заметка администратора, статус.',
  input: z.strictObject({ id: idArg('Код заявки из admin_leads') }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run({ id }, ctx) {
    const { t } = ctx;
    const x = await ctx.get(AdminLeadCard, `/admin/leads/${encodeURIComponent(id)}`);
    const rows: [string, string][] = [
      [t('leads.col.at'), moment(x.at)],
      [t('leads.col.status'), t(`status.lead.${x.status}`)],
      [t('leads.col.name'), x.name],
      [t('leads.col.phone'), contact(ctx, x.phone)],
      [t('leads.col.size'), dash(x.size)],
      [t('ai.col.inn'), dash(x.inn)],
      [t('leads.col.note'), visible(ctx)(dash(x.note))],
      [t('ai.adm.admin_note'), visible(ctx)(dash(x.adminNote))],
      [t('leads.col.org'), dash(x.org?.name)],
    ];
    return {
      answer: {
        t: x.firm || x.name,
        head: [t('ai.col.what'), t('ai.col.value')],
        rows,
        x: t('ai.adm.data_note'),
      },
      rows: 1,
      links: [{ label: t('ai.link.adm_lead'), url: ctx.link(`/app/orgs/leads?lead=${x.id}`) }],
    };
  },
});

export const adminSubsTool = defineAiTool({
  name: 'admin_subscriptions',
  who: 'admin',
  section: 'subs',
  title: 'ai.tool.admin_subscriptions',
  description:
    'Подписки организаций: пакет, занято мест и памяти, до какого числа оплачена, состояние, чек на проверке. Ближайший срок сверху. Подтвердить оплату или изменить цену через ИИ нельзя.',
  input: z.strictObject({ q: searchArg, page }),
  describe: describeList,
  async run(a, ctx) {
    const { t } = ctx;
    const list = await ctx.get(
      AdminSubscriptionList,
      '/admin/subscriptions',
      listQuery({ page: a.page, q: a.q, sort: 'paidTo.asc' }),
    );
    return table(t, list, {
      found: t('ai.adm.subs_found', { n: list.total }),
      none: t('ai.adm.subs_none'),
      head: ['name', 'kind', 'pack', 'mem', 'paid_to', 'st', 'chk'].map((k) => t(`subs.col.${k}`)),
      row: (x) => [
        x.name,
        dash(x.planName),
        `${x.seatsUsed} ${t('subs.of')} ${x.pack}`,
        size(x.bytesUsed, t),
        x.paidUntil ? formatDateRu(x.paidUntil) : '—',
        t(`subs.st.${x.status}`),
        x.pendingAmount === null ? '—' : formatSomWithUnit(x.pendingAmount),
      ],
      link: (x) => ctx.link(`/app/orgs/subs?org=${x.id}`),
      links: [{ label: t('ai.link.adm_subs'), url: ctx.link('/app/orgs/subs') }],
    });
  },
});

/** Что показать: вкладка «Запросов»; «Ждут ответа» — новые и в работе, которые не ждут автора. */
const requestScope = (
  state: AdminRequestTabCode | 'waiting',
): { tab: AdminRequestTabCode; filters?: Record<string, unknown> } =>
  state === 'waiting'
    ? { tab: 'all', filters: { st: { type: 'enum', vals: ['new', 'in_work'] } } }
    : { tab: state };

export const adminRequestsTool = defineAiTool({
  name: 'admin_requests',
  who: 'admin',
  section: 'reqs',
  title: 'ai.tool.admin_requests',
  description:
    'Запросы пользователей администратору: вопросы, ошибки, опечатки, просьбы добавить в справочник. По умолчанию — те, что ждут ответа администратора (новые и в работе). Переписку одного запроса даёт admin_request.',
  input: z.strictObject({
    state: z
      .enum(['waiting', 'new', 'work', 'wait', 'closed', 'all'])
      .default('waiting')
      .describe('waiting — ждут ответа; new; work — в работе; wait — ждём автора; closed; all'),
    q: searchArg,
    page,
  }),
  describe: (a, t) => `${t(`ai.args.rq_${a.state}`)}. ${describeList(a, t)}`,
  async run(a, ctx) {
    const { t } = ctx;
    const { tab, filters } = requestScope(a.state);
    const list = await ctx.get(AdminRequestList, '/admin/requests', {
      ...listQuery({ page: a.page, q: a.q, ...(filters && { filters }) }),
      tab,
    });
    return table(t, list, {
      found: t(a.state === 'waiting' ? 'ai.adm.reqs_waiting' : 'ai.adm.reqs_found', {
        n: list.total,
      }),
      none: t(a.state === 'waiting' ? 'ai.adm.reqs_done' : 'ai.adm.reqs_none'),
      note: t('ai.adm.data_note'),
      head: [
        ...['no', 'org', 'kind', 'topic', 'st', 'at'].map((k) => t(`rq.col.${k}`)),
        t('ai.col.id'),
      ],
      row: (x) => [
        String(x.no),
        x.orgName,
        t(`rq.kind.${x.kind}`),
        visible(ctx)(x.topic),
        t(`rq.st.${x.shown}`),
        moment(x.createdAt),
        x.id,
      ],
      link: (x) => ctx.link(`/app/reqs/all?rq=${x.id}`),
      links: [{ label: t('ai.link.adm_reqs'), url: ctx.link('/app/reqs/all') }],
    });
  },
});

export const adminRequestTool = defineAiTool({
  name: 'admin_request',
  who: 'admin',
  section: 'reqs',
  title: 'ai.tool.admin_request',
  description:
    'Один запрос пользователя целиком: автор с ролью, телефоном и именем в Telegram, что написал, где это на сайте, вся переписка, файлы списком и заметки администраторов. Вызывай перед тем, как готовить ответ. Прочитанным запрос не отмечается.',
  input: z.strictObject({ id: idArg('Код запроса из admin_requests') }),
  describe: (a, t) => t('ai.args.id', { код: a.id }),
  async run({ id }, ctx) {
    const { t } = ctx;
    const x = await ctx.get(AdminRequestCard, `/admin/requests/${encodeURIComponent(id)}`);
    const author = await withUserContext(ctx.deps.db, ctx.caller.userId, (tx) =>
      aiRequestAuthor(tx, x),
    );
    const see = visible(ctx);
    const who = author
      ? [
          `${author.fullName}, ${author.role}`,
          t('ai.adm.author_phone', { телефон: contact(ctx, author.phone) }),
          `Telegram: ${author.telegram === null ? t('ai.adm.tg_no') : contact(ctx, author.telegram || t('ai.adm.tg_yes'))}`,
        ].join(', ')
      : dash(x.createdByName);
    const form = [
      [moment(x.createdAt), t('ai.adm.author'), who],
      ...Object.entries(x.form).map(([k, v]) => ['', x.createdByName ?? '—', see(`${k}: ${v}`)]),
    ];
    const files = x.shots.map((s) => [
      '',
      x.createdByName ?? '—',
      t('ai.adm.file', { имя: see(s.name), размер: size(s.size, t) }),
    ]);
    const feed = x.feed
      .filter((m) => m.kind !== 'st')
      .map((m) => [moment(m.at), m.byAdmin ? t('ai.adm.admin') : dash(m.author), see(m.text)]);
    const notes = x.notes.map((n) => [
      moment(n.at),
      t('ai.adm.note_by', { кто: dash(n.author) }),
      see(n.text),
    ]);
    return {
      answer: {
        t: `№ ${x.no}, ${see(x.topic)}. ${x.orgName}, ${t(`rq.kind.${x.kind}`)}, ${t(`rq.st.${x.shown}`)}.${
          x.where?.path ? ` ${t('ai.adm.where', { путь: x.where.path })}` : ''
        }`,
        head: ['when', 'who', 'text'].map((k) => t(`ai.col.${k}`)),
        rows: [...form, ...files, ...feed, ...notes],
        x: t('ai.adm.data_note'),
      },
      rows: 1,
      secrets: [author?.telegram ?? ''],
      links: [{ label: t('ai.link.adm_req'), url: ctx.link(`/app/reqs/all?rq=${x.id}`) }],
    };
  },
});
