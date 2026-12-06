import { OrganizationInputError } from '@buhuchet/db/organizations';
import { describe, expect, it } from 'vitest';
import { createWithFreeSlug, ORG_SLUG_TRIES } from './org-slug';

const taken = () => new OrganizationInputError('slug', 'Адрес занят');

describe('адрес новой организации: занят в ту же минуту — следующий свободный (аудит 06.12.2026, Н-40)', () => {
  it('отказ по адресу — повтор со следующим свободным, занятые из списка пропускаются', async () => {
    const tried: string[] = [];
    const result = await createWithFreeSlug('ОсОО «Альфа»', ['alfa-2'], async (slug) => {
      tried.push(slug);
      if (tried.length === 1) throw taken();
      return slug;
    });
    expect(tried).toEqual(['alfa', 'alfa-3']);
    expect(result).toBe('alfa-3');
  });

  it('другой отказ уходит сразу, без повтора', async () => {
    let calls = 0;
    const inn = new OrganizationInputError('inn', 'ИНН занят');
    await expect(
      createWithFreeSlug('Альфа', [], async () => {
        calls++;
        throw inn;
      }),
    ).rejects.toBe(inn);
    expect(calls).toBe(1);
  });

  it(`после ${ORG_SLUG_TRIES} попыток — отказ «адрес занят», как раньше`, async () => {
    const tried: string[] = [];
    await expect(
      createWithFreeSlug('Альфа', [], async (slug) => {
        tried.push(slug);
        throw taken();
      }),
    ).rejects.toBeInstanceOf(OrganizationInputError);
    expect(tried).toEqual(['alfa', 'alfa-2', 'alfa-3', 'alfa-4', 'alfa-5']);
  });
});
