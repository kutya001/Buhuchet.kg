import type { Db } from '@buhuchet/db';
import { describe, expect, it } from 'vitest';
import type { Job } from '../deps';
import { siteAppealRepeatJob } from '../modules/site/jobs';
import { bellDayJob } from '../modules/telegram/bell-day';
import { contractorDebtJob } from '../modules/telegram/client/debt';
import { contractorPayJob } from '../modules/telegram/client/pay';
import { createTestDeps } from '../testing';
import { subsRemindersJob } from './subscriptions';

/*
 * Задачи «каждые 5 минут» читают словарь (и шаблоны) только когда кому-то пора (трафик базы стенда,
 * 20.12.2026, docs/typical-mistakes.md № 154): новый экземпляр функции на Vercel читает словарь из базы
 * целиком — около 1,2 МБ, — и запуск, которому некому отправлять, не должен его трогать.
 */

/** Строка `app.job_org_times` (`org` — ответ `app.site_appeal_repeat_orgs`): времена организации «ЧЧ:ММ», пусто — по умолчанию. */
type TimesRow = {
  org_id: string;
  org?: string;
  digest_at: string | null;
  pay_at: string | null;
  fee_at: string | null;
  series: boolean;
};

/** База задач: отвечает только на запрос времён организаций, всё остальное падает. */
function timesDb(rows: TimesRow[]): Db {
  return new Proxy({} as Db, {
    get(_target, prop) {
      if (prop === 'execute') return () => Promise.resolve(rows);
      // Сразу ошибка, а не отклонённое обещание: цепочка запроса (`select().from()`) его бы потеряла.
      return () => {
        throw new Error('база недоступна в этом тесте');
      };
    },
  });
}

/** Соединение словаря-ловушка: считает, сколько раз к нему обратились. */
function textsTrap() {
  let touched = 0;
  const db = new Proxy({} as Db, {
    get() {
      touched += 1;
      return () => {
        throw new Error('словарь читать не нужно');
      };
    },
  });
  return { db, touched: () => touched };
}

// 11:05 по Бишкеку — запуск расписания «каждые 5 минут».
const SLOT = new Date('2026-10-18T05:05:00Z');
const ORG = '00000000-0000-4000-8000-0000000000aa';
const JOBS: [string, Job][] = [
  ['contractor-page.telegram-pay', contractorPayJob],
  ['contractor-page.telegram-debt', contractorDebtJob],
  ['telegram.bell-day', bellDayJob],
  ['subs.reminders', subsRemindersJob('http://localhost:3000')],
  ['site.appeal-repeat', siteAppealRepeatJob('http://localhost:3000')],
];

describe('задачи «каждые 5 минут»: словарь — только когда кому-то пора', () => {
  it.each(JOBS)('%s: никому не пора — словарь и шаблоны не читаются', async (_name, job) => {
    const texts = textsTrap();
    // Час напоминаний 09:00, «К оплате» и «Оплата за обслуживание» — по умолчанию (10:00).
    const db = timesDb([
      { org_id: ORG, digest_at: '09:00', pay_at: null, fee_at: null, series: false },
    ]);
    const deps = createTestDeps({ db, textsDb: texts.db });
    const done = await job.run(deps, SLOT);
    expect(done ?? 0).toBe(0);
    expect(texts.touched()).toBe(0);
  });

  it.each(JOBS)('%s: организации пора — задача берёт словарь', async (_name, job) => {
    const texts = textsTrap();
    const db = timesDb([
      {
        org_id: ORG,
        org: ORG,
        digest_at: '11:05',
        pay_at: '11:05',
        fee_at: '11:05',
        series: false,
      },
    ]);
    const deps = createTestDeps({ db, textsDb: texts.db });
    await expect(job.run(deps, SLOT)).rejects.toThrow();
    expect(texts.touched()).toBeGreaterThan(0);
  });
});
