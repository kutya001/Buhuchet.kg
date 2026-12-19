import { describe, expect, it } from 'vitest';
import { isDbUnavailable } from './db-outage';

/** Ошибка, как у postgres.js под drizzle и в сводке задачи: исходная — в `cause`. */
const wrapped = (cause: object) =>
  new Error('организаций с ошибкой: 1', {
    cause: Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('сбой'), cause),
    }),
  });

describe('сбой базы для запуска задач (доработки 19.12.2026, П3)', () => {
  it.each([
    ['соединение оборвалось', wrapped({ code: 'CONNECTION_CLOSED' })],
    ['соединение не открылось за предел', wrapped({ code: 'CONNECT_TIMEOUT' })],
    ['ошибка сети', wrapped({ code: 'ECONNREFUSED' })],
    ['класс SQLSTATE 08', wrapped({ code: '08006' })],
    ['база останавливается', wrapped({ code: '57P01' })],
    ['слишком много соединений', wrapped({ code: '53300' })],
    [
      'пул Supabase не выдал соединение',
      wrapped({ message: '(ECHECKOUTTIMEOUT) unable to check out connection from the pool' }),
    ],
    ['база закрыла соединение', wrapped({ severity: 'FATAL', code: 'XX000' })],
  ])('%s — база не ответила', (_name, err) => {
    expect(isDbUnavailable(err)).toBe(true);
  });

  it.each([
    ['предел долгого запроса самой задачи', wrapped({ severity: 'ERROR', code: '57014' })],
    ['нарушено ограничение', wrapped({ severity: 'ERROR', code: '23505' })],
    ['ошибка в коде', new TypeError('сбой разбора')],
    ['Telegram не ответил', new Error('fetch failed')],
    ['не объект', 'строка'],
    ['пусто', null],
  ])('%s — не сбой базы', (_name, err) => {
    expect(isDbUnavailable(err)).toBe(false);
  });
});
