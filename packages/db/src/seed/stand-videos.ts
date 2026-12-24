import { standVideoKeys, type StandVideoItem } from '@buhuchet/adapters/stand-videos';
import { videoChapterProblem, videoCueProblem, videoFormProblems } from '@buhuchet/domain';
import { eq } from 'drizzle-orm';
import type { Db } from '../client';
import { platformAuditLog, videos } from '../schema';
import type { SeedReport } from './platform';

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
  const cue = videoCueProblem(item.cues, item.duration);
  return cue ? `фраза ${cue.index + 1}` : null;
}

/**
 * Записи готовых роликов на стенде (docs/deviations.md п. О-231): нового ролика нет — заводится
 * опубликованным, файл сменился — запись обновляется, тот же файл — не трогается (правки Админки
 * остаются). Удалённый в Админке не возвращается, заменённый ссылкой YouTube остаётся ссылкой. Остальные видео стенда не меняются.
 */
export async function seedStandVideos(
  db: Db,
  items: readonly StandVideoItem[],
): Promise<SeedReport> {
  for (const item of items) {
    const problem = problemOf(item);
    if (problem) throw new Error(`Ролик ${item.id} не принят: ${problem}`);
  }
  const report: SeedReport = { inserted: 0, updated: 0, unchanged: 0 };
  await db.transaction(async (tx) => {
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
      const kept = before?.deletedAt || before?.source === 'yt' || before?.fileKey === keys.file;
      if (kept) {
        report.unchanged++;
        continue;
      }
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
        chapters: item.chapters,
        cues: item.cues,
        guideCheck: false,
        ytBad: false,
        module: item.module,
        ord: item.ord,
        // «На лендинге» — только у опубликованного и не снятого (`videos_landing_check`).
        landing:
          item.landingOrd !== null && (!before || (before.status === 'published' && !before.off)),
        landingOrd: item.landingOrd ?? 1,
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
      await tx.insert(platformAuditLog).values(
        (before ? ['replace'] : ['upload', 'publish']).map((kind) => ({
          entity: 'platform_dict' as const,
          entityId: `video:${item.id}`,
          action: kind === 'upload' ? ('create' as const) : ('update' as const),
          changes: [
            { field: 'video', to: kind },
            { field: 't', to: item.title },
          ],
        })),
      );
    }
  });
  return report;
}
