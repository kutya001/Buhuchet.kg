import { describe, expect, it } from 'vitest';
import { ownerChangeHistoryText, type OwnerChangeFacts } from './owner-change';

const facts: OwnerChangeFacts = {
  from: { fullName: 'Старый Владелец', login: 'old' },
  to: { fullName: 'Новый Владелец', login: 'new' },
  reason: 'Приказ № 5',
  mode: 'keep',
  roleName: 'Бухгалтер',
  held: null,
  sessions: 1,
  ai: 0,
  proposals: 0,
  tokens: 0,
  links: 0,
};
const text = (over: Partial<OwnerChangeFacts> = {}) =>
  ownerChangeHistoryText({ ...facts, ...over }).replaceAll('\u00a0', ' ');

describe('строка истории о смене владельца', () => {
  it('прежний оставлен сотрудником — о передаче дел ни слова', () => {
    expect(text()).toBe(
      'Владелец организации сменён: Старый Владелец (old) → Новый Владелец (new). Основание: Приказ № 5. ' +
        'Прежний владелец: оставлен сотрудником, роль «Бухгалтер». Закрыто сеансов — 1, подключений ИИ — 0, ' +
        'отменено предложений ИИ — 0, отозвано токенов — 0, ссылок — 0',
    );
  });

  it('прежний отключён — что перешло новому, деньги в сомах', () => {
    expect(
      text({
        mode: 'off',
        held: { contractors: 2, reports: 3, tasks: 4, series: 1, projects: 2, money: 125_050 },
      }),
    ).toContain(
      'Прежний владелец: отключён, роль «Бухгалтер»; новому владельцу переданы контрагенты — 2, ' +
        'незавершённые отчёты — 3, открытые задачи — 4, серии задач — 1, проекты — 2, остаток на налоги — 1 250,50 сом. ',
    );
  });
});
