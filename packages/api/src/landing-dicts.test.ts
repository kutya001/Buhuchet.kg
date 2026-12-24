import {
  createTestDatabase,
  databaseAvailable,
  seedPhoneCodes,
  seedPlatformDictionaries,
} from '@buhuchet/db/testing';
import { describe, expect, it } from 'vitest';
import {
  LANDING_DICTS_STALE_MS,
  LANDING_DICTS_TTL_MS,
  landingDictsLoader,
  readLandingDicts,
  type LandingDicts,
} from './landing-dicts';

const dicts = (regimes: number): LandingDicts => ({
  numbers: { reportTypes: 120, regimes },
  prices: { seat: 10_000, step: 10, first: 50, plans: [] },
  codes: [
    { cc: 'KG', flag: '🇰🇬', name: 'Кыргызстан', code: '996', mask: 'XXX XXX XXX', active: true },
  ],
  videos: [],
});

describe('справочники лендинга (задача #165)', () => {
  it('из базы — не чаще раза в минуту, потом заново: правка администратора доходит до лендинга', async () => {
    let calls = 0;
    const load = landingDictsLoader(async () => dicts((calls += 1)));
    expect((await load(0)).numbers.regimes).toBe(1);
    expect((await load(LANDING_DICTS_TTL_MS - 1)).numbers.regimes).toBe(1);
    expect(calls).toBe(1);
    expect((await load(LANDING_DICTS_TTL_MS)).numbers.regimes).toBe(2);
    expect(calls).toBe(2);
  });

  it('неудачное чтение не запоминается — следующее открытие спрашивает базу снова', async () => {
    let fail = true;
    const load = landingDictsLoader(async () => {
      if (fail) throw new Error('база недоступна');
      return dicts(7);
    });
    await expect(load(0)).rejects.toThrow('база недоступна');
    fail = false;
    expect((await load(1)).numbers.regimes).toBe(7);
  });

  it('база молчит или отвечает ошибкой — страница открывается с прежними справочниками (п. О-109)', async () => {
    const answers: (() => Promise<LandingDicts>)[] = [
      async () => dicts(1),
      () => new Promise<never>(() => {}),
      () => Promise.reject(new Error('база недоступна')),
      async () => dicts(4),
    ];
    const reasons: string[] = [];
    const load = landingDictsLoader(() => answers.shift()!(), {
      waitMs: 20,
      onStale: (err) => reasons.push((err as Error).message),
    });
    expect((await load(0)).numbers.regimes).toBe(1);
    expect((await load(LANDING_DICTS_TTL_MS)).numbers.regimes).toBe(1);
    // Следующая попытка — через минуту: до неё гости базу не ждут.
    expect((await load(2 * LANDING_DICTS_TTL_MS - 1)).numbers.regimes).toBe(1);
    expect(answers).toHaveLength(2);
    expect((await load(2 * LANDING_DICTS_TTL_MS)).numbers.regimes).toBe(1);
    expect((await load(3 * LANDING_DICTS_TTL_MS)).numbers.regimes).toBe(4);
    expect(reasons).toEqual([expect.stringContaining('база не ответила'), 'база недоступна']);
  });

  it('прежние справочники старше суток не показываются: снятое видео и старая цена не живут без конца', async () => {
    let fail = false;
    const load = landingDictsLoader(async () => {
      if (fail) throw new Error('база недоступна');
      return dicts(1);
    });
    await load(0);
    fail = true;
    expect((await load(LANDING_DICTS_STALE_MS - 1)).numbers.regimes).toBe(1);
    await expect(load(LANDING_DICTS_STALE_MS + LANDING_DICTS_TTL_MS)).rejects.toThrow(
      'база недоступна',
    );
  });

  it('база молчит с первого открытия — ошибка по сроку, а не ожидание без конца; следующее открытие спрашивает снова', async () => {
    let silent = true;
    const load = landingDictsLoader(
      () => (silent ? new Promise<never>(() => {}) : Promise.resolve(dicts(7))),
      { waitMs: 20 },
    );
    await expect(load(0)).rejects.toThrow('база не ответила');
    silent = false;
    expect((await load(1)).numbers.regimes).toBe(7);
  });

  it.skipIf(!databaseAvailable())(
    'числа, цены и коды стран — из справочников платформы, роль приложения читает их без входа',
    async () => {
      const t = await createTestDatabase();
      try {
        await seedPlatformDictionaries(t.admin.db);
        await seedPhoneCodes(t.admin.db);
        const { numbers, prices, codes } = await readLandingDicts(t.app.db);
        // Цены — действующие «Цены и реквизиты»: 100 сом за клиента, пакеты по 10, первый месяц −50 %.
        expect(prices).toMatchObject({ seat: 10_000, step: 10, first: 50 });
        expect(prices.plans.map((x) => [x.months, x.discount])).toContainEqual([12, 20]);
        expect(numbers.reportTypes).toBeGreaterThan(100);
        expect(numbers.regimes).toBeGreaterThan(5);
        expect(codes[0]).toMatchObject({ cc: 'KG', code: '996', active: true });
      } finally {
        await t.drop();
      }
    },
  );
});
