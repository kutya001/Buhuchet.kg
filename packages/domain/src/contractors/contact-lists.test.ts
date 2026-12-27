import { describe, expect, it } from 'vitest';
import { contactProblem, contractEnding, contractProblem, contractReminder } from './contact-lists';

const contact = { name: 'Осмонова Айжан', title: '', phone: '+996555100200', email: '' };

describe('контакты и договоры контрагента списком (П10)', () => {
  it('почта: обычные адреса проходят, длинная строка без адреса проверяется быстро', () => {
    const mail = (email: string) => contactProblem({ ...contact, email }, [], null)?.code ?? null;
    expect(mail('buh.osoo@mail.example.kg')).toBeNull();
    for (const bad of ['buh', 'buh@mail', 'buh@mail.', 'b h@mail.kg'])
      expect(mail(bad), bad).toBe('contact_email');
    const started = performance.now();
    expect(mail('!@!.'.repeat(50_000))).toBe('contact_email');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('контакт: имя, почта, повтор номера; у прежнего контакта без имени имя не требуется', () => {
    expect(contactProblem(contact, [], null)).toBeNull();
    expect(contactProblem({ ...contact, name: '' }, [], null)?.code).toBe('contact_name');
    expect(contactProblem({ ...contact, name: '' }, [], { name: '' })).toBeNull();
    expect(contactProblem({ ...contact, name: '', phone: '' }, [], { name: '' })?.code).toBe(
      'contact_name',
    );
    expect(contactProblem({ ...contact, email: 'почта' }, [], null)?.field).toBe('email');
    expect(contactProblem(contact, [{ phone: contact.phone }], null)?.code).toBe(
      'contact_phone_dup',
    );
    expect(contactProblem({ ...contact, phone: '' }, [{ phone: '' }], null)).toBeNull();
  });

  it('договор: номер, дата, срок не раньше даты', () => {
    const v = { no: '45/26', signedOn: '2026-02-01', endsOn: '2026-02-01' };
    expect(contractProblem(v, null)).toBeNull();
    expect(contractProblem({ ...v, endsOn: '2026-01-31' }, null)?.code).toBe('contract_ends');
    expect(contractProblem({ ...v, no: '' }, null)?.code).toBe('contract_no');
    expect(contractProblem({ ...v, no: '' }, { no: '', signedOn: null })).toBeNull();
    expect(contractProblem({ ...v, signedOn: null }, null)?.code).toBe('contract_date');
  });

  it('напоминание: за 30 дней и в последний день; плашка видна и после срока', () => {
    const today = '2026-10-18';
    expect(contractReminder('2026-11-18', today)).toBeNull();
    expect(contractReminder('2026-11-17', today)).toBe('30');
    expect(contractReminder('2026-10-19', today)).toBe('30');
    expect(contractReminder('2026-10-18', today)).toBe('0');
    expect(contractReminder('2026-10-17', today)).toBeNull();
    expect(contractEnding('2026-11-18', today)).toBe(false);
    expect(contractEnding('2026-11-17', today)).toBe(true);
    expect(contractEnding('2026-10-01', today)).toBe(true);
    expect(contractEnding(null, today)).toBe(false);
  });
});
