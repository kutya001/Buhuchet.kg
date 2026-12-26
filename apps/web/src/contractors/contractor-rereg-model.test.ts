import { defaultUiTexts, type PhoneCodeOption } from '@buhuchet/domain';
import type { Contractor } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { newDraft } from './contractor-form-model';
import { reregDraft, reregErrors, reregRequestOf, reregState } from './contractor-rereg-model';

// Доработки 26.12.2026, П6: форма новой карточки по старой (прототип modules/rereg.js `reregPrefill`, `reregChecks`).

const t = makeTranslate(defaultUiTexts());
const codes: PhoneCodeOption[] = [
  { cc: 'KG', code: '996', mask: 'XXX XXX XXX', active: true },
  { cc: 'KZ', code: '7', mask: 'XXX XXX XX XX', active: true },
];
const base = newDraft({
  kind: 'regular',
  today: '2026-12-26',
  formCode: 'ФОРМ-1',
  regimeCode: 'РЕЖ-01',
  responsibleId: 'me',
  phoneCc: 'KG',
});
const old = {
  id: 'old',
  kind: 'regular',
  name: 'ИП Старая',
  phone: '+996555100200',
  contact: 'Айгуль',
  head: 'Асанов А.',
  gked: { code: '47.11.0', name: 'Розница' },
  gkedExtra: [],
  bizSize: 'medium',
  bases: [{ code: 'b1', name: 'Импорт' }],
  responsible: { id: 'nurbek', shortName: 'Нурбек', active: true },
  tariff: { amount: 250_000, period: 'Y', validFrom: '2026-01-01' },
  needReceiptFile: true,
  needPayFile: false,
} as unknown as Contractor;
const o = { docs: false, from: '2027-01', codes, employees: [{ id: 'me' }, { id: 'nurbek' }] };

describe('форма перерегистрации', () => {
  it('переносит контакты, ответственного, тариф и вид деятельности; название, ИНН, форма и режим пустые', () => {
    const d = reregDraft(base, old, o);
    expect(d).toMatchObject({
      name: '',
      inn: '',
      formCode: '',
      regimeCode: '',
      taxOfficeCode: '',
      phone: { cc: 'KG', local: expect.stringContaining('555') },
      contact: 'Айгуль',
      head: 'Асанов А.',
      gked: { code: '47.11.0' },
      bizSize: 'medium',
      bases: ['b1'],
      responsibleId: 'nurbek',
      startDate: '2027-01-01',
      period: 'Y',
      firstMonth: 'full',
      needReceiptFile: true,
      needPayFile: false,
    });
    expect(d.fee.replace(/\s/g, '')).toBe('2500');
  });

  it('из свидетельства: форма, вид деятельности и директор — из документа, контакты — со старой', () => {
    const docs = {
      ...base,
      formCode: 'ФОРМ-2',
      gked: { code: '62.01', name: 'Софт' },
      head: 'Новый',
    };
    expect(reregDraft(docs, old, { ...o, docs: true })).toMatchObject({
      formCode: 'ФОРМ-2',
      regimeCode: 'РЕЖ-01',
      gked: { code: '62.01' },
      head: 'Новый',
      contact: 'Айгуль',
      responsibleId: 'nurbek',
    });
  });

  it('уволенного ответственного не ставит, без видимой ставки стоимость пустая', () => {
    const d = reregDraft(base, { ...old, tariff: null }, { ...o, employees: [{ id: 'me' }] });
    expect(d).toMatchObject({ responsibleId: 'me', fee: '', period: 'M' });
  });

  it('ошибки месяцев — у каждого поля своя, прошлый месяц требует причину', () => {
    const cx = { current: '2026-12', start: '2026-03', oneOff: false, past: true };
    const s = reregState('2026-12');
    expect(reregErrors(s, cx, t)).toEqual({});
    expect(reregErrors({ ...s, from: '', till: '' }, cx, t)).toEqual({
      'rereg.from': 'Укажите месяц',
      till: 'Укажите месяц',
    });
    expect(reregErrors({ ...s, from: '2026-02', till: '2026-02' }, cx, t)).toEqual({
      'rereg.from': 'Не раньше начала обслуживания старой карточки: март 2026',
      till: 'Не раньше начала обслуживания: март 2026',
      reregReason: 'Укажите причину: выбран прошлый месяц',
    });
    expect(reregErrors({ ...s, till: '2026-11', reason: 'позже' }, cx, t)).toEqual({});
    expect(reregErrors({ ...s, till: '2026-11' }, { ...cx, oneOff: true }, t)).toEqual({});
  });

  it('запрос — номер старой карточки, месяц, причина и чат', () => {
    expect(reregRequestOf(old, { ...reregState('2026-12'), reason: ' позже ' })).toEqual({
      contractorId: 'old',
      till: '2026-12',
      reason: 'позже',
      moveChat: true,
    });
  });
});
