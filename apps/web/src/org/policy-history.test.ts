import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { policyHistoryItem } from './policy-history';

// «История изменений учётной политики» словами, как записи прототипа (modules/org.js,
// log('org', 'policy', …)): что изменено, было → стало, кто, когда.

const t = makeTranslate(defaultUiTexts());
const AT = '2026-10-26T04:05:00.000Z';

const item = (
  changes: { field: string; from?: unknown; to?: unknown }[],
  over: { action?: string; actor?: string | null; reason?: string | null } = {},
) => ({
  at: AT,
  actor: over.actor === undefined ? 'Садыков Э.' : over.actor,
  action: over.action ?? 'update',
  changes,
  reason: over.reason ?? null,
});

const text = (changes: Parameters<typeof item>[0], over?: Parameters<typeof item>[1]) =>
  policyHistoryItem(item(changes, over), 0, t).text;

describe('история учётной политики словами', () => {
  it('дата и время по Бишкеку, кто изменил', () => {
    const row = policyHistoryItem(item([{ field: 'taskConfirm', from: true, to: false }]), 3, t);
    expect(row).toMatchObject({ date: '26.10.2026', time: '10:05', who: 'Садыков Э.' });
    expect(row.id).toBe(`${AT}-3`);
    expect(policyHistoryItem(item([], { actor: null }), 0, t).who).toBe('Система');
  });

  it('функции: какие включены и какие отключены, в порядке списка', () => {
    expect(
      text([
        {
          field: 'features',
          from: { tasks: true, projects: false, taxpay: false },
          to: { tasks: false, projects: true, taxpay: false },
        },
      ]),
    ).toBe('Отключена функция «Задачи»; Включена функция «Проекты контрагентов»');
  });

  it('переключатели, дни и разделы страницы', () => {
    expect(
      text([
        { field: 'taskConfirm', from: true, to: false },
        { field: 'reportConfirm', from: false, to: true },
        { field: 'payBeforeSubmit', from: true, to: false },
      ]),
    ).toBe(
      'Задачи требуют подтверждения: выключено; Сдача отчётов требует подтверждения: включено; ' +
        'Сдача отчёта только после оплаты: выключено',
    );
    // Доработки 05.12.2026, П3 (прототип v195 polDiff) и сколько отчётов «В работе» стали «К сдаче».
    expect(
      text([
        { field: 'inWorkStatus', from: true, to: false },
        { field: 'inWorkReports', to: 2 },
        { field: 'partialPay', from: false, to: true },
      ]),
    ).toBe(
      'Статус «В работе» у отчётов: выключено; Отчёты «В работе» стали «К сдаче»: 2; ' +
        'Частичная оплата налога: включено',
    );
    // «Telegram контрагентов» (доработки 13.11.2026, К4; прототип pgTgOrgMount).
    expect(text([{ field: 'cpTgPay', from: false, to: true }])).toBe(
      'Отправлять «К оплате» контрагентам: включено',
    );
    expect(text([{ field: 'cpTgPay', from: true, to: false }])).toBe(
      'Отправлять «К оплате» контрагентам: выключено',
    );
    // «Напоминать контрагентам о долге» (доработки 13.11.2026, К5).
    expect(text([{ field: 'cpTgDebt', from: false, to: true }])).toBe(
      'Напоминать контрагентам о долге: включено',
    );
    expect(text([{ field: 'cpTgDebt', from: true, to: false }])).toBe(
      'Напоминать контрагентам о долге: выключено',
    );
    // Строки «К оплате» и «Оплата за обслуживание» (доработки 14.11.2026, блок 3; прототип v115):
    // дни до срока (форма слова — по последнему числу, порядок — от большего), время, день долга.
    expect(text([{ field: 'cpPayDays', from: [5], to: [1, 5] }])).toBe(
      '«К оплате»: дни за 5 дней → за 5, 1 день до срока',
    );
    expect(text([{ field: 'cpFeeDays', from: [5, 3], to: [2] }])).toBe(
      'Оплата за обслуживание: дни за 5, 3 дня → за 2 дня до срока',
    );
    expect(text([{ field: 'cpPayAt', from: '10:00', to: '09:30' }])).toBe(
      '«К оплате»: время 10:00 → 09:30',
    );
    expect(text([{ field: 'cpFeeAt', from: null, to: '18:45' }])).toBe(
      'Оплата за обслуживание: время — → 18:45',
    );
    expect(text([{ field: 'cpDebtWeekDay', from: 1, to: 5 }])).toBe(
      'Напоминание о долге: понедельник → пятница',
    );
    // «Контрагент может отправлять файлы» (доработки 14.11.2026, блок 2; прототип v112 `pol-cpup`).
    expect(text([{ field: 'cpFilesUpload', from: true, to: false }])).toBe(
      'Контрагент может отправлять файлы: выключено',
    );
    expect(text([{ field: 'cpFilesUpload', from: false, to: true }])).toBe(
      'Контрагент может отправлять файлы: включено',
    );
    // «Внешний доступ по API» (Витрина данных, блок 5, пункт 9; прототип v155 `dmApiMount`).
    expect(text([{ field: 'extApi', from: false, to: true }])).toBe(
      'Внешний доступ по API: включён',
    );
    expect(text([{ field: 'extApi', from: true, to: false }])).toBe(
      'Внешний доступ по API: выключен',
    );
    // «Дашборды по ссылке» (доработки 11.12.2026: дашборды, блок 5, пункт 10; прототип v207).
    expect(text([{ field: 'dashLinks', from: false, to: true }])).toBe(
      'Дашборды по ссылке: включены',
    );
    expect(text([{ field: 'dashLinks', from: true, to: false }])).toBe(
      'Дашборды по ссылке: выключены',
    );
    // Выключили подтверждение сдачи — сколько ждущих отчётов подтверждено (прототип repConfSet).
    expect(
      text([
        { field: 'reportConfirm', from: true, to: false },
        { field: 'confirmedReports', to: 3 },
      ]),
    ).toBe('Сдача отчётов требует подтверждения: выключено; считаются подтверждёнными: 3');
    // Было → стало, как требует ТЗ (docs/deviations.md, п. 37).
    expect(text([{ field: 'confirmWaitDays', from: 3, to: 5 }])).toBe(
      'Напоминание о неподтверждённой сдаче: через 3 → 5 дн.',
    );
    expect(text([{ field: 'remindDays', from: [7, 3], to: [14, 7, 3] }])).toBe(
      'Дни напоминаний: за 7, 3 → 14, 7, 3 дн.',
    );
    expect(text([{ field: 'remindDays', from: [7], to: [] }])).toBe(
      'Дни напоминаний: за 7 → — дн.',
    );
    expect(
      text([{ field: 'pageSections', from: ['pay', 'reports'], to: ['reports', 'contacts'] }]),
    ).toBe(
      'Страница контрагента: раздел «Куда переводить» не показывается; ' +
        'Страница контрагента: раздел «Контакты» показывается',
    );
  });

  it('создание — «Учётная политика по умолчанию»; причина — в скобках; чужие поля не показываются', () => {
    expect(text([], { action: 'create', actor: null })).toBe('Учётная политика по умолчанию');
    expect(
      text([{ field: 'features', from: {}, to: { tasks: true } }], { reason: 'по опроснику' }),
    ).toBe('Включена функция «Задачи» (по опроснику)');
    expect(text([{ field: 'timezone', from: 'Asia/Bishkek', to: 'Asia/Almaty' }])).toBe('');
  });

  it('опросник — одной строкой «по опроснику»: включены, выключены, подтверждение задач или «без изменений»', () => {
    expect(
      text([
        {
          field: 'features',
          from: { tasks: true, taxpay: false, finops: false, files: true },
          to: { tasks: true, taxpay: true, finops: true, files: false },
        },
        { field: 'taskConfirm', from: true, to: false },
        { field: 'quiz', to: 'first' },
      ]),
    ).toBe(
      'Учётная политика по опроснику: включены «Учёт оплаты налогов», ' +
        '«Финансовые операции по контрагентам»; выключены «Файлы в карточках»; ' +
        '«Задачи требуют подтверждения»: выключено',
    );
    expect(text([{ field: 'quiz', to: 'again' }])).toBe(
      'Учётная политика по опроснику (пройден заново): без изменений',
    );
  });

  it('доступы ИИ: роль, раздел и что с ним; режим «Делать сразу»', () => {
    expect(
      text([
        { field: 'aiAccess', from: {}, to: { all: {} } },
        {
          field: 'aiAccessLines',
          to: [
            { role: 'Бухгалтер', section: 'rep', what: 'r', on: false },
            { role: null, section: 'kpi', what: 'w', on: true },
            { role: 'Кассир', reset: true },
          ],
        },
        { field: 'aiFast', from: false, to: true },
      ]),
    ).toBe(
      'Доступы для ИИ, роль «Бухгалтер»: «Отчёты» — читать: нет; Доступы для ИИ, все роли: «Показатели» — предлагать изменения: да; Доступы для ИИ: роль «Кассир» — как у всех ролей; Режим «Делать сразу»: разрешён',
    );
  });

  it('«Что ИИ может менять»: действие, роли словами и предел в день (П13, П16)', () => {
    expect(
      text([
        { field: 'aiActs', from: {}, to: { rep_sum: ['x'] } },
        { field: 'aiActLines', to: [{ act: 'rep_sum', from: [], to: ['Бухгалтер'] }] },
        { field: 'aiDayLimit', from: 200, to: 50 },
      ]),
    ).toBe(
      'ИИ может: «Изменить сумму к уплате» — Никому → Бухгалтер; Предел изменений ИИ в день на сотрудника: 200 → 50',
    );
  });
  it('одобрение изменений ИИ в чате: включено и выключено (версия 224, П1)', () => {
    expect(text([{ field: 'aiChat', from: true, to: false }])).toBe(
      'Одобрение изменений ИИ в чате: выключено',
    );
    expect(text([{ field: 'aiChat', from: false, to: true }])).toBe(
      'Одобрение изменений ИИ в чате: включено',
    );
  });
});
