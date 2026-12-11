import * as parser from '@buhuchet/adapters/sql-parser';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { dmPublishedSqlProblem, dmTemplateSqlProblem } from './sql-check';

// Разборщика нет (worker на VPS без wasm): опубликованный шаблон проверяется запасной проверкой по
// словам, сохранить шаблон нельзя (доработки 27.11.2026: консоль запросов, этап 0, П2).
// Подмена — `vi.spyOn` по пространству имён, не `vi.mock`: `src/test-setup.ts` через бота и страницу
// контрагента уже загрузил `sql-check` с настоящим разборщиком (docs/typical-mistakes.md № 78).

describe('проверка SQL без разборщика', () => {
  let parse: MockInstance<typeof parser.parsePgSql>;
  beforeEach(() => {
    parse = vi.spyOn(parser, 'parsePgSql').mockResolvedValue({
      ok: false,
      unavailable: true,
      message: 'нет разборщика',
      position: null,
    });
  });
  afterEach(() => {
    parse.mockRestore();
  });

  it('опубликованный шаблон: ожидание и блокировка — отказ, обычный запрос идёт; «нет разборщика» — в журнал', async () => {
    const miss = vi.fn();
    expect(await dmPublishedSqlProblem('select pg_sleep(20)', miss)).toEqual({
      code: 'forbidden',
      word: 'pg_sleep',
    });
    expect(await dmPublishedSqlProblem('select * from contractors for update', miss)).toEqual({
      code: 'lock',
    });
    expect(await dmPublishedSqlProblem('select count(*) from contractors', miss)).toBeNull();
    expect(miss).toHaveBeenCalledTimes(3);
    expect(parse).toHaveBeenCalledTimes(3);
  });

  it('сохранить шаблон без разборщика нельзя', async () => {
    expect(await dmTemplateSqlProblem('select 1 as n')).toEqual({
      code: 'syntax',
      error: 'нет разборщика',
    });
    expect(parse).toHaveBeenCalledTimes(1);
  });
});
