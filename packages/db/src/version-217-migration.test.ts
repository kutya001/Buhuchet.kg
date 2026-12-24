import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabaseAt, databaseAvailable, type TestDatabase } from './testing';

/*
 * Миграция 0211 (решение заказчика 24.12.2026, docs/deviations.md п. О-232): вместо новости v217 о
 * субтитрах — новость об инструкциях; «прочитано» и строки колокольчика по v216 и v217 сброшены один раз;
 * в три раздела двух видео добавлен первый шаг. Правленное в Админке не меняется, повтор — тоже ничего.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(path.join(here, '../migrations/0211_version_217.sql'), 'utf8');

const ADMIN = '00000000-0000-4000-8000-000000002171';
const READER = '00000000-0000-4000-8000-000000002172';
const OLD_TITLE = 'Версия 217: субтитры видео по переключателю';
const LINK_STEPS = [
  'Откройте «Витрина» → «Ссылки» и нажмите «Добавить».',
  'Напишите, для кого ссылка, выберите срок.',
  'Нажмите «Создать ссылку».',
];
const chapter = (start: number, title: string, steps: string[]) => ({
  start,
  title,
  text: 'Пояснение',
  steps,
});

describe.skipIf(!databaseAvailable())('Миграция 0211: новости v216 и v217, тексты видео', () => {
  let db: TestDatabase & { migrateRest(): Promise<void> };
  const exec = <T>(q: ReturnType<typeof sql>) => db.admin.db.execute(q) as unknown as Promise<T[]>;
  const repeat = () =>
    db.admin.db.transaction(async (tx) => {
      for (const part of MIGRATION.split('--> statement-breakpoint')) {
        if (part.trim()) await tx.execute(sql.raw(part));
      }
    });
  const titles = async () =>
    Object.fromEntries(
      (await exec<{ id: string; title: string }>(sql`select id, title from news order by id`)).map(
        (r) => [r.id, r.title],
      ),
    );
  const read = async () =>
    (await exec<{ news_id: string }>(sql`select news_id from news_reads order by news_id`)).map(
      (r) => r.news_id,
    );
  const bell = async () =>
    (
      await exec<{ event_key: string }>(
        sql`select event_key from bell_notifications order by event_key`,
      )
    ).map((r) => r.event_key);
  const steps = async (id: string) =>
    (
      await exec<{ title: string; steps: string[] }>(sql`
        select c ->> 'title' as title, c -> 'steps' as steps
        from videos v, jsonb_array_elements(v.chapters) c where v.id = ${id}
        order by (c ->> 'start')::numeric`)
    ).map((r) => [r.title, r.steps]);
  const see = () =>
    exec(sql`
      insert into news_reads (user_id, news_id)
      select ${READER}::uuid, id from news on conflict do nothing`).then(() =>
      exec(sql`
        insert into bell_notifications (user_id, kind, event, target_kind, target_id, text, event_key)
        select ${READER}::uuid, 'news', 'news', 'news', id, title, 'news:' || id from news
        on conflict do nothing`),
    );

  beforeAll(async () => {
    db = await createTestDatabaseAt('0210_video_guide');
    await exec(sql`
      insert into users (id, login, password_hash, is_platform_admin) values
        (${ADMIN}::uuid, 'v217-admin', 'x', true),
        (${READER}::uuid, 'v217-reader', 'x', true)`);
    await exec(sql`
      insert into news (id, title, type, publish_date, short, md, status, published_at) values
        ('v215', 'Версия 215', 'update', '2026-12-23', 'Лендинг', 'Текст', 'published', now()),
        ('v216', 'Версия 216: прежняя', 'update', '2026-12-23', 'Видео', 'Текст', 'published', now()),
        ('v217', ${OLD_TITLE}, 'update', '2026-12-24', 'Субтитры', 'Текст', 'published', now())`);
    await see();
    const dm = JSON.stringify([
      chapter(0, 'Ответы в ваших данных', []),
      chapter(88.06, 'Ссылка с кодом', LINK_STEPS),
      // Раздел, правленный в Админке: шаги другие — остаётся как есть.
      chapter(134.05, 'Excel, Google Таблицы и Power BI', ['Своя инструкция.']),
    ]);
    const other = JSON.stringify([chapter(0, 'Ссылка с кодом', LINK_STEPS)]);
    await exec(sql`
      insert into videos (id, title, kind, source, yt_id, description, module, chapters) values
        ('vd-dm', 'Витрина', 'instr', 'yt', 'abcdefghijk', 'О чём', 'dm', ${dm}::jsonb),
        ('vd-own', 'Своё видео', 'instr', 'yt', 'abcdefghijl', 'О чём', 'dm', ${other}::jsonb)`);
    await db.migrateRest();
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('v217 — об инструкциях; прочитанное и колокольчик сброшены только у v216 и v217', async () => {
    expect(await titles()).toEqual({
      v215: 'Версия 215',
      v216: 'Версия 216: видео с разделами и субтитрами',
      v217: 'Версия 217: инструкции приведены в порядок',
    });
    expect(await read()).toEqual(['v215']);
    expect(await bell()).toEqual(['news:v215']);
  });

  it('первый шаг добавлен в раздел видео с прежним текстом; правленный раздел и чужое видео — без изменений', async () => {
    expect(await steps('vd-dm')).toEqual([
      ['Ответы в ваших данных', []],
      [
        'Ссылка с кодом',
        [
          'Владелец один раз включает «Дашборды по ссылке» в «Организация» → «Настройки»: без этого ссылка не создастся.',
          ...LINK_STEPS,
        ],
      ],
      ['Excel, Google Таблицы и Power BI', ['Своя инструкция.']],
    ]);
    expect(await steps('vd-own')).toEqual([['Ссылка с кодом', LINK_STEPS]]);
  });

  it('повтор ничего не меняет; новость, правленную администратором, не трогает', async () => {
    await see();
    const before = [await steps('vd-dm'), await titles()];
    await repeat();
    expect(await read()).toEqual(['v215', 'v216', 'v217']);
    expect([await steps('vd-dm'), await titles()]).toEqual(before);
    await exec(
      sql`update news set title = ${OLD_TITLE}, updated_by = ${ADMIN}::uuid where id = 'v217'`,
    );
    await repeat();
    expect((await titles()).v217).toBe(OLD_TITLE);
    expect(await read()).toEqual(['v215', 'v216', 'v217']);
  });
});
