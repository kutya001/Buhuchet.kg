import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadProductionVideosUrl, loadStandVideosUrl } from './config';
import {
  PRODUCTION_STORAGE_MAX_BYTES,
  readStandVideos,
  STAND_STORAGE_MAX_BYTES,
  standVideoKeys,
  uploadStandVideos,
  type StandVideoItem,
  type StandVideosManifest,
} from './stand-videos';
import { createMemoryStorage } from './storage';

const bytes = (n: number, v: number): Uint8Array<ArrayBuffer> => new Uint8Array(n).fill(v);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const video = bytes(100, 1);
const cover = bytes(10, 2);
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
  size: video.length,
  sha256: sha(video),
  cover: '01-obzor.jpg',
  coverSize: cover.length,
  coverSha256: sha(cover),
  chapters: [{ start: 0, title: 'Вход', text: 'Открываем', steps: [] }],
  cues: [],
};
const manifest: StandVideosManifest = { ready: false, items: [item] };
const URL_ = 'https://raw.githubusercontent.com/a/b/refs/heads/claude/stand-videos';

/** Ветка с файлами: что лежит по адресу; остальное — 404. */
function branch(files: Record<string, string | Uint8Array<ArrayBuffer>>) {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url.slice(URL_.length + 1));
    const body = files[url.slice(URL_.length + 1)];
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  };
  return { get, asked };
}

describe('готовые ролики тестового стенда (docs/deviations.md п. О-231)', () => {
  it('адрес есть только в «Migrate test» стенда', () => {
    const env = {
      GITHUB_WORKFLOW: 'Migrate test',
      APP_ENV: 'staging',
      GITHUB_REPOSITORY: 'a/b',
    };
    expect(loadStandVideosUrl(env)).toBe(URL_);
    expect(loadStandVideosUrl({})).toBeNull();
    expect(loadStandVideosUrl({ ...env, APP_ENV: 'production' })).toBeNull();
    expect(loadStandVideosUrl({ ...env, GITHUB_WORKFLOW: 'Release production' })).toBeNull();
    expect(loadStandVideosUrl({ ...env, GITHUB_REPOSITORY: 'a/b/../c' })).toBeNull();
  });

  it('рабочий сайт: адрес — только в «Videos production» и только по полному SHA (п. О-236)', () => {
    const commit = 'c'.repeat(40);
    const env = {
      GITHUB_WORKFLOW: 'Videos production',
      APP_ENV: 'production',
      GITHUB_REPOSITORY: 'a/b',
    };
    expect(loadProductionVideosUrl(commit, env)).toBe(
      `https://raw.githubusercontent.com/a/b/${commit}`,
    );
    expect(loadProductionVideosUrl(commit, {})).toBeNull();
    expect(loadProductionVideosUrl(commit, { ...env, APP_ENV: 'staging' })).toBeNull();
    for (const GITHUB_WORKFLOW of ['Release production', 'Migrate test']) {
      expect(loadProductionVideosUrl(commit, { ...env, GITHUB_WORKFLOW })).toBeNull();
    }
    expect(loadProductionVideosUrl(commit, { ...env, GITHUB_REPOSITORY: 'a/b/../c' })).toBeNull();
    for (const bad of [
      '',
      'main',
      'refs/heads/claude/stand-videos',
      'c'.repeat(39),
      `${commit}/..`,
    ]) {
      expect(loadProductionVideosUrl(bad, env)).toBeNull();
    }
    // Стенд в этом запуске роликов не ищет.
    expect(loadStandVideosUrl(env)).toBeNull();
  });

  it('ветки нет — null; список читается по схеме', async () => {
    expect(await readStandVideos(URL_, branch({}).get)).toBeNull();
    const { get } = branch({ 'manifest.json': JSON.stringify(manifest) });
    expect(await readStandVideos(URL_, get)).toEqual(manifest);
    const bad = { ready: true, items: [{ ...item, file: '../x.mp4' }] };
    await expect(
      readStandVideos(URL_, branch({ 'manifest.json': JSON.stringify(bad) }).get),
    ).rejects.toThrow();
  });

  it('файлы переносятся один раз, повтор ничего не скачивает', async () => {
    const storage = createMemoryStorage();
    const files = branch({ [item.file]: video, [item.cover]: cover });
    expect(await uploadStandVideos(storage, URL_, manifest, files.get)).toMatchObject({
      uploaded: 2,
      skipped: 0,
    });
    const keys = standVideoKeys(item);
    expect(await storage.get(keys.file)).toEqual(video);
    expect(await storage.get(keys.cover)).toEqual(cover);
    const again = branch({});
    expect(await uploadStandVideos(storage, URL_, manifest, again.get)).toMatchObject({
      uploaded: 0,
      skipped: 2,
    });
    expect(again.asked).toEqual([]);
  });

  it('контрольная сумма не та — файл не попадает в хранилище', async () => {
    const storage = createMemoryStorage();
    const files = branch({ [item.file]: bytes(100, 9), [item.cover]: cover });
    await expect(uploadStandVideos(storage, URL_, manifest, files.get)).rejects.toThrow(
      'не совпал',
    );
    expect(await storage.exists(standVideoKeys(item).file)).toBe(false);
  });

  it('нет места — не переносится ни один файл, прежние файлы не трогаются', async () => {
    const storage = createMemoryStorage();
    await storage.put('org/a', bytes(1, 1), { contentType: 'text/plain' });
    const files = branch({ [item.file]: video, [item.cover]: cover });
    const full = {
      ...storage,
      // Две страницы списка: занятое место — сумма обеих.
      list: async (_prefix: string, after?: string) => ({
        items: [
          {
            key: after ? 'org/b' : 'org/a',
            size: STAND_STORAGE_MAX_BYTES / 2 - 25,
            modifiedAt: new Date(0),
          },
        ],
        next: after ? null : 'org/a',
      }),
    };
    await expect(uploadStandVideos(full, URL_, manifest, files.get)).rejects.toThrow('нет места');
    expect(files.asked).toEqual([]);
    expect(await storage.exists('org/a')).toBe(true);
    // У рабочего сайта предел свой: те же файлы помещаются.
    expect(
      await uploadStandVideos(full, URL_, manifest, files.get, PRODUCTION_STORAGE_MAX_BYTES),
    ).toMatchObject({ uploaded: 2 });
  });
});
