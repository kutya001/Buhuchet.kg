import type { StandVideoItem } from '@buhuchet/adapters/stand-videos';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { platformAuditLog, videos } from './schema';
import { seedStandVideos } from './seed';
import {
  createTestDatabase,
  databaseAvailable,
  seedKbReference,
  type TestDatabase,
} from './testing';

const item: StandVideoItem = {
  id: 'vd-obzor',
  title: 'Обзор',
  description: 'О платформе',
  kind: 'pres',
  module: null,
  duration: 60,
  ord: 1,
  landingOrd: 1,
  file: '01-obzor-light.mp4',
  size: 100,
  sha256: 'a'.repeat(64),
  cover: '01-obzor.jpg',
  coverSize: 10,
  coverSha256: 'b'.repeat(64),
  chapters: [{ start: 0, title: 'Вход', text: 'Открываем', steps: ['Логин'] }],
  cues: [{ start: 0, end: 2, text: 'Здравствуйте' }],
};

describe.skipIf(!databaseAvailable())('записи роликов стенда (docs/deviations.md п. О-231)', () => {
  let t: TestDatabase;
  const row = async () =>
    (await t.admin.db.select().from(videos).where(eq(videos.id, item.id)))[0]!;

  beforeAll(async () => {
    t = await createTestDatabase();
    // Шаги программы: у разделов роликов остаются только они.
    await seedKbReference(t.admin.db);
  });
  afterAll(async () => {
    await t?.drop();
  });

  it('новый — опубликован с разделами; повтор не меняет правки Админки; новый файл обновляет', async () => {
    const db = t.admin.db;
    expect(await seedStandVideos(db, [item])).toMatchObject({ inserted: 1, updated: 0 });
    expect(await row()).toMatchObject({
      status: 'published',
      landing: true,
      chapters: item.chapters,
      cues: item.cues,
      fileKey: `platform/videos/vd-obzor-${'a'.repeat(12)}`,
    });
    await db.update(videos).set({ title: 'Правка Админки' }).where(eq(videos.id, item.id));
    expect(await seedStandVideos(db, [item])).toMatchObject({ unchanged: 1 });
    expect((await row()).title).toBe('Правка Админки');

    // Снятое с публикации обновляется, но само не возвращается ни в «Видео», ни на лендинг.
    await db.update(videos).set({ off: true, landing: false }).where(eq(videos.id, item.id));
    const before = await row();
    expect(await seedStandVideos(db, [{ ...item, sha256: 'c'.repeat(64) }])).toMatchObject({
      updated: 1,
    });
    expect(await row()).toMatchObject({
      title: 'Обзор',
      version: before.version + 1,
      off: true,
      landing: false,
    });
    const log = await db
      .select({ changes: platformAuditLog.changes })
      .from(platformAuditLog)
      .where(eq(platformAuditLog.entityId, `video:${item.id}`));
    expect(log).toHaveLength(3);
  });

  it('для кого, первый вход и шаги уроков из списка; у роли — одно видео (версия 220)', async () => {
    const db = t.admin.db;
    const chapters = [
      { ...item.chapters[0]!, stepIds: ['profile', 'нет-такого'] },
      { start: 30, title: 'Дальше', text: 'Т', steps: [], stepIds: ['profile'] },
    ];
    const first = { ...item, id: 'vd-first', first: 'staff' as const, chapters };
    const client = {
      ...item,
      id: 'vd-client',
      kind: 'instr' as const,
      module: 'cps',
      audience: 'client' as const,
    };
    const of = async (id: string) => (await db.select().from(videos).where(eq(videos.id, id)))[0]!;
    await seedStandVideos(db, [first, client]);
    expect(await of('vd-first')).toMatchObject({ audience: 'all', firstLogin: 'staff' });
    // Незнакомый шаг и повтор отбрасываются, как в окне «Разделы и субтитры».
    expect((await of('vd-first')).chapters).toEqual([
      { ...item.chapters[0]!, stepIds: ['profile'] },
      { start: 30, title: 'Дальше', text: 'Т', steps: [] },
    ]);
    // Видео для контрагентов — презентация без модуля и лендинга.
    expect(await of('vd-client')).toMatchObject({
      audience: 'client',
      kind: 'pres',
      module: null,
      landing: false,
      firstLogin: null,
    });

    // Ролик был «для всех» со «Связанной статьёй» из Админки, стал «для контрагентов» — статья снята.
    await seedStandVideos(db, [{ ...item, id: 'vd-turned', landingOrd: null }]);
    await db.update(videos).set({ article: 'a7' }).where(eq(videos.id, 'vd-turned'));
    await seedStandVideos(db, [{ ...client, id: 'vd-turned', sha256: 'f'.repeat(64) }]);
    expect(await of('vd-turned')).toMatchObject({ audience: 'client', article: null });

    await seedStandVideos(db, [{ ...first, id: 'vd-first2' }]);
    expect((await of('vd-first')).firstLogin).toBeNull();
    expect((await of('vd-first2')).firstLogin).toBe('staff');
    const log = await db
      .select({ changes: platformAuditLog.changes })
      .from(platformAuditLog)
      .where(eq(platformAuditLog.entityId, 'video:vd-first'));
    expect(log.map((l) => l.changes[0])).toContainEqual({ field: 'video', to: 'first_off' });
    await expect(
      seedStandVideos(db, [{ ...client, id: 'vd-wrong', first: 'owner' }]),
    ).rejects.toThrow('vd-wrong');
  });

  it('файл заменён в Админке ссылкой YouTube — новый файл ссылку не меняет', async () => {
    const db = t.admin.db;
    const before = await row();
    await db
      .update(videos)
      .set({ source: 'yt', ytId: 'dQw4w9WgXcQ', fileKey: null })
      .where(eq(videos.id, item.id));
    expect(await seedStandVideos(db, [{ ...item, sha256: 'e'.repeat(64) }])).toMatchObject({
      unchanged: 1,
    });
    expect(await row()).toMatchObject({ source: 'yt', ytId: 'dQw4w9WgXcQ', fileKey: null });
    await db
      .update(videos)
      .set({ source: 'file', ytId: null, fileKey: before.fileKey })
      .where(eq(videos.id, item.id));
  });

  it('удалённый в Админке не возвращается; неверный ролик — ни одной записи', async () => {
    const db = t.admin.db;
    await db
      .update(videos)
      .set({ off: true, landing: false, deletedAt: new Date() })
      .where(eq(videos.id, item.id));
    expect(await seedStandVideos(db, [{ ...item, sha256: 'd'.repeat(64) }])).toMatchObject({
      unchanged: 1,
    });
    const other = { ...item, id: 'vd-other' };
    await expect(
      seedStandVideos(db, [
        other,
        { ...item, id: 'vd-bad', chapters: [{ ...item.chapters[0]!, start: 5 }] },
      ]),
    ).rejects.toThrow('vd-bad');
    expect(await db.select().from(videos).where(eq(videos.id, 'vd-other'))).toEqual([]);
  });
});
