import type { UiTextDefault } from './texts';

const S = 'Админка';
const E = 'Ошибки';

/**
 * Тексты вкладки «БИК банков» справочников платформы и поля «Код банка в БИК» банковского провайдера:
 * плашки, список, окно БИК, «Закрыть БИК», «Сделать активным», загрузка выгрузки НБКР, строки «Истории
 * изменений» (доработки 19.12.2026, ТЗ «Доработки 19.12.2026: …», П5; прототип v107–v108
 * admin/platform-dicts-bik.js, DX.bik, valueDlg банков).
 */
export const PLATFORM_DICTS_BIK_TEXTS = {
  'tab.pdicts.bik': { ru: 'БИК банков', section: 'Вкладки' },
  'pdicts.title.bik': { ru: 'БИК банков', section: S },
  'pdicts.add.bik': { ru: 'БИК', section: S },

  // Вкладка (прототип renderBik).
  'pdicts.bik.note': {
    ru: 'Первые три цифры БИК — код банка, головной офис — «код001»; провайдер берётся из поля «Банк» или по «Коду банка в БИК» на вкладке «Банки». БИК не удаляется — ставится «Закрыт». Новую выгрузку НБКР вставьте через «Загрузить» как есть: перед записью видно новые, изменённые и закрытые БИК.',
    section: S,
  },
  'pdicts.bik.plate.total': { ru: 'Всего БИК', section: S },
  'pdicts.bik.plate.active': { ru: 'Активных', section: S },
  'pdicts.bik.plate.restricted': { ru: 'С ограничениями или приостановлено', section: S },
  'pdicts.bik.plate.closed': { ru: 'Закрытых', section: S },
  'pdicts.bik.col.bik': { ru: 'БИК', section: S },
  'pdicts.bik.col.name': { ru: 'Наименование', section: S },
  'pdicts.bik.col.kind': { ru: 'Тип участника', section: S },
  'pdicts.bik.col.bank': { ru: 'Банк', section: S },
  'pdicts.bik.col.status': { ru: 'Статус', section: S },
  'pdicts.bik.col.successor': { ru: 'БИК преемника', section: S },
  'pdicts.bik.col.address': { ru: 'Адрес', section: S },
  'pdicts.bik.col.swift': { ru: 'БИК SWIFT', section: S },
  'pdicts.bik.col.used': { ru: 'В реквизитах', section: S },
  'pdicts.bik.status.none': { ru: 'Не указан', section: S },
  'pdicts.bik_count.one': { ru: '{n} БИК', section: S },
  'pdicts.bik_count.few': { ru: '{n} БИК', section: S },
  'pdicts.bik_count.many': { ru: '{n} БИК', section: S },
  'pdicts.bik.act.edit': { ru: 'Изменить', section: S },
  'pdicts.bik.act.close': { ru: 'Закрыть БИК', section: S },
  'pdicts.bik.act.close_sub': {
    ru: 'Удалить БИК нельзя: в реквизитах он покажет ошибку «БИК закрыт»',
    section: S,
  },
  'pdicts.bik.act.activate': { ru: 'Сделать активным', section: S },

  // Окно БИК (прототип bikDlg).
  'pdicts.bik.dlg.new': { ru: 'Новый БИК', section: S },
  'pdicts.bik.dlg.edit': { ru: 'БИК {bik}', section: S },
  'pdicts.bik.dlg.close': { ru: 'Закрыть БИК {bik}', section: S },
  'pdicts.bik.dlg.sub_new': { ru: 'Справочник платформы «БИК банков»', section: S },
  'pdicts.bik.f.bik_hint_new': { ru: '6 цифр; первые три — код банка', section: S },
  'pdicts.bik.f.bik_hint_edit': {
    ru: 'БИК не меняется: для нового кода добавьте запись, а у старой поставьте «Закрыт» и «БИК преемника»',
    section: S,
  },
  'pdicts.bik.f.name_placeholder': { ru: 'Бишкекский филиал ОАО «…»', section: S },
  'pdicts.bik.f.successor_hint': {
    ru: 'Для закрытого БИК: в реквизитах предложат «Подставить» новый код',
    section: S,
  },
  'pdicts.bik.f.bank_hint': {
    ru: 'Провайдер из «Банков»; пусто — по «Коду банка в БИК»',
    section: S,
  },
  'pdicts.bik.f.no_bank': { ru: '— нет провайдера —', section: S },
  'pdicts.bik.used.one': {
    ru: 'БИК указан в {n} реквизите организаций. Статус «Закрыт» покажет там ошибку при следующем изменении счёта.',
    section: S,
  },
  'pdicts.bik.used.few': {
    ru: 'БИК указан в {n} реквизитах организаций. Статус «Закрыт» покажет там ошибку при следующем изменении счёта.',
    section: S,
  },
  'pdicts.bik.used.many': {
    ru: 'БИК указан в {n} реквизитах организаций. Статус «Закрыт» покажет там ошибку при следующем изменении счёта.',
    section: S,
  },
  'pdicts.bik.btn.close': { ru: 'Закрыть БИК', section: S },
  'pdicts.bik.saved': { ru: 'Сохранено', section: S },
  'pdicts.bik.closed': { ru: 'БИК закрыт', section: S },
  'pdicts.bik.no_changes': { ru: 'Изменений нет', section: S },
  'pdicts.bik.activated': { ru: 'БИК снова активный', section: S },
  'pdicts.bik.err.bik.format': { ru: 'БИК — 6 цифр', section: E },
  'pdicts.bik.err.bik.taken': { ru: 'Такой БИК уже есть', section: E },
  'pdicts.bik.err.name.required': { ru: 'Введите наименование', section: E },
  'pdicts.bik.err.successor.format': { ru: 'БИК преемника — 6 цифр', section: E },
  'pdicts.bik.err.successor.self': { ru: 'Совпадает с самим БИК', section: E },
  'pdicts.bik.err.successor.unknown': { ru: 'Такого БИК нет в справочнике', section: E },
  'pdicts.bik.err.bank_code.bank': {
    ru: 'Такого банка нет в «Банковских провайдерах»',
    section: E,
  },
  'pdicts.bik.err.too_long': { ru: 'Слишком длинно: до {n} знаков', section: E },

  // Загрузка выгрузки НБКР (прототип DX.bik, `loose`).
  'pdicts.bik.io.hint': {
    ru: 'Колонки: {cols}. Подходит выгрузка НБКР как есть: строка заголовков ищется сама, тип участника и статус — словами или кодами НБКР, строки без БИК и повтор БИК пропускаются. БИК через загрузку не удаляется — закрытому ставится статус «Закрыт».',
    section: S,
  },
  'pdicts.bik.io.plate_off': { ru: 'Будет закрыто', section: S },
  'pdicts.bik.io.what_off': { ru: 'закроется', section: S },
  'pdicts.bik.io.skipped': {
    ru: 'Пропущено строк без БИК или с повтором БИК: {n}.',
    section: S,
  },
  'pdicts.bik.io.err.kind': {
    ru: 'тип участника: НБКР, Банк, Филиал банка, ЦК КР, Нерезидент или код 1, 2, 3, 4, 7',
    section: E,
  },
  'pdicts.bik.io.err.status': {
    ru: 'статус: Активный, Введены ограничения, Приостановлен, Закрыт или код 1, 2, 3, 0',
    section: E,
  },
  'pdicts.io.err.ref.banks': { ru: 'банка «{value}» нет в «Банковских провайдерах»', section: E },

  // «История изменений» (прототип pdLog('bik')).
  'pdicts.hist.bik_create': { ru: 'БИК банков: добавлен {bik} «{name}»', section: S },
  'pdicts.hist.bik_update': {
    ru: 'БИК банков: {bik} — изменены поля: {fields}{status}',
    section: S,
  },
  'pdicts.hist.bik_status': { ru: ' (статус «{from}» → «{to}»)', section: S },
  'pdicts.hist.bik_status_only': { ru: 'БИК банков: {bik} — статус «{from}» → «{to}»', section: S },
  'pdicts.hist.bik_delete': { ru: 'БИК банков: убран {bik} «{name}»', section: S },
  'pdicts.hist.bik_status_none': { ru: 'не указан', section: S },
  'pdicts.bik.fl.swift': { ru: 'БИК SWIFT', section: S },
  'pdicts.bik.fl.kind': { ru: 'тип участника', section: S },
  'pdicts.bik.fl.name': { ru: 'наименование', section: S },
  'pdicts.bik.fl.address': { ru: 'адрес', section: S },
  'pdicts.bik.fl.status': { ru: 'статус', section: S },
  'pdicts.bik.fl.successor': { ru: 'БИК преемника', section: S },
  'pdicts.bik.fl.bank_code': { ru: 'банк', section: S },
  'pdicts.bik.fl.note': { ru: 'пояснение', section: S },

  // «Код банка в БИК» банковского провайдера (прототип valueDlg банков, DX.banks).
  'pdicts.col.bik_code': { ru: 'Код банка в БИК', section: S },
  'pdicts.io.col.bik_code': { ru: 'Код банка в БИК', section: S },
  'pdicts.bank.bik_code_hint': {
    ru: 'Первые три цифры БИК банка (только у банков): по нему в реквизитах банк определяется по БИК',
    section: S,
  },
  'pdicts.err.bik_code': { ru: 'Код банка — 3 цифры', section: E },
  'pdicts.err.bik_code_wallet': { ru: 'Код банка в БИК — только у банков', section: E },
  'err.bik_code_wallet': { ru: 'Код банка в БИК — только у банков', section: E },
  'err.bik_code_taken': { ru: 'Этот код банка в БИК уже у другого банка', section: E },
} as const satisfies Record<string, UiTextDefault>;
