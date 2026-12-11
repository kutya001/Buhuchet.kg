import { loadDatabaseConfig } from '@buhuchet/adapters/config';
import { DM_EXT_RUNS_PLATFORM, DM_LINK_RUN_SLOTS } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { DM_RUN_SLOTS } from './run';

/*
 * Долгие места «Витрины данных» против пула сайта (docs/decisions.md п. О-98): каждое держит соединение
 * до своего предела времени, а места — на весь сайт, пул — у одного экземпляра. Если все долгие запуски
 * пришли в один экземпляр, у обычных запросов должно остаться хотя бы одно соединение (п. О-46).
 */
describe('Витрина данных: места долгих запусков и пул сайта', () => {
  it('«Показать», токен, консоль и ссылки вместе меньше пула по умолчанию', () => {
    // Консоль — одно место на сайт (`DM_CONSOLE_SLOT`, субъект `site`).
    const CONSOLE = 1;
    const long = DM_RUN_SLOTS + DM_EXT_RUNS_PLATFORM + CONSOLE + DM_LINK_RUN_SLOTS;
    const pool = loadDatabaseConfig({
      APP_ENV: 'test',
      DATABASE_URL: 'postgres://pool-default',
    }).DATABASE_POOL_MAX;
    expect(long).toBe(5);
    expect(pool).toBeGreaterThan(long);
  });
});
