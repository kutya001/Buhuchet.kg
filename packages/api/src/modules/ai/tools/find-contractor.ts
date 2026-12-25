import { ContractorList, type ContractorRow } from '@buhuchet/shared';
import { z } from 'zod';
import { AiToolError, type AiToolContext } from '../tool';
import { aiText, sameName } from './propose-common';

/** Контрагент словами: название, его часть или ИНН. */
export const contractorArg = aiText(200)
  .min(2)
  .describe('Контрагент: название, часть названия или ИНН цифрами');

const SHOW_MATCHES = 10;

/** Условие списка по названию или ИНН: столбцы — у списка контрагентов и у отчётов называются по-своему. */
export function contractorFilter(text: string, nameKey: 'name' | 'cp') {
  const digits = text.replace(/\s/g, '');
  return /^\d{4,}$/.test(digits)
    ? { inn: { type: 'text', q: digits } }
    : { [nameKey]: { type: 'text', q: nameCore(text) } };
}

/** Название без формы собственности и кавычек: «ОсОО «Ала-Тоо»» и «Ала-Тоо» ищут одно (прототип `aiCore`). */
export const nameCore = (text: string) =>
  text
    .replace(/^(осоо|оао|зао|ип)\s+/i, '')
    .replace(/[«»"]/g, '')
    .trim() || text;

/**
 * Один контрагент из доступных сотруднику. Чужой и несуществующий — один и тот же ответ. Подходят несколько —
 * ответ называет их, чтобы ИИ переспросил, а не угадал.
 */
export async function oneContractor(ctx: AiToolContext, text: string): Promise<ContractorRow> {
  const found = await ctx.get(ContractorList, '/contractors', {
    tab: 'all',
    size: 50,
    filters: JSON.stringify({
      ...contractorFilter(text, 'name'),
      service: { type: 'enum', vals: ['active', 'paused', 'archived'] },
    }),
  });
  const { items } = found;
  if (!items.length) throw new AiToolError(ctx.t('ai.cp.none', { что: text }));
  const live = items.filter((r) => r.serviceStatus !== 'archived');
  const pick =
    items.length === 1
      ? items
      : (one(items.filter((r) => sameName(r.name, text))) ?? (live.length === 1 ? live : items));
  if (pick.length === 1) return pick[0]!;
  throw new AiToolError(
    ctx.t('ai.cp.many', {
      что: text,
      кто: pick
        .slice(0, SHOW_MATCHES)
        .map((r) => `${r.name} (${r.inn})`)
        .join('; '),
    }),
  );
}

const one = <T>(rows: T[]) => (rows.length === 1 ? rows : null);

/** Месяц `ГГГГ-ММ`. */
export const monthArg = z
  .string()
  .regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Месяц — ГГГГ-ММ')
  .describe('Месяц, ГГГГ-ММ');
