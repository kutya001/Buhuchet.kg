import { defaultUiTexts } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import { pdictsHead } from './pdicts-head';
import {
  calendarHistoryText,
  dictHistoryItem,
  dictHistoryText,
  sectionHistoryText,
} from './dict-history';

// Админка → «Справочники платформы»: строки «Истории изменений» — как пишет прототип (pdLog), шапка
// вкладки — из раздела `dictGroups`.

const t = makeTranslate(defaultUiTexts());

const item = (patch: Partial<Parameters<typeof dictHistoryText>[1]>) => ({
  id: '1',
  at: '2026-10-27T06:30:00.000Z',
  actor: 'Администратор платформы',
  action: 'update',
  code: 'ОРГ-01',
  label: 'ГНС',
  changes: [],
  ...patch,
});

describe('«История изменений» справочника', () => {
  it('добавлено, удалено, переименовано, изменены поля', () => {
    expect(dictHistoryText('organs', item({ action: 'create' }), t)).toBe(
      'Органы: добавлено «ГНС»',
    );
    expect(dictHistoryText('forms', item({ action: 'delete', label: 'Фонд' }), t)).toBe(
      'Формы собственности: «Фонд» удалено',
    );
    const renamed = item({ changes: [{ field: 'name', from: 'ГНС', to: 'ГНС при МФ' }] });
    expect(dictHistoryText('organs', renamed, t)).toBe('Органы: «ГНС» → «ГНС при МФ»');
    const fields = item({ changes: [{ field: 'site', from: '', to: 'sti.gov.kg' }] });
    expect(dictHistoryText('organs', fields, t)).toBe('Органы: «ГНС» — изменены поля');
  });

  it('загрузка из Excel и её откат — одной строкой справочника', () => {
    const load = item({
      action: 'import',
      code: '',
      label: '',
      changes: [
        { field: 'added', to: 1 },
        { field: 'changed', to: 2 },
        { field: 'disabled', to: 0 },
      ],
    });
    expect(dictHistoryText('organs', load, t)).toBe(
      'Органы: загрузка из Excel — добавлено 1, изменено 2, отключено 0',
    );
    const rollback = item({
      action: 'rollback',
      code: '',
      label: '',
      changes: [{ field: 'loadedAt', to: '2026-10-29T20:30:00.000Z' }],
    });
    expect(dictHistoryText('types', rollback, t)).toBe(
      'Виды отчётов: загрузка от 30.10.2026 откачена',
    );
  });

  it('льгота: «изменено», после правки «Меняет сроки» — сколько отчётов пересчитано', () => {
    const benefit = (changes: Parameters<typeof item>[0]['changes']) =>
      dictHistoryText('benefits', item({ label: 'Крупный налогоплательщик', changes }), t);
    expect(benefit([{ field: 'gives', from: 'А', to: 'Б' }])).toBe(
      'Налоговые льготы и особые статусы: «Крупный налогоплательщик» изменено',
    );
    const due = { field: 'dueRules', from: [], to: [] };
    expect(benefit([due, { field: 'recalculated', to: 1 }])).toBe(
      'Налоговые льготы и особые статусы: «Крупный налогоплательщик» изменено, сроки по статусу пересчитаны у 1 отчёта',
    );
    expect(benefit([due, { field: 'recalculated', to: 0 }])).toBe(
      'Налоговые льготы и особые статусы: «Крупный налогоплательщик» изменено, сроки по статусу пересчитаны у 0 отчётов',
    );
    expect(
      benefit([
        { field: 'name', from: 'Крупный', to: 'Крупный налогоплательщик' },
        due,
        { field: 'recalculated', to: 3 },
      ]),
    ).toBe(
      'Налоговые льготы и особые статусы: «Крупный» → «Крупный налогоплательщик», сроки по статусу пересчитаны у 3 отчётов',
    );
  });

  it('вид отчёта: добавлен, удалён, каждое поле «было» → «стало», как в прототипе', () => {
    const names = new Map([
      ['ОРГ-01', 'ГНС'],
      ['ОРГ-02', 'Соцфонд'],
      ['РЕЖ-01', 'ОНР'],
    ]);
    const type = (patch: Parameters<typeof item>[0]) =>
      dictHistoryText('types', item({ code: 'nds', label: 'НДС', ...patch }), t, names);
    expect(type({ action: 'create' })).toBe('Виды отчётов: добавлен «НДС»');
    expect(type({ action: 'delete' })).toBe('Виды отчётов: удалён «НДС»');
    // Срок оплаты — одним полем, правилом целиком (сервер собирает его из полей до и после правки).
    const MONTHLY = {
      period: 'M',
      dueFrom: 'end',
      dueDay: 28,
      dueAfter: 1,
      dueMonth: null,
      oneOff: false,
      act: 'both',
    };
    expect(
      type({
        changes: [
          { field: 'dueDay', from: 25, to: 28 },
          { field: 'shortName', from: 'НДС', to: 'НДС-1' },
          { field: 'act', from: 'sub', to: 'both' },
          { field: 'authorityCode', from: 'ОРГ-01', to: 'ОРГ-02' },
          { field: 'regimes', from: [], to: ['РЕЖ-01'] },
          { field: 'shiftToWorkday', from: true, to: false },
          {
            field: 'pay',
            from: { ...MONTHLY, payDay: null, payAfter: null, payMonth: null },
            to: { ...MONTHLY, payDay: 20, payAfter: null, payMonth: null },
          },
          { field: 'paySchedule', from: null, to: [[3, 20]] },
          { field: 'payments', from: [], to: [{ name: 'НДС', authority: 'ОРГ-01', kbk: '' }] },
        ],
      }),
    ).toBe(
      'Виды отчётов: НДС — срок: число: «25» → «28»; кратко: «НДС» → «НДС-1»; что нужно сделать: «Сдача» → «Сдача + уплата»; орган: «ГНС» → «Соцфонд»; режимы: «» → «ОНР»; перенос срока: «да» → «нет»; срок оплаты: «как срок сдачи» → «до 20-го числа месяца после отчётного»; график оплаты: «один платёж» → «20.03»; что уплачивается: «» → «НДС (ГНС)»',
    );
    // Отключено и включено — общей строкой.
    expect(type({ changes: [{ field: 'active', from: true, to: false }] })).toBe(
      'Виды отчётов: «НДС» отключено (было: активно)',
    );
  });

  it('отключено и включено, перемещено по «№»', () => {
    const off = item({ changes: [{ field: 'active', from: true, to: false }] });
    expect(dictHistoryText('reasons', off, t)).toBe(
      'Причины изменения срока: «ГНС» отключено (было: активно)',
    );
    const on = item({ changes: [{ field: 'active', from: false, to: true }] });
    expect(dictHistoryText('reasons', on, t)).toContain('включено (было: отключено)');
    const moved = item({ changes: [{ field: 'n', from: 3, to: 2 }] });
    expect(dictHistoryText('organs', moved, t)).toBe('Органы: «ГНС» перемещено с № 3 на № 2');
  });

  it('режим — «изменено: N полей», основание — «изменено», код страны — было → стало', () => {
    const regime = item({
      label: 'ЕН',
      changes: [
        { field: 'fullName', from: 'Единый налог', to: 'Единый налог (ст. 418)' },
        { field: 'article', from: '418', to: '418–430' },
      ],
    });
    expect(dictHistoryText('regimes', regime, t)).toBe(
      'Режимы налогообложения: «ЕН» — изменено: 2 поля',
    );
    const base = item({ label: 'Есть НДС', changes: [{ field: 'types', from: [], to: ['nds'] }] });
    expect(dictHistoryText('bases', base, t)).toBe('Основания для отчётов: «Есть НДС» изменено');
    // Переименование видно, как требует ТЗ: «старое» → «новое».
    const regimeRenamed = item({
      label: 'ЕН (ст. 418)',
      changes: [
        { field: 'name', from: 'ЕН', to: 'ЕН (ст. 418)' },
        { field: 'article', from: '418', to: '418–430' },
      ],
    });
    expect(dictHistoryText('regimes', regimeRenamed, t)).toBe(
      'Режимы налогообложения: «ЕН» → «ЕН (ст. 418)»; изменено ещё: 1 поле',
    );
    const baseRenamed = item({
      label: 'Плательщик НДС',
      changes: [{ field: 'name', from: 'Есть НДС', to: 'Плательщик НДС' }],
    });
    expect(dictHistoryText('bases', baseRenamed, t)).toBe(
      'Основания для отчётов: «Есть НДС» → «Плательщик НДС»',
    );
    const phone = item({
      label: 'Кыргызстан',
      changes: [{ field: 'dialCode', from: '996', to: '997' }],
      summary: { from: 'Кыргызстан +996 XXX XXX XXX', to: 'Кыргызстан +997 XXX XXX XXX' },
    });
    expect(dictHistoryText('phones', phone, t)).toBe(
      'Коды стран: Кыргызстан +996 XXX XXX XXX → Кыргызстан +997 XXX XXX XXX',
    );
    const added = item({
      action: 'create',
      label: 'Монголия',
      changes: [
        { field: 'name', to: 'Монголия' },
        { field: 'dialCode', to: '976' },
      ],
    });
    expect(dictHistoryText('phones', added, t)).toBe('Коды стран: добавлено «Монголия» +976');
  });

  it('календарь: добавлен и удалён день; у рабочей субботы — «Рабочая суббота»', () => {
    const added = item({
      action: 'create',
      code: '2027-01-04',
      label: 'Перенос: Новый год',
      changes: [
        { field: 'kind', to: 'transfer' },
        { field: 'name', to: 'Перенос: Новый год' },
      ],
    });
    expect(calendarHistoryText(added, t)).toBe(
      'Календарь: добавлено «04.01.2027 Перенос: Новый год»',
    );
    const removed = item({
      action: 'delete',
      code: '2027-03-13',
      label: '',
      changes: [{ field: 'kind', from: 'workday' }],
    });
    expect(calendarHistoryText(removed, t)).toBe('Календарь: «13.03.2027 Рабочая суббота» удалено');
    expect(dictHistoryItem('calendar', added, t).text).toContain('добавлено «04.01.2027');
  });

  it('календарь: загружен файл года — с номером и датой приказа, только с номером, без приказа', () => {
    const load = (...order: { field: string; to: string }[]) =>
      calendarHistoryText(
        item({
          action: 'import',
          code: '',
          label: '',
          changes: [
            { field: 'year', to: 2027 },
            ...order,
            { field: 'added', to: 2 },
            { field: 'changed', to: 1 },
          ],
        }),
        t,
      );
    const no = { field: 'orderNo', to: '313' };
    expect(load(no, { field: 'orderDate', to: '2026-12-01' })).toBe(
      'Календарь: загружен файл 2027 года (приказ № 313 от 01.12.2026), изменено дней: 3',
    );
    expect(load(no)).toBe('Календарь: загружен файл 2027 года (приказ № 313), изменено дней: 3');
    expect(load()).toBe('Календарь: загружен файл 2027 года, изменено дней: 3');
  });

  it('УГНС: было и стало по изменённым полям; пустой код — «—»', () => {
    const changed = item({
      label: '002 Ленинский р-н',
      changes: [
        { field: 'gnsCode', from: null, to: '002' },
        { field: 'shortName', from: 'Ленинский', to: 'Ленинский р-н' },
      ],
    });
    expect(dictHistoryText('ugns', changed, t)).toBe(
      'УГНС: «002 Ленинский р-н» изменено. Было: — · Ленинский. Стало: 002 · Ленинский р-н',
    );
  });

  it('дата и время — по Бишкеку; без автора — «Система»', () => {
    const row = dictHistoryItem('organs', item({ action: 'create', actor: null }), t);
    expect(row).toMatchObject({ date: '27.10.2026', time: '12:30', who: 'Система' });
  });
});

describe('«История изменений» вкладок «ГКЭД» и «Налоги и ставки» (задачи 2.37 и 2.38)', () => {
  it('коды ГКЭД: добавлен, удалён, «Действует», изменён', () => {
    const code = { code: '69.20.8', label: 'Проверка', section: 'gked' as const };
    expect(dictHistoryText('gked', item({ ...code, action: 'create' }), t)).toBe(
      'ГКЭД: добавлен код 69.20.8 «Проверка»',
    );
    expect(sectionHistoryText(item({ ...code, action: 'delete' }), t)).toBe(
      'ГКЭД: удалён код 69.20.8 «Проверка»',
    );
    const off = item({ ...code, changes: [{ field: 'active', from: true, to: false }] });
    expect(sectionHistoryText(off, t)).toBe('ГКЭД: 69.20.8 — «Действует»: нет');
    const note = item({ ...code, changes: [{ field: 'note', from: '', to: 'Пример' }] });
    expect(sectionHistoryText(note, t)).toBe('ГКЭД: 69.20.8 изменён');
  });

  it('группа кодов: что изменилось — коды и действия; без них — «изменена»', () => {
    const group = { code: 'banks', label: 'Банки', section: 'gkgroups' as const };
    const changed = item({
      ...group,
      changes: [
        { field: 'codes', from: ['64.11', '64.19.1'], to: ['64.11'] },
        { field: 'en', from: 'ex', to: 'warn' },
      ],
    });
    expect(sectionHistoryText(changed, t)).toBe(
      'ГКЭД: группа кодов «Банки» изменена — коды 64.11; единый налог: Предупреждение',
    );
    const why = item({ ...group, changes: [{ field: 'why', from: '', to: 'НК' }] });
    expect(sectionHistoryText(why, t)).toBe('ГКЭД: группа кодов «Банки» изменена');
    expect(sectionHistoryText(item({ ...group, action: 'delete' }), t)).toBe(
      'ГКЭД: удалена группа кодов «Банки»',
    );
  });

  it('ставка единого налога: «Виды деятельности (ГКЭД)» было → стало; налог переименован', () => {
    const rate = item({
      code: 'ЕНС-01',
      label: 'Торговля',
      section: 'enrates',
      changes: [
        { field: 'gked', from: { in: ['47'], ex: [] }, to: { in: ['47', '46'], ex: ['47.30'] } },
      ],
    });
    expect(sectionHistoryText(rate, t)).toBe(
      'Ставки единого налога: ЕНС-01 — виды деятельности (ГКЭД): «47» → «47, 46; кроме 47.30»',
    );
    // «Ставки по датам» (доработки 20.12.2026, налоги, Д1 п. 3): без статьи закона, пусто — «нет».
    const periods = item({
      code: 'ЕНС-12',
      label: 'Общепит',
      section: 'enrates',
      changes: [
        {
          field: 'periods',
          from: [],
          to: [{ from: '2027-01-01', rate: '5 %', art: 'ст. 340' }],
        },
      ],
    });
    expect(sectionHistoryText(periods, t)).toBe(
      'Ставки единого налога: ЕНС-12 — ставки по датам: «нет» → «с 01.01.2027: 5 %»',
    );
    const tax = item({
      code: 'НАЛ-01',
      label: 'Подоходный',
      section: 'taxes',
      changes: [{ field: 'name', from: 'Подоходный налог', to: 'Подоходный' }],
    });
    expect(dictHistoryItem('taxes', tax, t).text).toBe(
      'Налоги и обязательные платежи: «Подоходный налог» → «Подоходный»',
    );
  });

  it('«Отметить сверку с ГНС» — одной строкой; календарь: из Excel переименован праздник', () => {
    const gns = item({ code: '', label: '', changes: [{ field: 'gns', to: ['НДС', 'Акциз'] }] });
    expect(dictHistoryText('types', gns, t)).toBe('Виды отчётов: сверено с ГНС — НДС, Акциз');
    const renamed = item({
      code: '2026-01-01',
      label: 'Новый год (Excel)',
      changes: [{ field: 'name', from: 'Новый год', to: 'Новый год (Excel)' }],
    });
    expect(calendarHistoryText(renamed, t)).toBe(
      'Календарь: «01.01.2026 Новый год» → «Новый год (Excel)»',
    );
  });
});

describe('шапка вкладки', () => {
  const groups = [
    {
      group: 'Работа системы',
      tabs: [{ tab: 'Категории задач', key: 'cats, reasons', about: 'Шаблон', usedIn: 'Задачи' }],
    },
    { group: 'Служебное', tabs: [{ tab: 'Запросы', key: '—' }] },
  ];

  it('«Причины изменения срока» — в описании «Категорий задач»; нет описания — без шапки', () => {
    expect(pdictsHead(groups, 'reasons')).toEqual({
      group: 'Работа системы',
      tab: 'Категории задач',
      about: 'Шаблон',
      usedIn: 'Задачи',
    });
    expect(pdictsHead(groups, 'requests')).toMatchObject({ group: 'Служебное', tab: 'Запросы' });
    expect(pdictsHead(groups, 'organs')).toBeNull();
  });
});

describe('«История изменений»: ссылки на закон и «Акты и редакции» (этап 1, П7)', () => {
  it('окно «Ссылки на закон» и загрузка из Excel — в истории самой записи', () => {
    const law = item({ label: 'НДС', changes: [{ field: 'law', from: 1, to: 2 }] });
    expect(dictHistoryText('types', law, t)).toBe(
      'Виды отчётов: «НДС» — ссылки на закон: было 1, стало 2',
    );
    const edit = item({ label: 'Упрощённый', changes: [{ field: 'lawEdit', to: 2 }] });
    expect(dictHistoryText('regimes', edit, t)).toBe(
      'Режимы: «Упрощённый» — ссылка на закон № 2 изменена загрузкой из Excel',
    );
    const rate = item({
      section: 'enrates',
      label: 'ЕНС-01',
      changes: [{ field: 'law', from: 0, to: 1 }],
    });
    expect(sectionHistoryText(rate, t)).toBe(
      'Ставки единого налога: «ЕНС-01» — ссылки на закон: было 0, стало 1',
    );
  });

  it('акты: добавлен, удалён, изменены поля с редакцией, перевод ссылок', () => {
    const act = (patch: Parameters<typeof item>[0]) =>
      dictHistoryItem('lawacts', item({ label: 'Налоговый кодекс', ...patch }), t).text;
    expect(act({ action: 'create' })).toBe('Акты и редакции: добавлен «Налоговый кодекс»');
    expect(act({ action: 'delete' })).toBe('Акты и редакции: удалён «Налоговый кодекс»');
    expect(
      act({
        changes: [
          { field: 'edition', from: '2025-01-01', to: '2026-08-06' },
          { field: 'url', from: null, to: 'https://x.kg' },
        ],
      }),
    ).toBe(
      'Акты и редакции: «Налоговый кодекс» — изменено: 2 поля; редакция 01.01.2025 → 06.08.2026, ссылки не переведены',
    );
    expect(
      act({
        changes: [
          { field: 'move', from: '01.01.2025', to: '06.08.2026' },
          { field: 'n', to: 5 },
        ],
      }),
    ).toBe(
      'Акты и редакции: «Налоговый кодекс» — 5 ссылок переведено с ред. 01.01.2025 на ред. 06.08.2026',
    );
    expect(act({ action: 'import', code: '', changes: [{ field: 'added', to: 1 }] })).toBe(
      'Акты и редакции: загрузка из Excel — добавлено 1, изменено 0, отключено 0',
    );
  });
});

describe('«История изменений»: «Среднемесячная зарплата» (доработки 04.12.2026, П5; прототип v192 pdLog smz)', () => {
  const smz = (patch: Parameters<typeof item>[0]) =>
    String(
      dictHistoryItem('smz', item({ code: 'smz:a', label: 'г. Бишкек', ...patch }), t).text,
    ).replace(/[\s\u00a0]+/g, ' ');
  const bishkek = { place: 'г. Бишкек', from: '2026-01-01', amount: 2_882_900 };

  it('запись: добавлена, «было» → «стало», удалена; без суммы — «нет значения»', () => {
    expect(smz({ action: 'create', changes: [{ field: 'smz', to: bishkek }] })).toBe(
      'Среднемесячная зарплата: добавлена «г. Бишкек с 01.01.2026: 28 829 сом»',
    );
    expect(
      smz({
        changes: [{ field: 'smz', from: bishkek, to: { ...bishkek, amount: null } }],
      }),
    ).toBe(
      'Среднемесячная зарплата: «г. Бишкек с 01.01.2026: 28 829 сом» → «г. Бишкек с 01.01.2026: нет значения»',
    );
    expect(smz({ action: 'delete', changes: [{ field: 'smz', from: bishkek }] })).toBe(
      'Среднемесячная зарплата: «г. Бишкек» с 01.01.2026 (28 829 сом) удалена',
    );
  });

  it('«полная средняя» (v229): правка одной её видна в истории', () => {
    expect(
      smz({
        changes: [
          {
            field: 'smz',
            from: { ...bishkek, fullAmount: 4_407_400 },
            to: { ...bishkek, fullAmount: null },
          },
        ],
      }),
    ).toBe(
      'Среднемесячная зарплата: «г. Бишкек с 01.01.2026: 28 829 сом, полная — 44 074 сом» → «г. Бишкек с 01.01.2026: 28 829 сом, полная — как сумма»',
    );
  });

  it('ставка взноса ИП за себя: добавлена, изменена, удалена', () => {
    const rate = (from: string, value: number) => ({ from, rate: value });
    expect(smz({ action: 'create', changes: [{ field: 'rate', to: rate('2026-01-01', 6) }] })).toBe(
      'Ставка взноса ИП за себя: добавлена 6 % с 01.01.2026',
    );
    expect(
      smz({
        changes: [{ field: 'rate', from: rate('2026-01-01', 6), to: rate('2027-01-01', 6.5) }],
      }),
    ).toBe('Ставка взноса ИП за себя: 6 % с 01.01.2026 → 6,5 % с 01.01.2027');
    expect(
      smz({ action: 'delete', changes: [{ field: 'rate', from: rate('2026-01-01', 6) }] }),
    ).toBe('Ставка взноса ИП за себя с 01.01.2026 (6 %) удалена');
  });
});

describe('«История изменений»: «БИК банков» (доработки 19.12.2026, П5; прототип v107 pdLog bik)', () => {
  const bik = (patch: Partial<Parameters<typeof dictHistoryText>[1]>) =>
    item({ section: 'bik', code: '124001', label: 'ОАО «Бакай Банк»', ...patch });

  it('добавлен, изменены поля со статусом, одна смена статуса, убран откатом', () => {
    expect(sectionHistoryText(bik({ action: 'create' }), t)).toBe(
      'БИК банков: добавлен 124001 «ОАО «Бакай Банк»»',
    );
    const fields = bik({
      changes: [
        { field: 'address', from: 'г. Бишкек', to: 'г. Ош' },
        { field: 'status', from: 'Активный', to: 'Закрыт' },
        { field: 'bankCode', from: null, to: 'БНК-01' },
      ],
    });
    expect(sectionHistoryText(fields, t)).toBe(
      'БИК банков: 124001 — изменены поля: адрес, статус, банк (статус «Активный» → «Закрыт»)',
    );
    const only = bik({ changes: [{ field: 'status', from: '', to: 'Активный' }] });
    expect(sectionHistoryText(only, t)).toBe(
      'БИК банков: 124001 — статус «не указан» → «Активный»',
    );
    expect(dictHistoryItem('bik', bik({ action: 'delete' }), t).text).toBe(
      'БИК банков: убран 124001 «ОАО «Бакай Банк»»',
    );
  });
});
