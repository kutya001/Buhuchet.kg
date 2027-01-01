import type { PayrollMessage } from '@buhuchet/domain';

/** Отказ правил зарплаты: код, ответ API, поле формы и подстановки текста `err.<код>`. */
export class PayrollError extends Error {
  constructor(
    readonly code: PayrollMessage,
    readonly status: 400 | 404 | 409 = 409,
    readonly field?: string,
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(code);
    this.name = 'PayrollError';
  }
}
