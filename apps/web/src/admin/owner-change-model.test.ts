import { defaultUiTexts } from '@buhuchet/domain';
import type { OwnerChangeInfo } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { nextOwner, ownerChangeLines, revokeOn, type OwnerChangeDraft } from './owner-change-model';

const t = makeTranslate(defaultUiTexts());

const info = {
  org: { name: 'ОсОО «Альфа»', version: 3, head: null },
  owner: {
    employeeId: 'o',
    fullName: 'Старый Владелец',
    login: 'old',
    version: 1,
    sessions: 2,
    ai: 1,
    telegram: true,
  },
  staff: [
    {
      employeeId: 'e',
      fullName: 'Новый Сотрудник',
      login: 'staff',
      version: 4,
      sessions: 1,
      ai: 1,
      role: 'Бухгалтер',
      balance: 0,
      temporaryPassword: false,
    },
  ],
  roles: [{ id: 'r', name: 'Бухгалтер' }],
  held: { contractors: 3, reports: 5, tasks: 2, series: 1, projects: 0, money: 125_050 },
  issued: { tokens: 1, links: 2 },
  phoneCodes: [],
} satisfies OwnerChangeInfo;

const draft = (over: Partial<OwnerChangeDraft> = {}): OwnerChangeDraft => ({
  mode: 'employee',
  employeeId: 'e',
  fullName: '',
  login: '',
  previous: 'off',
  roleId: 'r',
  reason: 'Приказ',
  revoke: null,
  setHead: true,
  ...over,
});
const lines = (d: OwnerChangeDraft, i: OwnerChangeInfo = info) =>
  ownerChangeLines(t, i, d).map((l) => l.text.replaceAll('\u00a0', ' '));

describe('окно подтверждения «Проверьте смену владельца»', () => {
  it('сотрудник, прежний отключается: дела, сеансы и ИИ обоих, отзыв токенов и ссылок', () => {
    expect(lines(draft())).toEqual([
      'Старый Владелец: учётная запись отключится, роль «Бухгалтер».',
      'Новому владельцу перейдут контрагенты — 3, незавершённые отчёты — 5, открытые задачи — 2, серии задач — 1, проекты — 0, остаток на налоги — 1 250,50 сом.',
      'Открытые сеансы закончатся: 3. Прежнему и новому владельцу нужно войти заново.',
      'Подключения ИИ обоих закроются: 2. Ждущие предложения ИИ отменятся.',
      'Будут отозваны API-токены — 1 и ссылки на дашборды — 2.',
      'Прежний владелец получит сообщение в Telegram.',
    ]);
  });

  it('новый человек, прежний остаётся: дела не переходят, токены работают, без Telegram — предупреждение', () => {
    const noTg = { ...info, owner: { ...info.owner, telegram: false } };
    expect(lines(draft({ mode: 'new', previous: 'keep' }), noTg)).toEqual([
      'Старый Владелец: останется сотрудником с ролью «Бухгалтер».',
      'Открытые сеансы закончатся: 2. Новый владелец войдёт с временным паролем.',
      'Подключения ИИ прежнего владельца закроются: 1. Ждущие предложения ИИ отменятся.',
      'API-токены и ссылки прежнего владельца продолжат работать: 3.',
      'У прежнего владельца Telegram не привязан: сообщение ему не уйдёт.',
    ]);
  });

  it('«Отозвать» следует за выбором, пока его не тронули; без токенов и ссылок строки нет', () => {
    expect(revokeOn(info, draft())).toBe(true);
    expect(revokeOn(info, draft({ previous: 'keep' }))).toBe(false);
    expect(revokeOn(info, draft({ previous: 'keep', revoke: true }))).toBe(true);
    const none = { ...info, issued: { tokens: 0, links: 0 } };
    expect(revokeOn(none, draft({ revoke: true }))).toBe(false);
    expect(lines(draft(), none).join(' ')).not.toContain('токены');
  });

  it('новый человек: ФИО без лишних пробелов, логин строчными', () => {
    expect(
      nextOwner(info, draft({ mode: 'new', fullName: ' Новая   Нурзат ', login: ' N.Novaya' })),
    ).toEqual({ fullName: 'Новая Нурзат', login: 'n.novaya' });
  });
});
