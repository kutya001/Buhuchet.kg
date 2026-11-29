import { parsePgSql } from '@buhuchet/adapters/sql-parser';
import {
  dmQueryParseText,
  dmQueryProblem,
  dmRuleQueryProblem,
  dmSqlDeniedWord,
  dmSqlRules,
  type DmQueryProblem,
  type DmSqlMode,
  type DmSqlRuleProblem,
} from '@buhuchet/domain';

/**
 * Проверка текста запроса разборщиком PostgreSQL (доработки 27.11.2026: консоль запросов, блок 2,
 * пункты 5–8; этап 0, П2; docs/decisions.md п. О-68): консоль — `console`, шаблоны и токены — `template`.
 * Разбор — до транзакции и до места запуска: в базу ничего не уходит.
 */
export type DmRulesOutcome =
  | { ok: true }
  | { ok: false; problem: DmSqlRuleProblem }
  /** Разборщика нет (worker без wasm): решает вызывающий. */
  | { ok: false; unavailable: true; message: string };

/** Разобрать готовый текст (параметры уже `$n`) и проверить правилами вида. */
export async function dmCheckRules(text: string, mode: DmSqlMode): Promise<DmRulesOutcome> {
  const parsed = await parsePgSql(text);
  if (!parsed.ok) {
    if (parsed.unavailable) return { ok: false, unavailable: true, message: parsed.message };
    return {
      ok: false,
      problem: { code: 'syntax', message: parsed.message, position: parsed.position },
    };
  }
  const problem = dmSqlRules(parsed.tree, mode);
  return problem ? { ok: false, problem } : { ok: true };
}

/**
 * Что не так с текстом шаблона: проверка окна (`dmQueryProblem`), потом разборщик по правилам шаблонов
 * (список разрешённых функций, без системных таблиц, записи и блокировок). Разборщика нет — отказ
 * `syntax`: сохранить непроверенный текст нельзя (сайт разборщик загружает всегда).
 */
export async function dmTemplateSqlProblem(query: string): Promise<DmQueryProblem | null> {
  const first = dmQueryProblem(query);
  if (first) return first;
  const text = dmQueryParseText(query);
  if (text === null) return { code: 'parens' };
  const out = await dmCheckRules(text, 'template');
  if (out.ok) return null;
  if ('unavailable' in out) return { code: 'syntax', error: out.message };
  return dmRuleQueryProblem(out.problem);
}

/**
 * Опубликованный шаблон перед запуском («Вывод», токен, ночная проверка) — те же правила, что при
 * сохранении шаблона: нельзя и консоли (`console`: ожидание, блокировки, запрос из строки, запись) и
 * функции не из списка шаблонов (`template`) — отказ. Отказ по списку включён после сверки журнала
 * стенда и рабочего сайта: ни один опубликованный шаблон под него не попал (docs/deviations.md
 * п. О-102). Разборщика нет (worker) — `onUnavailable` (строка журнала) и запасная проверка по словам
 * `dmSqlDeniedWord`: ожидание, блокировки и запрос из строки не пройдут и там.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-102
export async function dmPublishedSqlProblem(
  text: string,
  onUnavailable: () => void,
): Promise<DmQueryProblem | null> {
  const parsed = await parsePgSql(text);
  if (!parsed.ok) {
    if (parsed.unavailable) {
      onUnavailable();
      const word = dmSqlDeniedWord(text);
      return word ? dmRuleQueryProblem(word) : null;
    }
    return { code: 'syntax', error: parsed.message };
  }
  const denied = dmSqlRules(parsed.tree, 'console') ?? dmSqlRules(parsed.tree, 'template');
  return denied ? dmRuleQueryProblem(denied) : null;
}
