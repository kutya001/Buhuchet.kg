import { describe, expect, it } from 'vitest';
import { botMessageProblem, botPlainText } from './bot-message';
import {
  bindingsBotMessage,
  loginRecipient,
  recipientLine,
  sentAsLine,
  TG_LINK_OFF_ACTION,
  withRecipientView,
  withSentAs,
  type BindingsTexts,
} from './bindings';

/*
 * Telegram с несколькими привязками (доработки 19.12.2026, П8): эталон — прототип v211 modules/tg-chat.js
 * (`tgToSet`, `tgLinksMsg`).
 */

const texts: BindingsTexts = {
  title: 'Мои подключения',
  count: (n) => `К этому Telegram подключено: ${n}`,
  who: 'Кто вы',
  where: 'Где',
  staff: 'Сотрудник',
  client: 'Клиент',
  admin: 'Администратор',
  platform: 'платформа Buhuchet.kg',
  off: (c) => `Отключить: ${c}`,
  offDone: '✓ Отключено',
  none: 'К этому Telegram пока ничего не подключено.',
};

describe('строка «кому» и подтверждение «от кого»', () => {
  it('как в прототипе tgToSet: сотрудник, клиент, администратор платформы', () => {
    expect(recipientLine({ kind: 'staff', org: 'Бухгалтер Плюс' })).toBe(
      '👤 Вам как сотруднику · Бухгалтер Плюс',
    );
    expect(recipientLine({ kind: 'client', contractor: 'ОсОО «Бишкек Стройсервис»' })).toBe(
      '🏢 Вам как клиенту · ОсОО «Бишкек Стройсервис»',
    );
    expect(recipientLine({ kind: 'admin' })).toBe('🛠 Вам как администратору платформы');
    expect(sentAsLine({ kind: 'staff', org: 'Бухгалтер Плюс' })).toBe(
      'Ответ отправлен как сотрудник Бухгалтер Плюс',
    );
    expect(sentAsLine({ kind: 'client', contractor: 'Алма' })).toBe('Отправлено как клиент Алма');
    expect(sentAsLine({ kind: 'admin' })).toBe('Отправлено как администратор платформы');
    expect(loginRecipient('Бухгалтер Плюс')).toEqual({ kind: 'staff', org: 'Бухгалтер Плюс' });
    expect(loginRecipient(null)).toEqual({ kind: 'admin' });
  });

  it('подтверждение дописывается к скрытому ответу только при нескольких привязках', () => {
    const to = { kind: 'client', contractor: 'Алма' } as const;
    expect(withSentAs('✓ Принято', to, false)).toBe('✓ Принято');
    expect(withSentAs(undefined, to, false)).toBeUndefined();
    expect(withSentAs('✓ Принято', to, true)).toBe('✓ Принято · Отправлено как клиент Алма');
    expect(withSentAs(undefined, to, true)).toBe('Отправлено как клиент Алма');
  });

  it('у сообщения с таблицами строка «кому» — первой: в заголовке, без него — в тексте', () => {
    const to = { kind: 'client', contractor: 'Алма' } as const;
    const withHead = withRecipientView({ heading: 'К оплате до 25.12.2026', text: 'Текст' }, to);
    expect(withHead.heading).toBe('🏢 Вам как клиенту · Алма\nК оплате до 25.12.2026');
    expect(withHead.text).toBe('Текст');
    expect(botPlainText(withHead).startsWith('🏢 Вам как клиенту · Алма')).toBe(true);
    expect(withRecipientView({ text: 'Текст' }, to).text).toBe('🏢 Вам как клиенту · Алма\nТекст');
    expect(withRecipientView({ tables: [] }, to).text).toBe('🏢 Вам как клиенту · Алма');
  });
});

describe('«Мои подключения» (прототип tgLinksMsg)', () => {
  it('таблица «Кто вы / Где» и «Отключить» у подключений контрагента', () => {
    const m = bindingsBotMessage(
      [
        { kind: 'staff', org: 'Бухгалтер Плюс', person: 'Эркин С.' },
        { kind: 'admin' },
        {
          kind: 'client',
          contractor: 'ОсОО «Бишкек Стройсервис»',
          linkId: '0b7c6f4e-2d1a-4c3b-9e8f-1a2b3c4d5e6f',
        },
      ],
      texts,
    );
    expect(m.heading).toBe('Мои подключения');
    expect(m.sub).toBe('К этому Telegram подключено: 3');
    expect(m.tables).toEqual([
      {
        head: ['Кто вы', 'Где'],
        rows: [
          ['Сотрудник', 'Бухгалтер Плюс · Эркин С.'],
          ['Администратор', 'платформа Buhuchet.kg'],
          ['Клиент', 'ОсОО «Бишкек Стройсервис»'],
        ],
      },
    ]);
    expect(m.buttons).toEqual([
      [
        {
          text: 'Отключить: ОсОО «Бишкек Стройсервис»',
          action: TG_LINK_OFF_ACTION,
          arg: '0b7c6f4e-2d1a-4c3b-9e8f-1a2b3c4d5e6f',
        },
      ],
    ]);
    expect(botMessageProblem(m)).toBeNull();
  });

  it('после «Отключить» нажатая кнопка — «✓ Отключено», погашена; остальные — как были', () => {
    const one = '0b7c6f4e-2d1a-4c3b-9e8f-1a2b3c4d5e6f';
    const two = '1c8d7a5f-3e2b-4d4c-8f90-2b3c4d5e6f70';
    const m = bindingsBotMessage(
      [
        { kind: 'client', contractor: 'Алма', linkId: one },
        { kind: 'client', contractor: 'Бишкек', linkId: two },
      ],
      texts,
      two,
    );
    expect(m.buttons).toEqual([
      [{ text: 'Отключить: Алма', action: TG_LINK_OFF_ACTION, arg: one }],
      [{ text: '✓ Отключено', action: TG_LINK_OFF_ACTION, arg: two, off: true }],
    ]);
  });

  it('длинное название на кнопке — не длиннее 40 знаков; без привязок — одна строка', () => {
    const m = bindingsBotMessage(
      [
        {
          kind: 'client',
          contractor: 'Общество с ограниченной ответственностью «Очень длинное название»',
          linkId: '0b7c6f4e-2d1a-4c3b-9e8f-1a2b3c4d5e6f',
        },
      ],
      texts,
    );
    const label = m.buttons![0]![0]!.text;
    expect(label.length).toBe(40);
    expect(label.endsWith('…')).toBe(true);
    expect(
      bindingsBotMessage([{ kind: 'staff', org: 'Бухгалтер Плюс', person: null }], texts),
    ).toMatchObject({ tables: [{ rows: [['Сотрудник', 'Бухгалтер Плюс']] }] });
    expect(bindingsBotMessage([], texts)).toEqual({
      text: 'К этому Telegram пока ничего не подключено.',
    });
  });
});
