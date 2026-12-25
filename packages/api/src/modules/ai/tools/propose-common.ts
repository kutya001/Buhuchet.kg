import { aiContractorsByInn, type Tx } from '@buhuchet/db';
import { AI_PROPOSAL_LINES_MAX } from '@buhuchet/shared';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Tr } from '../tool';

export { AI_PROPOSAL_LINES_MAX };

/** ИНН от ИИ: в файлах он бывает с пробелами и потерянным нулём впереди — ноль ИИ возвращает сам. */
export const innArg = z
  .string()
  .trim()
  .regex(/^\d{14}$/, 'ИНН — 14 цифр')
  .describe('ИНН контрагента, 14 цифр строкой, с нулём впереди');

export interface InnContractor {
  id: string;
  name: string;
  inn: string;
}

/**
 * Контрагенты строк по ИНН: только из области сотрудника и не из архива. Чужой и несуществующий ИНН — одна и
 * та же причина: по ответу не узнать, что контрагент есть у другого сотрудника.
 */
export async function contractorsOf(
  tx: Tx,
  inns: readonly string[],
  scope: SQL | undefined,
  t: Tr,
): Promise<(inn: string) => InnContractor | string> {
  const rows = await aiContractorsByInn(tx, [...new Set(inns)], scope);
  const byInn = new Map(rows.map((r) => [r.inn, r]));
  return (inn) => {
    const cp = byInn.get(inn);
    if (!cp) return t('ai.prop.skip.inn', { инн: inn });
    return cp.archived ? t('ai.prop.skip.archived', { кто: cp.name }) : cp;
  };
}

/** Сравнение названий от ИИ с названиями на платформе: без регистра, кавычек и лишних пробелов. */
export const sameName = (a: string, b: string) => plain(a) === plain(b);
const plain = (s: string) =>
  s
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[«»"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
