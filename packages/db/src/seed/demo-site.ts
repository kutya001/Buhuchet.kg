import {
  SITE_APPEAL_KINDS,
  SITE_APPEAL_RESULTS,
  SITE_APPEAL_STATUSES,
  SITE_COMPLAINT_REASONS,
  siteBlockNew,
  SITE_BLOCK_KINDS,
  type HistoryAction,
  type HistoryValue,
  type SiteBlockKind,
  type SiteComplaintReason,
} from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import {
  auditLog,
  orgSettings,
  orgSites,
  orgSiteVersions,
  siteAppealMessages,
  siteAppeals,
  siteComplaints,
  siteViews,
} from '../schema';
import type { DemoIdOf } from './demo';

/*
 * Сайт-образец демо-организации и её обращения (доработки 20.12.2026, сайт П10; прототип v212–v214
 * `organization.site`, `siteAppeals`, `siteComplaints` в demoDB.json): шаблон «Градиент», обращения всех видов и
 * статусов, одна жалоба для Админки.
 */

/** «2026-12-18 16:40» — момент по Бишкеку, как в записях прототипа. */
const Stamp = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
const stampOf = (value: string) => new Date(`${value.replace(' ', 'T')}:00+06:00`);

const Snap = z.looseObject({
  tpl: z.string(),
  theme: z.record(z.string(), z.unknown()),
  blocks: z.array(z.looseObject({ id: z.string(), k: z.enum(SITE_BLOCK_KINDS) })),
  btns: z.array(z.record(z.string(), z.unknown())),
  seo: z.record(z.string(), z.unknown()),
});

const Hist = z.array(z.object({ at: Stamp, who: z.string(), what: z.string() })).default([]);

const DemoSiteFile = z.object({
  organization: z.object({
    name: z.string(),
    slug: z.string(),
    head: z.string().optional(),
    site: z
      .looseObject({
        draft: Snap,
        pub: Snap.extend({ at: Stamp, by: z.string() }),
        searchOn: z.boolean().default(true),
        views: z.record(z.iso.date(), z.number().int().nonnegative()).default({}),
      })
      .optional(),
  }),
  siteAppeals: z
    .array(
      z.object({
        id: z.string(),
        at: Stamp,
        kind: z.enum(SITE_APPEAL_KINDS),
        name: z.string(),
        phone: z.object({ digits: z.string().regex(/^\d{4,15}$/) }).nullable(),
        tg: z.string().default(''),
        firm: z.string().default(''),
        need: z.array(z.string()).default([]),
        text: z.string().default(''),
        st: z.enum(SITE_APPEAL_STATUSES),
        res: z.enum(SITE_APPEAL_RESULTS).nullable().default(null),
        resp: z.string().nullable().default(null),
        note: z.string().default(''),
        cp: z.number().int().nullable().default(null),
        msgs: z.array(z.object({ at: Stamp, who: z.string(), text: z.string() })).default([]),
        hist: Hist,
        rep: Stamp.nullable().default(null),
        doneAt: Stamp.optional(),
      }),
    )
    .default([]),
  siteComplaints: z
    .array(
      z.object({
        id: z.string(),
        at: Stamp,
        slug: z.string(),
        why: z.string(),
        text: z.string().default(''),
        st: z.enum(['new', 'done']),
      }),
    )
    .default([]),
});

/** Причина жалобы в demoDB.json — словами окна «Пожаловаться»; в примере одна — «Другое». */
const COMPLAINT_REASON: Readonly<Record<string, SiteComplaintReason>> = {
  Другое: 'other',
};

/**
 * Снимок прототипа → снимок продукта: недостающие поля блока — как у нового блока (их прототип подставляет при
 * показе), фото полки — пусто: в demoDB.json у них нет картинок, прототип рисует вместо них цветной фон.
 */
export function demoSiteSnapshot(
  raw: z.infer<typeof Snap>,
  org: { name: string; head: string | null },
): Record<string, unknown> {
  const noPhoto = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(noPhoto);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        (k === 'photo' || k === 'img' || k === 'logo') && typeof v === 'string' ? null : noPhoto(v),
      ]),
    );
  };
  return {
    tpl: raw.tpl,
    theme: raw.theme,
    blocks: raw.blocks.map((b) => ({
      ...siteBlockNew(b.k as SiteBlockKind, org, () => b.id),
      ...(noPhoto(b) as Record<string, unknown>),
    })),
    // Номер телефона у прототипа — страна и цифры, у продукта — цифры с кодом страны.
    btns: raw.btns.map((b) => {
      const phone = b.v && typeof b.v === 'object' ? (b.v as { digits?: unknown }).digits : null;
      return typeof phone === 'string' ? { ...b, v: phone } : b;
    }),
    seo: noPhoto(raw.seo),
  };
}

interface AppealEvent {
  action: HistoryAction;
  changes: { field: string; to: HistoryValue }[];
}

/** Строка истории обращения прототипа (`sapH`) → действие продукта; непонятная — пропускается. */
function appealEvent(what: string, result: string | null): AppealEvent | null {
  if (what === 'Обращение с сайта' || what === 'Сообщение со страницы контрагента')
    return { action: 'create', changes: [] };
  if (what === 'Взято в работу') return { action: 'ap_take', changes: [] };
  if (what === 'Ответ контрагенту') return { action: 'ap_reply', changes: [] };
  if (what.startsWith('Закрыто: ') && result)
    return { action: 'ap_close', changes: [{ field: 'result', to: result }] };
  return null;
}

/**
 * Сайт, обращения и жалоба демо-организации. Безопасно при повторе: постоянные номера, история пишется только
 * вместе с новой записью; сайт, который на стенде уже завели руками, не трогается. Вместе с новым сайтом
 * включается функция «Сайт организации»: демо-организация, наполненная раньше, жила без неё.
 */
export async function seedDemoSite(
  db: Db,
  file: unknown,
  ids: { orgId: string; demoId: DemoIdOf; employees: readonly string[] },
): Promise<void> {
  const demo = DemoSiteFile.parse(file);
  const { orgId, demoId } = ids;
  const user = (protoId: string | null) =>
    protoId && ids.employees.includes(protoId) ? demoId('user', protoId) : null;
  const { site, ...org } = demo.organization;
  if (site) await seedSite(db, { orgId, demoId, user }, org, site);

  for (const a of demo.siteAppeals) {
    const id = demoId('site_appeal', a.id);
    const contractorId = a.cp === null ? null : demoId('contractor', String(a.cp));
    const last = a.hist.at(-1)?.at ?? a.at;
    const inserted = await db
      .insert(siteAppeals)
      .values({
        id,
        orgId,
        kind: a.kind,
        name: a.name,
        phone: a.phone ? `+${a.phone.digits}` : null,
        tg: a.tg || null,
        firm: a.firm || null,
        needs: a.need,
        body: a.text,
        contractorId,
        status: a.st,
        result: a.res,
        responsibleId: user(a.resp),
        note: a.note,
        repeatAt: a.rep ? stampOf(a.rep) : null,
        closedAt: a.doneAt ? stampOf(a.doneAt) : null,
        createdAt: stampOf(a.at),
        updatedAt: stampOf(last),
      })
      .onConflictDoNothing()
      .returning({ id: siteAppeals.id });
    if (!inserted.length) continue;
    const messages = a.msgs.map((m, i) => ({
      id: demoId('site_appeal_message', `${a.id}-${i}`),
      orgId,
      appealId: id,
      author: m.who === 'cp' ? ('client' as const) : ('staff' as const),
      userId: user(m.who),
      body: m.text,
      createdAt: stampOf(m.at),
    }));
    if (messages.length) await db.insert(siteAppealMessages).values(messages);
    const history = a.hist.flatMap((h) => {
      const event = appealEvent(h.what, a.res);
      return event
        ? [
            {
              orgId,
              entity: 'site_appeal' as const,
              entityId: id,
              ...event,
              contractorId,
              actorUserId: user(h.who),
              at: stampOf(h.at),
            },
          ]
        : [];
    });
    if (history.length) await db.insert(auditLog).values(history);
  }

  const complaints = demo.siteComplaints.flatMap((c) => {
    const reason = COMPLAINT_REASON[c.why];
    return reason && SITE_COMPLAINT_REASONS.includes(reason)
      ? [
          {
            id: demoId('site_complaint', c.id),
            targetOrgId: orgId,
            slug: c.slug,
            reason,
            body: c.text,
            status: c.st,
            createdAt: stampOf(c.at),
          },
        ]
      : [];
  });
  if (complaints.length) await db.insert(siteComplaints).values(complaints).onConflictDoNothing();
}

async function seedSite(
  db: Db,
  ids: { orgId: string; demoId: DemoIdOf; user: (protoId: string | null) => string | null },
  org: { name: string; slug: string; head?: string | undefined },
  site: NonNullable<z.infer<typeof DemoSiteFile>['organization']['site']>,
): Promise<void> {
  const { orgId, demoId, user } = ids;
  const seed = { name: org.name, head: org.head ?? null };
  const published = demoSiteSnapshot(site.pub, seed);
  const publishedAt = stampOf(site.pub.at);
  const publishedBy = user(site.pub.by);
  const inserted = await db
    .insert(orgSites)
    .values({
      orgId,
      draft: demoSiteSnapshot(site.draft, seed),
      published,
      publishedAt,
      publishedBy,
      searchOn: site.searchOn,
      rulesOk: true,
      createdBy: publishedBy,
      updatedBy: publishedBy,
      createdAt: publishedAt,
      updatedAt: publishedAt,
    })
    .onConflictDoNothing()
    .returning({ orgId: orgSites.orgId });
  if (!inserted.length) return;
  // Версия «Истории сайта»: одна, действующая; более ранняя в demoDB.json — в прежней форме блоков (до v213).
  await db
    .insert(orgSiteVersions)
    .values({
      id: demoId('site_version', site.pub.at),
      orgId,
      snapshot: published,
      publishedBy,
      publishedAt,
    })
    .onConflictDoNothing();
  await db.insert(auditLog).values({
    orgId,
    entity: 'organization',
    entityId: orgId,
    action: 'site_publish',
    changes: [{ field: 'site', to: 'first' }],
    reason: `buhuchet.kg/${org.slug}`,
    actorUserId: publishedBy,
    at: publishedAt,
  });
  const views = Object.entries(site.views).map(([day, n]) => ({ orgId, day, views: n }));
  if (views.length) await db.insert(siteViews).values(views).onConflictDoNothing();
  await db
    .update(orgSettings)
    .set({ features: sql`${orgSettings.features} || '{"site": true}'::jsonb` })
    .where(eq(orgSettings.orgId, orgId));
}
