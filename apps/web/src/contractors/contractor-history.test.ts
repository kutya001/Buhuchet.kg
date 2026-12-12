import { defaultUiTexts } from '@buhuchet/domain';
import type { ContractorHistory } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { contractorHistoryItem, contractorHistoryText } from './contractor-history';

// Вкладка «История» карточки контрагента (прототип contractor-card.js, `st.tab==='hist'`; ТЗ «История
// изменений»: что изменено, кто и когда).

const t = makeTranslate(defaultUiTexts());
/** Суммы на экране — с неразрывными пробелами; в ожиданиях — обычные. */
const plain = (s: string) => s.replace(/\u00a0/g, ' ');
type Entry = ContractorHistory['items'][number];

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const names = { [A]: 'Айгуль С.', [B]: 'Бакыт Т.' };

const entry = (over: Partial<Entry>): Entry => ({
  id: 1,
  at: '2026-10-18T04:30:00.000Z',
  actor: 'Эркин О.',
  entity: 'contractor',
  action: 'update',
  reason: null,
  changes: [],
  subject: null,
  ...over,
});

describe('история контрагента', () => {
  it('доработки 11.12.2026: место учёта — строкой сервера; месяц без обслуживания с галочками отчётов', () => {
    expect(
      contractorHistoryText(
        t,
        entry({
          changes: [
            {
              field: 'place',
              to: { text: 'Место учёта Первомайский р-н: по октябрь 2026', notRequired: 2 },
            },
          ],
        }),
        names,
      ),
    ).toBe('Место учёта Первомайский р-н: по октябрь 2026; отчётов «Не требуется»: 2');
    const feeOff = (to: object) =>
      plain(
        contractorHistoryText(
          t,
          entry({
            reason: 'каникулы',
            changes: [
              { field: 'feeOff', to: { on: ['2026-09'], off: [], cancelled: 0, ...to } },
              { field: 'feeDebt', from: 0, to: 0 },
            ],
          }),
          names,
        ),
      );
    expect(feeOff({ deleted: 1, notRequired: 1 })).toContain(
      'удалено отчётов «К сдаче»: 1; отчётов «Не требуется»: 1',
    );
    expect(feeOff({ withReports: true, notRequired: 0 })).toContain('отчёты создаются');
  });

  it('доработки 05.12.2026, П9: «Сменить ответственного» у отчётов — именами, а не номерами, и « · массовое изменение»', () => {
    expect(
      contractorHistoryText(
        t,
        entry({
          entity: 'report',
          subject: 'НДС 09.2026',
          changes: [
            { field: 'responsibleEmployeeId', from: A, to: B },
            { field: 'bulk', to: true },
          ],
        }),
        names,
      ),
    ).toBe('НДС 09.2026 · Ответственный: Айгуль С. → Бакыт Т. · массовое изменение');
  });

  it('«Изменить параметры» у выбранных (прототип v189): у контрагента и страницы — « · массовое изменение»', () => {
    const bulk = { field: 'bulk', to: true };
    expect(
      contractorHistoryText(
        t,
        entry({ changes: [{ field: 'responsibleEmployeeId', from: A, to: B }, bulk] }),
        names,
      ),
    ).toBe('Ответственный: Айгуль С. → Бакыт Т. · массовое изменение');
    expect(
      contractorHistoryText(
        t,
        entry({ changes: [{ field: 'paysTo', from: 'emp', to: 'org' }, bulk] }),
        names,
      ),
    ).toBe(`${t('cp.hist.pays_to', { to: t('money.cp.pays_to.org') })} · массовое изменение`);
    expect(
      contractorHistoryText(
        t,
        entry({ entity: 'contractor_page', action: 'page_off', changes: [bulk] }),
        names,
      ),
    ).toBe('Страница контрагента выключена · массовое изменение');
    expect(
      contractorHistoryText(
        t,
        entry({ entity: 'contractor_page', action: 'page_on', changes: [bulk] }),
        names,
      ),
    ).toBe('Страница контрагента включена: создан код доступа · массовое изменение');
    // Без пометки — как раньше.
    expect(
      contractorHistoryText(
        t,
        entry({ changes: [{ field: 'responsibleEmployeeId', from: A, to: B }] }),
        names,
      ),
    ).toBe('Ответственный: Айгуль С. → Бакыт Т.');
  });

  it('файл контрагента (вручную или из свидетельства и выписки): прикреплён и удалён — с именем файла', () => {
    const file = (action: Entry['action'], change: Entry['changes'][number]) =>
      contractorHistoryText(t, entry({ entity: 'file', action, changes: [change] }), names);
    expect(file('file_attach', { field: 'file', to: 'svid.pdf' })).toContain('svid.pdf');
    expect(file('file_delete', { field: 'file', from: 'vyp.pdf' })).toContain('vyp.pdf');
    expect(file('file_delete', { field: 'file', from: 'vyp.pdf' })).not.toBe(t('cp.hist.update'));
  });

  it("ссылка на дашборд на этого контрагента (доработки 11.12.2026: дашборды, блок 5, пункт 2; прототип v207 `log('cp', …)`): выдана и отозвана — с названием ссылки", () => {
    const link = (action: Entry['action']) =>
      contractorHistoryText(
        t,
        entry({ entity: 'dm_link', action, changes: [{ field: 'name', to: 'Для банка' }] }),
        names,
      );
    expect(link('create')).toBe('Выдана ссылка на дашборд «Для банка»');
    expect(link('dm_revoke')).toBe('Отозвана ссылка на дашборд «Для банка»');
  });

  it('файл вернул администратор платформы (пакет 2 от 20.11.2026, блок 5, пункт 4): у файла, отчёта и задачи — «Файл «…» возвращён администратором платформы»', () => {
    const restored = (over: Partial<Entry>) =>
      contractorHistoryText(
        t,
        entry({
          action: 'file_restore',
          actor: 'Администратор платформы',
          changes: [{ field: 'file', to: 'svid.pdf' }],
          ...over,
        }),
        names,
      );
    const text = 'Файл «svid.pdf» возвращён администратором платформы';
    expect(restored({ entity: 'file' })).toBe(text);
    expect(restored({ entity: 'report', subject: 'НДС 09.2026' })).toBe(`НДС 09.2026 · ${text}`);
    expect(restored({ entity: 'task', subject: 'Собрать первичку' })).toBe(text);
    expect(plain(restored({ entity: 'money_operation' }))).toContain(text);
    const item = contractorHistoryItem(
      t,
      entry({
        entity: 'file',
        action: 'file_restore',
        actor: 'Администратор платформы',
        changes: [{ field: 'file', to: 'svid.pdf' }],
      }),
      names,
    );
    expect(item.who).toBe('Администратор платформы');
  });

  it('создание, смена ответственного и статуса, остальные поля — «Изменено: …» без повторов', () => {
    expect(contractorHistoryText(t, entry({ action: 'create' }), names)).toBe('Контрагент создан');
    const text = contractorHistoryText(
      t,
      entry({
        changes: [
          { field: 'responsibleEmployeeId', from: A, to: B },
          { field: 'serviceStatus', from: 'active', to: 'paused' },
          { field: 'name', from: 'А', to: 'Б' },
          { field: 'contractNo', from: '1', to: '2' },
          { field: 'contractDate', from: null, to: '2026-10-01' },
          { field: 'phone', from: '1', to: '2' },
        ],
      }),
      names,
    );
    expect(text).toBe(
      'Ответственный: Айгуль С. → Бакыт Т.; Статус обслуживания: Обслуживается → Приостановлен; Изменено: название, договор, телефон',
    );
  });

  it('исправление даты начала (прототип v84): одной строкой с причиной; у разового — «первого обращения»', () => {
    const changes = [
      { field: 'startDate', from: '2026-05-15', to: '2026-03-02' },
      { field: 'startReason', to: 'внесли с ошибкой' },
    ];
    expect(contractorHistoryText(t, entry({ changes }), names)).toBe(
      'Дата начала обслуживания: 15.05.2026 → 02.03.2026. Причина: внесли с ошибкой',
    );
    expect(
      contractorHistoryText(
        t,
        entry({ changes: [...changes, { field: 'startKind', to: 'oneoff' }] }),
        names,
      ),
    ).toBe('Дата первого обращения: 15.05.2026 → 02.03.2026. Причина: внесли с ошибкой');
    // Сдвиг изменил начисления (доработки 10.12.2026, блок 2, пункт 7): долг «было → стало» той же строкой.
    expect(
      contractorHistoryText(
        t,
        entry({ changes: [...changes, { field: 'feeDebt', from: 0, to: 1_000_000 }] }),
        names,
      ).replace(/\u00a0/g, ' '),
    ).toBe(
      'Дата начала обслуживания: 15.05.2026 → 02.03.2026. Причина: внесли с ошибкой. Долг за обслуживание: 0 сом → 10 000 сом',
    );
    // Вместе с другими полями — в той же записи.
    expect(
      contractorHistoryText(
        t,
        entry({ changes: [{ field: 'head', from: '', to: 'Асанов' }, ...changes] }),
        names,
      ),
    ).toBe(
      'Дата начала обслуживания: 15.05.2026 → 02.03.2026. Причина: внесли с ошибкой; Изменено: руководитель',
    );
    // Дата без причины (перевод разового в постоянное) — как прежде.
    expect(contractorHistoryText(t, entry({ changes: [changes[0]!] }), names)).toBe(
      'Изменено: начало обслуживания',
    );
  });

  it('ответственного не было — «—»; причина — в скобках, запись только с причиной — сама причина', () => {
    expect(
      contractorHistoryText(
        t,
        entry({
          changes: [{ field: 'responsibleEmployeeId', from: null, to: A }],
          reason: 'передача дел',
        }),
        names,
      ),
    ).toBe('Ответственный: — → Айгуль С. (передача дел)');
    expect(
      contractorHistoryText(t, entry({ reason: 'Отмечен статус «Крупный» по УГНС' }), names),
    ).toBe('Отмечен статус «Крупный» по УГНС');
    expect(contractorHistoryText(t, entry({}), names)).toBe('Изменено');
    // Созданный загрузкой из Excel — одной строкой-причиной (прототип importDlg).
    expect(
      contractorHistoryText(
        t,
        entry({ action: 'create', reason: 'Создан загрузкой из Excel' }),
        names,
      ),
    ).toBe('Создан загрузкой из Excel');
  });

  it('подтверждение права на режим по ГКЭД (п. 58) — с вопросом', () => {
    expect(
      contractorHistoryText(
        t,
        entry({
          changes: [
            {
              field: 'gkedConfirmation',
              from: null,
              to: { ask: 'ГКЭД 96.02.0 нет в перечне для патента', by: 'Эркин О.' },
            },
          ],
        }),
        names,
      ),
    ).toBe('Подтверждено право на режим: «ГКЭД 96.02.0 нет в перечне для патента» — нет');
  });

  it('назначение: назначен, снят, изменены поля; задача — с названием', () => {
    const asg = (over: Partial<Entry>) =>
      contractorHistoryText(t, entry({ entity: 'assignment', subject: 'НДС', ...over }), names);
    expect(asg({ action: 'create' })).toBe('Назначен отчёт: НДС');
    // Из окна «Кто что сдаёт» (доработки 03.12.2026; прототип v184 mxAsgDlg).
    const past = (to: Record<string, string | number | boolean>, from = '2026-11-01') =>
      asg({
        action: 'create',
        changes: [
          { field: 'fromMonth', to: from },
          { field: 'past', to },
        ],
      });
    expect(past({ n: 1, period: 'M', marked: false })).toBe(
      'Назначен отчёт: НДС с ноября 2026; отчётов за прошлые периоды: 1',
    );
    expect(past({ n: 2, period: 'Q', marked: true }, '2026-07-01')).toBe(
      'Назначен отчёт: НДС с периода «III квартал 2026»; отчётов за прошлые периоды: 2 (отмечены сданными)',
    );
    expect(past({ n: 0, period: 'Y', marked: true }, '2025-01-01')).toBe(
      'Назначен отчёт: НДС с периода «2025 год»; отчётов за прошлые периоды: 0',
    );
    expect(asg({ changes: [{ field: 'endedOn', from: null, to: '2026-10-18' }] })).toBe(
      'Снят отчёт: НДС',
    );
    // Окно «Назначить отчёт нескольким контрагентам» (доработки 03.12.2026, часть Б, П1; прототип v189).
    const bulk = { field: 'bulk', to: true };
    expect(asg({ action: 'create', changes: [bulk] })).toBe(
      'Назначен отчёт: НДС · массовое назначение',
    );
    expect(
      asg({
        action: 'create',
        changes: [
          { field: 'fromMonth', to: '2026-07-01' },
          { field: 'past', to: { n: 3, period: 'M', marked: true } },
          bulk,
        ],
      }),
    ).toBe(
      'Назначен отчёт: НДС с июля 2026; отчётов за прошлые периоды: 3 (отмечены сданными) · массовое назначение',
    );
    const moved = (period: string, marked: boolean, from: string, to: string) =>
      asg({
        changes: [
          { field: 'fromMonth', from, to },
          { field: 'past', to: { n: 2, period, marked } },
          bulk,
        ],
      });
    expect(moved('M', false, '2026-09-01', '2026-07-01')).toBe(
      'Изменено назначение: НДС — с июля 2026 (было: с сентября 2026); отчётов за прошлые периоды: 2 · массовое назначение',
    );
    expect(moved('Q', true, '2026-07-01', '2026-01-01')).toBe(
      'Изменено назначение: НДС — с периода «I квартал 2026» (было: с периода «III квартал 2026»); отчётов за прошлые периоды: 2 (отмечены сданными) · массовое назначение',
    );
    expect(
      asg({
        changes: [
          { field: 'fromMonth', from: '2026-09-01', to: '2026-08-01' },
          { field: 'note', from: '', to: 'x' },
        ],
      }),
    ).toBe('Назначение НДС: с какого периода, примечание');
    expect(
      contractorHistoryText(
        t,
        entry({ entity: 'task', action: 'create', subject: 'Собрать первичку' }),
        names,
      ),
    ).toBe('Поставлена задача «Собрать первичку»');
  });

  it('правка и удаление ставки — с причиной в тексте (прототип v86)', () => {
    const was = { amount: 1_400_000, period: 'M', validFrom: '2026-11-01', firstMonth: 'full' };
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({
            reason: 'ставку внесли с ошибкой',
            changes: [
              {
                field: 'tariffEdited',
                from: was,
                to: {
                  amount: 1_500_000,
                  period: 'Y',
                  validFrom: '2026-12-01',
                  firstMonth: 'prorate',
                },
              },
            ],
          }),
          names,
        ),
      ),
    ).toBe(
      'Изменена ставка обслуживания: сумма 14 000 сом → 15 000 сом; периодичность: в год; ' +
        'действует с ноября 2026 → с декабря 2026; ' +
        'первый неполный месяц: Полный месяц → Пропорционально дням. Причина: ставку внесли с ошибкой',
    );
    // Изменилась только сумма: остальное в строку не попадает, причина — один раз.
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({
            reason: 'опечатка',
            changes: [{ field: 'tariffEdited', from: was, to: { ...was, amount: 1_450_000 } }],
          }),
          names,
        ),
      ),
    ).toBe('Изменена ставка обслуживания: сумма 14 000 сом → 14 500 сом. Причина: опечатка');
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({
            reason: 'внесли по ошибке',
            changes: [
              {
                field: 'tariffDeleted',
                from: { amount: 1_600_000, period: 'M', validFrom: '2027-01-01' },
              },
            ],
          }),
          names,
        ),
      ),
    ).toBe(
      'Удалена ставка 16 000 сом в месяц с января 2027 (ещё не действовала). Причина: внесли по ошибке',
    );
  });

  it('«Изменить параметры» у выбранных, параметры оплаты (доработки 10.12.2026, блок 1, пункт 4; прототип v202 `cpFeeDefs` `run`): пометка «массовое изменение» у ставки, первый месяц и день оплаты «было → стало»', () => {
    const text = (e: Partial<Entry>) => plain(contractorHistoryText(t, entry(e), names));
    const bulk = { field: 'bulk', to: true };
    expect(
      text({
        reason: 'Ставку забыли',
        changes: [
          {
            field: 'tariffAdded',
            to: { amount: 500_000, period: 'M', validFrom: '2026-08-01', note: '', back: true },
          },
          { field: 'feeDebt', from: 0, to: 1_500_000 },
          bulk,
        ],
      }),
    ).toBe(
      'Новая ставка 5 000 сом в месяц с августа 2026 (задним числом). Причина: Ставку забыли. ' +
        'Долг за обслуживание: 0 сом → 15 000 сом · массовое изменение',
    );
    expect(
      text({
        changes: [
          { field: 'firstMonthMode', from: 'full', to: 'next' },
          { field: 'feeDebt', from: 12_000_000, to: 9_000_000 },
          bulk,
        ],
      }),
    ).toBe(
      'Первый неполный месяц: Полный месяц → Со следующего месяца. Долг за обслуживание: ' +
        '120 000 сом → 90 000 сом · массовое изменение',
    );
    expect(text({ changes: [{ field: 'feeDay', from: 15, to: 20 }, bulk] })).toBe(
      'День оплаты обслуживания: 15 → 20 · массовое изменение',
    );
    expect(
      text({
        reason: 'Каникулы',
        changes: [
          {
            field: 'feeOff',
            to: { on: ['2026-09'], off: [], notRequired: 0, cancelled: 0, restored: 0 },
          },
          { field: 'feeDebt', from: 12_000_000, to: 9_000_000 },
          bulk,
        ],
      }),
    ).toBe(
      'сентябрь 2026 — без обслуживания. Причина: Каникулы. Долг за обслуживание: 120 000 сом → ' +
        '90 000 сом · массовое изменение',
    );
  });

  it('ставка с прошлых месяцев (доработки 10.12.2026, блок 2, пункт 8; прототип v202 `feeRateDlg`, `tariffEditDlg`): «(задним числом)», галочка, причина и долг «было → стало»', () => {
    const text = (e: Partial<Entry>) => plain(contractorHistoryText(t, entry(e), names));
    const debt = { field: 'feeDebt', from: 0, to: 1_000_000 };
    const added = (back: boolean) => ({
      field: 'tariffAdded',
      to: {
        amount: 500_000,
        period: 'M',
        validFrom: '2026-11-01',
        note: '',
        ...(back ? { back } : {}),
      },
    });
    expect(text({ reason: 'не внесли при заведении', changes: [added(true), debt] })).toBe(
      'Новая ставка 5 000 сом в месяц с ноября 2026 (задним числом). Причина: не внесли при заведении. ' +
        'Долг за обслуживание: 0 сом → 10 000 сом',
    );
    // С галочкой «Начислить и за месяцы до заведения» — её строкой; будущая ставка без причины.
    expect(
      text({
        changes: [
          added(false),
          { field: 'feeFromStart', from: false, to: '2026-01-01' },
          { ...debt, to: 0 },
        ],
      }),
    ).toBe(
      'Новая ставка 5 000 сом в месяц с ноября 2026; начисления и за месяцы до заведения в программе, ' +
        'с января 2026. Долг за обслуживание: 0 сом → 0 сом',
    );
    // Ставку месяца изменили окном «Новая ставка» — с месяцем и «(задним числом)», как в прототипе.
    const was = { amount: 500_000, period: 'M', validFrom: '2026-10-01' };
    expect(
      text({
        reason: 'договорились',
        changes: [
          {
            field: 'tariffEdited',
            from: was,
            to: { ...was, amount: 600_000, rate: true, back: true },
          },
          { field: 'feeDebt', from: 500_000, to: 800_000 },
        ],
      }),
    ).toBe(
      'Изменена ставка с октября 2026: 5 000 сом в месяц → 6 000 сом в месяц (задним числом). ' +
        'Причина: договорились. Долг за обслуживание: 5 000 сом → 8 000 сом',
    );
    // «Изменить ставку» со снятой галочкой — перечнем полей и строкой галочки.
    expect(
      text({
        reason: 'ошиблись',
        changes: [
          { field: 'tariffEdited', from: was, to: { ...was, amount: 450_000 } },
          { field: 'feeFromStart', from: '2026-01-01', to: false },
          { field: 'feeDebt', from: 800_000, to: 300_000 },
        ],
      }),
    ).toBe(
      'Изменена ставка обслуживания: сумма 5 000 сом → 4 500 сом; начисления за месяцы до заведения в ' +
        'программе убраны. Причина: ошиблись. Долг за обслуживание: 8 000 сом → 3 000 сом',
    );
  });

  it('месяц без обслуживания и своя сумма (доработки 10.12.2026, блок 3; прототип v202 `feeOffDlg`, `feeOffListDlg`, `feeOwnDlg`): месяц, причина, долг и что стало с отчётами и задачами', () => {
    const text = (e: Partial<Entry>) => plain(contractorHistoryText(t, entry(e), names));
    const off = (to: Record<string, unknown>) => ({
      field: 'feeOff',
      to: { on: [], off: [], notRequired: 0, cancelled: 0, restored: 0, ...to },
    });
    const debt = (from: number, to: number) => ({ field: 'feeDebt', from, to });
    expect(
      text({
        reason: 'клиент не работал',
        changes: [off({ on: ['2026-09'], notRequired: 2, cancelled: 1 }), debt(900_000, 600_000)],
      }),
    ).toBe(
      'сентябрь 2026 — без обслуживания. Причина: клиент не работал. Долг за обслуживание: 9 000 сом → ' +
        '6 000 сом; отчётов «Не требуется»: 2; задач отменено: 1',
    );
    expect(
      text({
        reason: 'ошибка',
        changes: [off({ off: ['2026-09'], restored: 1 }), debt(600_000, 900_000)],
      }),
    ).toBe(
      'сентябрь 2026 — обслуживание возвращено. Причина: ошибка. Долг за обслуживание: 6 000 сом → ' +
        '9 000 сом; отчётов снова к сдаче: 1',
    );
    // «Месяцы без обслуживания» — перечнем.
    expect(
      text({
        reason: 'каникулы',
        changes: [off({ on: ['2026-12', '2027-01'], off: ['2026-08'] }), debt(0, 0)],
      }),
    ).toBe(
      'Без обслуживания: декабрь 2026, январь 2027; Обслуживание возвращено: август 2026. ' +
        'Причина: каникулы. Долг за обслуживание: 0 сом → 0 сом',
    );
    expect(
      text({
        reason: 'скидка',
        changes: [
          {
            field: 'feeOwn',
            from: null,
            to: { month: '2026-08', amount: 100_000, rate: 300_000 },
          },
          debt(900_000, 700_000),
        ],
      }),
    ).toBe(
      'Своя сумма за август 2026: 1 000 сом (по ставке 3 000 сом). Причина: скидка. ' +
        'Долг за обслуживание: 9 000 сом → 7 000 сом',
    );
    expect(
      text({
        reason: 'по ставке',
        changes: [
          {
            field: 'feeOwn',
            from: { month: '2026-08', amount: 100_000 },
            to: { month: '2026-08', amount: null, rate: 300_000 },
          },
          debt(700_000, 700_000),
        ],
      }),
    ).toBe(
      'август 2026: сумма снова по ставке (3 000 сом). Причина: по ставке. ' +
        'Долг за обслуживание: 7 000 сом → 7 000 сом',
    );
  });

  it('плата за обслуживание: ставка, «одной суммой», напоминание, оплата и её файл (задача 2.21)', () => {
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({
            changes: [
              {
                field: 'tariffAdded',
                to: { amount: 1_600_000, period: 'M', validFrom: '2026-11-01', note: '' },
              },
            ],
          }),
          names,
        ),
      ),
    ).toBe('Новая ставка 16 000 сом в месяц с ноября 2026');
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({ changes: [{ field: 'oneSum', from: false, to: true }] }),
          names,
        ),
      ),
    ).toBe('Отмечено: платит одной суммой (налоги и обслуживание)');
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({ changes: [{ field: 'oneSum', from: true, to: false }] }),
          names,
        ),
      ),
    ).toBe('Снята отметка «Платит одной суммой»');
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({ action: 'remind', changes: [{ field: 'feeReminder' }] }),
          names,
        ),
      ),
    ).toBe('Напоминание в WhatsApp о долге за обслуживание');
    // «Скопировать для клиента» (задача К4; прототип v94 `rmPayMount`).
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({
            action: 'pay_text_copy',
            changes: [{ field: 'payText', to: { month: '2026-10', total: 500_000 } }],
          }),
          names,
        ),
      ),
    ).toBe('Скопирован текст «К оплате» за октябрь 2026: 5 000 сом');
    const pay = (allocation: unknown, amount = 1_600_000) =>
      plain(
        contractorHistoryText(
          t,
          entry({
            entity: 'fee_payment',
            action: 'create',
            changes: [
              { field: 'amount', to: amount },
              { field: 'paidOn', to: '2026-10-18' },
              { field: 'allocation', to: allocation },
              { field: 'to', to: 'Счёт организации' },
            ],
          }),
          names,
        ),
      );
    expect(pay([{ month: '2026-09', amount: 1_400_000 }])).toBe(
      'Оплата за обслуживание 16 000 сом: сентябрь 2026 — 14 000, аванс — 2 000',
    );
    expect(pay([], 500_000)).toBe('Оплата за обслуживание 5 000 сом: аванс — 5 000');
  });

  it('поступление с частью за обслуживание: общая сумма и строки обслуживания (задача 2.21)', () => {
    const changes = [
      { field: 'kind', to: 'in' },
      { field: 'total', to: 500_000 },
      { field: 'opDate', to: '2026-10-18' },
      { field: 'allocations', to: [{ report: 'НДС 09.2026', amount: 300_000 }] },
      { field: 'feeTotal', to: 1_400_000 },
      { field: 'feeAllocations', to: [{ month: '2026-10', amount: 1_400_000 }] },
    ];
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({ entity: 'money_operation', action: 'create', changes }),
          names,
        ),
      ),
    ).toBe(
      'Поступление 19 000 сом: НДС 09.2026 — 3 000, обслуживание октябрь 2026 — 14 000, аванс — 2 000',
    );
    // Без права «Видеть плату» сервер не отдаёт части за обслуживание — только налоговая часть.
    expect(
      plain(
        contractorHistoryText(
          t,
          entry({ entity: 'money_operation', action: 'create', changes: changes.slice(0, 4) }),
          names,
        ),
      ),
    ).toBe('Поступление 5 000 сом: НДС 09.2026 — 3 000, аванс — 2 000');
  });

  it('запись ленты: дата и время по Бишкеку, кто; без автора — «Система»', () => {
    const item = contractorHistoryItem(t, entry({ action: 'create', actor: null }), names);
    expect(item).toMatchObject({
      id: '1',
      date: '18.10.2026',
      time: '10:30',
      text: 'Контрагент создан',
      who: 'Система',
      via: null,
    });
  });

  it('действие из чата бота — отметка «через Telegram» (прототип histVia)', () => {
    const item = contractorHistoryItem(t, entry({ action: 'create', via: 'telegram' }), names);
    expect(item.via).toBe('через Telegram');
  });
});
