import { MonthClosedError, RequestKeyConflictError } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { recordErrorResponse } from './errors';

// Аудит 06.12, Н-4 и Н-82: повтор по ключу с другими данными — 409 без подробностей о записи.

/** Ошибка драйвера, как её отдаёт drizzle: код и ограничение — в причине. */
const pg = (code: string, constraint: string) =>
  Object.assign(new Error('query failed'), {
    cause: { code, constraint_name: constraint, detail: 'Key (org_id, request_key)=(…)' },
  });

describe('ошибки записей в ответе API', () => {
  it('закрытый месяц «Учёта» — 409 с разделом, месяцем и текстом ошибки', () => {
    const err = new MonthClosedError('ops', '2026-11');
    expect(recordErrorResponse(err)).toMatchObject({
      status: 409,
      body: {
        error: {
          code: err.code,
          message: err.message,
          details: { section: 'ops', month: '2026-11' },
        },
      },
    });
    expect(err.message).toContain('Ноябрь 2026');
  });

  it('повтор ключа с другими данными и одновременный повтор с другим контрагентом — 409', () => {
    const conflict = {
      status: 409,
      body: {
        error: {
          code: 'request_key_conflict',
          message: 'Этот запрос уже выполнен с другими данными',
        },
      },
    };
    expect(recordErrorResponse(new RequestKeyConflictError())).toEqual(conflict);
    for (const index of [
      'money_operations_request_key',
      'fee_payments_request_key',
      'one_off_service_payments_request_key',
      'project_payments_request_key',
    ]) {
      expect(recordErrorResponse(pg('23505', index))).toEqual(conflict);
    }
  });

  it('другое нарушение уникальности — не 409 ключа, а обычная ошибка', () => {
    expect(recordErrorResponse(pg('23505', 'contractors_inn_key'))).toBeNull();
    expect(recordErrorResponse(pg('23503', 'money_operations_request_key'))).toBeNull();
  });
});
