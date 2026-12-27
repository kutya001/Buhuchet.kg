import { describe, expect, it } from 'vitest';
import { outLinkOf } from './out-state';

describe('Ссылка на отчёт из ответа ИИ (версия 226)', () => {
  it('шаблон, организация и параметры; остальное в адресе не берётся', () => {
    const q = new URLSearchParams('tpl=dt-07&org=o-1&p.month=2026-11&p.cp=c-1&x=1');
    expect(outLinkOf(q)).toEqual({
      tpl: 'dt-07',
      org: 'o-1',
      params: { month: '2026-11', cp: 'c-1' },
    });
  });

  it('без организации — `null`; без шаблона ссылки нет', () => {
    expect(outLinkOf(new URLSearchParams('tpl=dt-07'))).toEqual({
      tpl: 'dt-07',
      org: null,
      params: {},
    });
    expect(outLinkOf(new URLSearchParams('org=o-1&p.month=2026-11'))).toBeNull();
  });
});
