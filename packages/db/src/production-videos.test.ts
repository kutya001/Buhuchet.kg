import {
  standVideoKeys,
  type StandVideoItem,
  type StandVideosManifest,
} from '@buhuchet/adapters/stand-videos';
import { createMemoryStorage } from '@buhuchet/adapters/storage';
import { eq, inArray, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadProductionVideos } from './production-videos';
import { videos } from './schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedKbReference,
  type TestDatabase,
} from './testing';

const URL_ = `https://raw.githubusercontent.com/a/b/${'c'.repeat(40)}`;
const body = (id: string, kind: string) => new TextEncoder().encode(`${kind} ${id}`);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function readyVideo(id: string, patch: Partial<StandVideoItem> = {}): StandVideoItem {
  const [file, cover] = [body(id, 'mp4'), body(id, 'jpg')];
  return {
    id,
    title: `Ролик ${id}`,
    description: 'О платформе',
    kind: 'pres',
    module: null,
    duration: 60,
    ord: 1,
    landingOrd: null,
    file: `${id}.mp4`,
    size: file.length,
    sha256: sha(file),
    cover: `${id}.jpg`,
    coverSize: cover.length,
    coverSha256: sha(cover),
    chapters: [{ start: 0, title: 'Вход', text: 'Открываем', steps: [] }],
    cues: [],
    ...patch,
  };
}

/** Коммит с роликами: список и файлы; `without` — файл, который не отдаётся. */
function commit(items: StandVideoItem[], options: { ready?: boolean; without?: string } = {}) {
  const asked: string[] = [];
  const manifest: StandVideosManifest = { ready: options.ready ?? true, items };
  const files = new Map<string, Uint8Array<ArrayBuffer> | string>([
    ['manifest.json', JSON.stringify(manifest)],
    ...items.flatMap((i): [string, Uint8Array<ArrayBuffer>][] => [
      [i.file, body(i.id, 'mp4')],
      [i.cover, body(i.id, 'jpg')],
    ]),
  ]);
  if (options.without) files.delete(options.without);
  const get = async (url: string) => {
    const name = url.slice(URL_.length + 1);
    asked.push(name);
    const found = files.get(name);
    return found === undefined ? new Response('', { status: 404 }) : new Response(found);
  };
  return { get, asked };
}

describe.skipIf(!databaseAvailable())(
  'готовые ролики рабочего сайта (docs/deviations.md п. О-236)',
  () => {
    let t: TestDatabase;
    const rows = (ids: string[]) =>
      t.admin.db.select().from(videos).where(inArray(videos.id, ids)).orderBy(videos.id);

    beforeAll(async () => {
      t = await createTestDatabase();
      await seedKbReference(t.admin.db);
    });
    afterAll(async () => {
      await t?.drop();
    });

    it('один запуск — файлы и записи; повтор ничего не меняет', async () => {
      const storage = createMemoryStorage();
      const items = [
        readyVideo('vd-a', { landingOrd: 1 }),
        readyVideo('vd-b', { audience: 'client' }),
      ];
      expect(await loadProductionVideos(t.admin.db, storage, URL_, commit(items).get)).toEqual({
        files: { uploaded: 4, skipped: 0 },
        videos: { inserted: 2, updated: 0, unchanged: 0 },
      });
      const saved = await rows(['vd-a', 'vd-b']);
      expect(saved).toMatchObject([
        { id: 'vd-a', status: 'published', landing: true, audience: 'all' },
        { id: 'vd-b', status: 'published', landing: false, audience: 'client' },
      ]);
      for (const row of saved) expect(await storage.exists(row.fileKey!)).toBe(true);

      const again = commit(items);
      expect(await loadProductionVideos(t.admin.db, storage, URL_, again.get)).toEqual({
        files: { uploaded: 0, skipped: 4 },
        videos: { inserted: 0, updated: 0, unchanged: 2 },
      });
      expect(again.asked).toEqual(['manifest.json']);
    });

    it('файл не скачался — записей нет, повтор продолжает с того же места', async () => {
      const storage = createMemoryStorage();
      const items = [readyVideo('vd-c'), readyVideo('vd-d')];
      await expect(
        loadProductionVideos(t.admin.db, storage, URL_, commit(items, { without: 'vd-d.mp4' }).get),
      ).rejects.toThrow('не скачан');
      expect(await rows(['vd-c', 'vd-d'])).toEqual([]);
      expect(
        await loadProductionVideos(t.admin.db, storage, URL_, commit(items).get),
      ).toMatchObject({ files: { uploaded: 2, skipped: 2 }, videos: { inserted: 2 } });
    });

    it('списка нет, не готов, ролик не по правилам или база старая — ни одного файла', async () => {
      const storage = createMemoryStorage();
      const good = readyVideo('vd-e');
      const load = (get: (url: string) => Promise<Response>) =>
        loadProductionVideos(t.admin.db, storage, URL_, get);
      await expect(load(commit([good], { without: 'manifest.json' }).get)).rejects.toThrow(
        'нет списка',
      );
      await expect(load(commit([good], { ready: false }).get)).rejects.toThrow('не отмечен');
      const bad = readyVideo('vd-f', {
        chapters: [{ start: 5, title: 'Т', text: 'Т', steps: [] }],
      });
      await expect(load(commit([good, bad]).get)).rejects.toThrow('vd-f');
      // База до версии 220: у видео нет столбца «Для кого» — сначала выпуск.
      await t.admin.db.execute(sql`alter table videos rename column audience to audience_later`);
      try {
        const old = commit([good]);
        await expect(load(old.get)).rejects.toThrow();
        expect(old.asked).toEqual(['manifest.json']);
      } finally {
        await t.admin.db.execute(sql`alter table videos rename column audience_later to audience`);
      }
      expect(await storage.exists(standVideoKeys(good).file)).toBe(false);
      expect(await t.admin.db.select().from(videos).where(eq(videos.id, good.id))).toEqual([]);
    });
  },
);
