import type { UiTextDefault } from './texts';

const S = 'Админка';
const E = 'Ошибки';

/**
 * Тексты вкладки «Среднемесячная зарплата» справочников платформы: блок ставки взноса ИП за себя, список
 * записей, окна записи и ставки, «Выгрузить» и «Загрузить», строки «Истории изменений» (доработки
 * 04.12.2026, ТЗ «Доработки 04.12.2026: взнос ИП за себя…», П5; прототип v192 admin/avg-wage.js).
 */
export const PLATFORM_DICTS_SMZ_TEXTS = {
  'tab.pdicts.smz': { ru: 'Среднемесячная зарплата', section: 'Вкладки' },
  'pdicts.title.smz': { ru: 'Среднемесячная зарплата по районам и городам', section: S },
  'pdicts.smz_count.one': { ru: '{n} запись', section: S },
  'pdicts.smz_count.few': { ru: '{n} записи', section: S },
  'pdicts.smz_count.many': { ru: '{n} записей', section: S },

  // Вкладка (прототип renderAvgWage).
  'pdicts.smz.note': {
    ru: 'База взноса ИП за себя: ставка × расчётная среднемесячная зарплата района или города за каждый месяц отчёта — без предприятий, где зарплата более чем на 50 % выше средней по республике (Инструкция № 729, п. 49). Район или город выбирается по УГНС контрагента, значение — то, что действует на первый день месяца. Значения публикуются до 1 ноября и действуют с 1 января следующего года: записи на новый год вносите до 1 января. Среднемесячная зарплата по КР для предельной базы взносов ведётся в тарифах Соцфонда и здесь не меняется.',
    section: S,
  },
  'pdicts.smz.warn_empty.one': {
    ru: 'Без суммы: {n} запись. У ИП с этими УГНС окно покажет «Нет среднемесячной зарплаты… — сумму впишите сами».',
    section: S,
  },
  'pdicts.smz.warn_empty.few': {
    ru: 'Без суммы: {n} записи. У ИП с этими УГНС окно покажет «Нет среднемесячной зарплаты… — сумму впишите сами».',
    section: S,
  },
  'pdicts.smz.warn_empty.many': {
    ru: 'Без суммы: {n} записей. У ИП с этими УГНС окно покажет «Нет среднемесячной зарплаты… — сумму впишите сами».',
    section: S,
  },
  'pdicts.smz.warn_year': {
    ru: 'Записей с {date} нет: отчёты за {year} год посчитаются по прежним значениям с пометкой «проверьте».',
    section: S,
  },
  'pdicts.smz.rate_box': { ru: 'Ставка взноса ИП за себя', section: S },
  'pdicts.smz.rate_add': { ru: 'Новая ставка', section: S },
  'pdicts.smz.rate_col.from': { ru: 'Действует с', section: S },
  'pdicts.smz.rate_col.rate': { ru: 'Ставка', section: S },
  'pdicts.smz.rate_col.basis': { ru: 'Основание', section: S },
  'pdicts.smz.rate_current': { ru: 'действует', section: S },
  'pdicts.smz.rate_pct': { ru: '{rate} %', section: S },
  'pdicts.smz.rate_none': {
    ru: 'Ставка не задана: расчёт взноса ИП за себя показывает «Нет ставки…».',
    section: S,
  },
  'pdicts.smz.rate_edit': { ru: 'Изменить ставку с {date}', section: S },
  'pdicts.smz.verify_pill': { ru: 'сверить', section: S },
  'pdicts.smz.box': { ru: 'Среднемесячная зарплата', section: S },
  'pdicts.smz.add': { ru: 'Запись', section: S },
  'pdicts.smz.io': {
    ru: 'Выгрузка и загрузка через Excel: сопоставление по ключу, перед применением — сравнение.',
    section: S,
  },

  // Столбцы (прототип grid 'adm-smz', DX.smz).
  'pdicts.smz.col.place': { ru: 'Район или город', section: S },
  'pdicts.smz.col.region': { ru: 'Область', section: S },
  'pdicts.smz.col.ugns': { ru: 'УГНС', section: S },
  'pdicts.smz.col.from': { ru: 'Действует с', section: S },
  'pdicts.smz.col.sum': { ru: 'Сумма, сом', section: S },
  'pdicts.smz.col.full': { ru: 'Полная, для зарплаты', section: S },
  'pdicts.smz.col.source': { ru: 'Источник', section: S },
  'pdicts.smz.col.verify': { ru: 'Сверка', section: S },
  'pdicts.smz.col.ips': { ru: 'ИП', section: S },
  'pdicts.smz.no_ugns': { ru: 'не привязано', section: S },
  'pdicts.smz.full_same': { ru: 'как сумма', section: S },
  'pdicts.smz.no_sum': { ru: 'нет значения', section: S },
  'pdicts.smz.verify.yes': { ru: 'Сверить', section: S },
  'pdicts.smz.verify.no': { ru: 'Сверено', section: S },

  // Действия записи.
  'pdicts.smz.edit': { ru: 'Изменить', section: S },
  'pdicts.smz.next_year': { ru: 'Значение на новый год', section: S },
  'pdicts.smz.next_year_sub': { ru: 'Прежнее остаётся для прошлых месяцев', section: S },
  'pdicts.smz.delete': { ru: 'Удалить', section: S },
  'pdicts.smz.delete_q': { ru: 'Удалить «{place}» с {date}?', section: S },
  'pdicts.smz.delete_text': {
    ru: 'Для месяцев, где действовала эта запись, расчёт возьмёт предыдущее значение или покажет «Нет среднемесячной зарплаты…».',
    section: S,
  },
  'pdicts.smz.deleted': { ru: 'Удалено', section: S },
  'pdicts.smz.saved': { ru: 'Сохранено', section: S },

  // Окно записи (прототип awDlg).
  'pdicts.smz.dlg_title': { ru: 'Среднемесячная зарплата', section: S },
  'pdicts.smz.dlg_new': { ru: 'Новая запись', section: S },
  'pdicts.smz.dlg_sub': {
    ru: 'Справочник платформы · Среднемесячная зарплата по районам и городам',
    section: S,
  },
  'pdicts.smz.f.note': { ru: 'Примечание', section: S },
  'pdicts.smz.ph.place': { ru: 'г. Бишкек', section: S },
  'pdicts.smz.ph.region': { ru: 'Чуйская обл.', section: S },
  'pdicts.smz.ph.sum': { ru: 'пусто — значения ещё нет', section: S },
  'pdicts.smz.f.full': { ru: 'Полная средняя, сом', section: S },
  'pdicts.smz.ph.full': { ru: 'Как сумма', section: S },
  'pdicts.smz.hint.full': {
    ru: 'Для зарплаты сотрудников фирм в «Учёте»: Бишкек, Ош, Джалал-Абад. На взнос ИП не влияет',
    section: S,
  },
  'pdicts.smz.hint.from': { ru: 'Значение берётся на первый день месяца отчёта', section: S },
  'pdicts.smz.hint.sum': {
    ru: 'Расчётная зарплата для страховых взносов из официального списка',
    section: S,
  },
  'pdicts.smz.hint.ugns': {
    ru: 'Контрагенты с этими УГНС получат расчёт по этой записи; без УГНС запись справочная (например, город без своего УГНС)',
    section: S,
  },
  'pdicts.smz.f.verify': {
    ru: 'Сверить — значение ещё не сверено с официальным списком',
    section: S,
  },

  // Окно ставки (прототип awRateDlg).
  'pdicts.smz.rate_title': { ru: 'Ставка взноса ИП за себя', section: S },
  'pdicts.smz.rate_new': { ru: 'Новая ставка взноса ИП за себя', section: S },
  'pdicts.smz.f.rate': { ru: 'Ставка, %', section: S },
  'pdicts.smz.ph.rate': { ru: '6', section: S },
  'pdicts.smz.ph.basis': { ru: 'Закон о тарифах страховых взносов, ст. 6 п. 1', section: S },
  'pdicts.smz.f.verify_short': { ru: 'Сверить', section: S },

  // Ошибки полей (прототип awDlg, awRateDlg); те же коды отдаёт сервер.
  'pdicts.smz.err.required.place': { ru: 'Введите район или город', section: S },
  'pdicts.smz.err.required.from': { ru: 'Укажите дату', section: S },
  'pdicts.smz.err.date': { ru: 'Дата — ДД.ММ.ГГГГ', section: S },
  'pdicts.smz.err.dup': { ru: 'С этой даты уже есть запись «{place}» с теми же УГНС', section: S },
  'pdicts.smz.err.amount': { ru: 'Введите сумму больше 0 или оставьте пусто', section: S },
  'pdicts.smz.err.chars': {
    ru: 'Без управляющих знаков и знаков смены направления письма',
    section: S,
  },
  'pdicts.smz.err.long': { ru: 'Слишком длинно', section: S },
  'pdicts.smz.err.office': { ru: 'Такого УГНС нет в справочнике', section: S },
  'pdicts.smz.err.rate_dup': { ru: 'С этой даты ставка уже есть', section: S },
  'pdicts.smz.err.rate': { ru: 'Ставка — число от 0 до 100', section: S },
  'err.smz_invalid': { ru: 'Поле заполнено неверно', section: E },
  'err.smz_rate_last': {
    ru: 'Последнюю ставку удалить нельзя: расчёт взноса ИП за себя останется без ставки',
    section: E,
  },

  // «+ Добавить» вкладки (прототип pdAdd 'smz').
  'pdicts.smz.add_wage': { ru: 'Среднемесячная зарплата', section: S },
  'pdicts.smz.add_rate': { ru: 'Ставка взноса ИП за себя', section: S },

  // Excel (прототип DX.smz).
  'pdicts.smz.io.err.key': { ru: 'ключ — латиница, цифры и дефис', section: S },
  'pdicts.smz.io.err.dup': { ru: 'с {date} уже есть запись с теми же УГНС', section: S },

  // «История изменений» (прототип pdLog 'smz').
  'pdicts.smz.hist_full': { ru: 'полная — {sum}', section: S },
  'pdicts.smz.hist_what': { ru: '{place} с {date}: {sum}', section: S },
  'pdicts.hist.smz_create': { ru: 'Среднемесячная зарплата: добавлена «{what}»', section: S },
  'pdicts.hist.smz_update': { ru: 'Среднемесячная зарплата: «{from}» → «{to}»', section: S },
  'pdicts.hist.smz_delete': {
    ru: 'Среднемесячная зарплата: «{place}» с {date} ({sum}) удалена',
    section: S,
  },
  'pdicts.hist.smz_rate_create': {
    ru: 'Ставка взноса ИП за себя: добавлена {rate} % с {date}',
    section: S,
  },
  'pdicts.hist.smz_rate_update': {
    ru: 'Ставка взноса ИП за себя: {from_rate} % с {from_date} → {to_rate} % с {to_date}',
    section: S,
  },
  'pdicts.hist.smz_rate_delete': {
    ru: 'Ставка взноса ИП за себя с {date} ({rate} %) удалена',
    section: S,
  },
} as const satisfies Record<string, UiTextDefault>;
