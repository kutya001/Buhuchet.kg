import type { UiTextKey } from '@buhuchet/domain';

/** Код отказа — текст словаря `err.<код>`. */
export type FirmRefusalCode =
  Extract<UiTextKey, `err.firm_${string}`> extends `err.${infer C}` ? C : never;

/**
 * Отказ действия с деньгами фирмы: 400 — неверный ввод, 409 — не сейчас. `params` — подстановки текста
 * (`{amount}`, `{date}`).
 */
export class FirmRefusedError extends Error {
  constructor(
    readonly code: FirmRefusalCode,
    readonly status: 400 | 409 = 400,
    readonly field?: string,
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(`firm: ${code}`);
    this.name = 'FirmRefusedError';
  }
}
