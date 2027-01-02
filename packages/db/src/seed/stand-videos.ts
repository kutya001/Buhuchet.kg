import {
  isStandVideoKey,
  standVideoKeys,
  type StandVideoItem,
} from '@buhuchet/adapters/stand-videos';
import {
  videoChapterProblem,
  videoChapterSteps,
  videoCueProblem,
  videoFormProblems,
  type VideoFirstRole,
} from '@buhuchet/domain';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import { kbCatalog } from '../kb/kb';
import { lockFirstLogin } from '../kb/kb-video';
import { platformAuditLog, videos } from '../schema';
import type { SeedReport } from './platform';

/** Видео для контрагентов — презентация без модуля и лендинга, как в форме Админки. */
const normalized = (item: StandVideoItem): StandVideoItem =>
  item.audience === 'client' ? { ...item, kind: 'pres', module: null, landingOrd: null } : item;

/** Ролик проверяется теми же правилами, что форма и окно «Разделы и субтитры» в Админке. */
function problemOf(item: StandVideoItem): string | null {
  const [field] = Object.entries(
    videoFormProblems({
      title: item.title,
      kind: item.kind,
      source: 'file',
      yt: '',
      hasFile: true,
      module: item.module,
      description: item.description,
      published: true,
    }),
  );
  if (field) return field.join(': ');
  const chapter = videoChapterProblem(item.chapters, item.duration);
  if (chapter) return `раздел ${chapter.index + 1}: ${chapter.code}`;
  if (item.first && (item.audience ?? 'all') !== 'all')
    return 'первый вход — только видео для всех';
  const cue = videoCueProblem(item.cues, item.duration);
  return cue ? `фраза ${cue.index + 1}` : null;
}

/**
 * Вкладки «Учёта» у его роликов (прототип v229, `refDB.videos[].tab`): в списке, с которым ролики уже
 * загружены на стенд, вкладок нет, а на рабочий сайт он пойдёт тем же коммитом. Те же коды — в миграции
 * 0227 для записей, которые уже есть.
 */
const STAND_VIDEO_TABS: Readonly<Record<string, string>> = {
  'vd-ma-on': 'on',
  'vd-ma-main': 'main',
  'vd-ma-ops': 'ops',
  'vd-ma-pay1': 'pay',
  'vd-ma-pay2': 'pay',
  'vd-ma-cal': 'cal',
  'vd-ma-debt': 'debt',
  'vd-ma-rep': 'rep',
  'vd-ma-close': 'close',
  'vd-ma-dict': 'dict',
};

/** «Предлагать при первом входе» — у роли одно видео: с прежнего отметка снимается, как в Админке. */
async function releaseFirst(tx: Tx, role: VideoFirstRole, keepId: string): Promise<void> {
  const rows = await tx
    .update(videos)
    .set({ firstLogin: null, updatedAt: new Date(), version: sql`${videos.version} + 1` })
    .where(and(eq(videos.firstLogin, role), ne(videos.id, keepId)))
    .returning({ id: videos.id, title: videos.title });
  if (rows.length) await tx.insert(platformAuditLog).values(rows.map((r) => note(r, 'first_off')));
}

const note = (v: { id: string; title: string }, kind: string) => ({
  entity: 'platform_dict' as const,
  entityId: `video:${v.id}`,
  action: kind === 'upload' ? ('create' as const) : ('update' as const),
  changes: [
    { field: 'video', to: kind },
    { field: 't', to: v.title },
  ],
});

/** Список целиком по правилам Админки: не принят хоть один ролик — ошибка до любых изменений. */
export function checkStandVideos(list: readonly StandVideoItem[]): void {
  for (const item of list.map(normalized)) {
    const problem = problemOf(item);
    if (problem) throw new Error(`Ролик ${item.id} не принят: ${problem}`);
  }
}

/**
 * Запись остаётся как есть: файл тот же, ролик удалён в Админке или заменён там — ссылкой YouTube либо
 * своим файлом (ключ не от переноса).
 */
export const standVideoKept = (
  before: Pick<typeof videos.$inferSelect, 'fileKey' | 'source' | 'deletedAt'>,
  item: StandVideoItem,
): boolean =>
  before.deletedAt !== null ||
  before.source === 'yt' ||
  before.fileKey === standVideoKeys(item).file ||
  !isStandVideoKey(item.id, before.fileKey);

/**
 * Записи готовых роликов на стенде (docs/deviations.md п. О-231): нового ролика нет — заводится
 * опубликованным, файл сменился — запись обновляется, тот же файл — не трогается (правки Админки
 * остаются). Удалённый в Админке не возвращается, заменённый там ссылкой YouTube или своим файлом не
 * меняется. Остальные видео стенда не меняются.
 */
export async function seedStandVideos(
  db: Db,
  list: readonly StandVideoItem[],
): Promise<SeedReport> {
  checkStandVideos(list);
  const items = list.map(normalized);
  const report: SeedReport = { inserted: 0, updated: 0, unchanged: 0 };
  await db.transaction(async (tx) => {
    if (items.some((item) => item.first)) await lockFirstLogin(tx);
    const steps = new Set((await kbCatalog(tx)).steps.map((s) => s.id));
    for (const item of items) {
      const keys = standVideoKeys(item);
      const [before] = await tx
        .select({
          fileKey: videos.fileKey,
          source: videos.source,
          deletedAt: videos.deletedAt,
          version: videos.version,
          off: videos.off,
          status: videos.status,
        })
        .from(videos)
        .where(eq(videos.id, item.id))
        .for('update');
      if (before && standVideoKept(before, item)) {
        report.unchanged++;
        continue;
      }
      // «На лендинге» и «При первом входе» — только у опубликованного и не снятого.
      const live = !before || (before.status === 'published' && !before.off);
      const first = live ? (item.first ?? null) : null;
      if (first) await releaseFirst(tx, first, item.id);
      const values = {
        title: item.title.trim(),
        kind: item.kind,
        source: 'file' as const,
        ytId: null,
        fileKey: keys.file,
        fileName: item.file,
        fileSize: item.size,
        fileType: 'video/mp4',
        duration: item.duration,
        coverKey: keys.cover,
        coverKind: 'own',
        description: item.description.trim(),
        chapters: videoChapterSteps(item.chapters, steps),
        cues: item.cues,
        guideCheck: false,
        ytBad: false,
        module: item.module,
        tab: item.tab !== undefined ? item.tab : (STAND_VIDEO_TABS[item.id] ?? null),
        ord: item.ord,
        audience: item.audience ?? 'all',
        // Связанную статью задаёт Админка; у видео для контрагентов её не бывает.
        ...(item.audience === 'client' ? { article: null } : {}),
        landing: item.landingOrd !== null && live,
        landingOrd: item.landingOrd ?? 1,
        firstLogin: first,
        updatedAt: new Date(),
      };
      if (before) {
        await tx
          .update(videos)
          .set({ ...values, version: before.version + 1 })
          .where(eq(videos.id, item.id));
        report.updated++;
      } else {
        await tx
          .insert(videos)
          .values({ id: item.id, ...values, status: 'published', publishedAt: new Date() });
        report.inserted++;
      }
      await tx
        .insert(platformAuditLog)
        .values((before ? ['replace'] : ['upload', 'publish']).map((kind) => note(item, kind)));
    }
  });
  return report;
}
