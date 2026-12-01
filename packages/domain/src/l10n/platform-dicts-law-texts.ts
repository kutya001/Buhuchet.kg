import type { UiTextDefault } from './texts';

const S = 'Админка';
const L = 'Ссылки на закон';

/**
 * Тексты Админки для ссылок на закон: вкладка «Акты и редакции», окно акта с переводом ссылок на новую
 * редакцию, блок и окно «Ссылки на закон» в записях пяти справочников, «Выгрузить» и «Загрузить» актов и
 * ссылок, строки «Истории изменений» (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов»,
 * блоки 2–3; прототип v181 admin/law-admin.js, modules/law-links.js; план разработки 01.12.2026, этап 1).
 */
export const PLATFORM_DICTS_LAW_TEXTS = {
  'pdicts.title.lawacts': { ru: 'Акты и редакции', section: S },
  'pdicts.title.lawlinks': { ru: 'Ссылки на закон', section: S },
  'pdicts.lawacts_count.one': { ru: '{n} акт', section: S },
  'pdicts.lawacts_count.few': { ru: '{n} акта', section: S },
  'pdicts.lawacts_count.many': { ru: '{n} актов', section: S },

  // Подпись ссылки и серые пометки (прототип lawLabel, lawMarks).
  'law.ed': { ru: 'ред. {ed}', section: L },
  // Строка «Закон» в описаниях записей (этап 2, П10; прототип lawRow).
  'law.row': { ru: 'Закон', section: L },
  // Окно акта у организации (этап 2, П11; прототип lawActViewDlg).
  'law.act.sec': { ru: 'Акт', section: L },
  'law.act.edition_on': { ru: 'от {date}', section: L },
  'law.act.no_edition': { ru: 'без редакции', section: L },
  'law.act.uses': { ru: 'Где используется', section: L },
  'law.act.uses_n.one': { ru: '{n} ссылка', section: L },
  'law.act.uses_n.few': { ru: '{n} ссылки', section: L },
  'law.act.uses_n.many': { ru: '{n} ссылок', section: L },
  'law.act.uses_text': {
    ru: '{n} в описаниях налогов, видов отчётов, режимов, льгот и ставок единого налога: {list}.',
    section: L,
  },
  'law.act.uses_none': {
    ru: 'Пока ни одна запись справочников не ссылается на этот акт.',
    section: L,
  },
  'law.act.uses_ed': { ru: 'ред. {ed} — {n}', section: L },
  'law.mark.no_url': { ru: 'адрес уточняется', section: L },
  'law.mark.opens': { ru: 'откроется: {at}', section: L },
  'law.mark.verify': { ru: 'сверить', section: L },
  'law.start': { ru: 'начало акта', section: L },
  'law.open': { ru: 'Открыть', section: L },
  'law.url_pending': { ru: 'уточняется', section: L },

  // Столбцы, поля и подписи.
  'pdicts.law.col.key': { ru: 'Ключ', section: S },
  'pdicts.law.col.act': { ru: 'Акт', section: S },
  'pdicts.law.col.short': { ru: 'Короткое название', section: S },
  'pdicts.law.col.name': { ru: 'Полное название', section: S },
  'pdicts.law.col.edition': { ru: 'Редакция', section: S },
  'pdicts.law.col.edition_law': { ru: 'Чем внесена', section: S },
  'pdicts.law.col.url': { ru: 'Адрес', section: S },
  'pdicts.law.col.act_url': { ru: 'Адрес редакции', section: S },
  'pdicts.law.col.note': { ru: 'Примечание', section: S },
  'pdicts.law.col.place': { ru: 'Место', section: S },
  'pdicts.law.col.opens': { ru: 'Куда откроется', section: S },
  'pdicts.law.col.verify': { ru: 'Сверить', section: S },
  'pdicts.law.col.n': { ru: 'Ссылок', section: S },
  'pdicts.law.col.old': { ru: 'На прежней редакции', section: S },

  // Вкладка «Акты и редакции» (прототип renderLawActs).
  'pdicts.law.tab_note': {
    ru: 'Новая редакция акта не переводит ссылки сама: ссылка ведёт на ту редакцию, с которой её сверили. Перевести ссылки — в окне акта (все ссылки прежней редакции) или в окне записи справочника (одну ссылку).',
    section: S,
  },
  'pdicts.law.acts_box': { ru: 'Акты', section: S },
  'pdicts.law.links_box': { ru: 'Ссылки на закон', section: S },
  'pdicts.law.io_acts': {
    ru: 'Выгрузка и загрузка актов через Excel: сопоставление по ключу',
    section: S,
  },
  'pdicts.law.io_links': {
    ru: 'Все ссылки справочников одной таблицей: код записи и номер ссылки, акт, место, редакция, адрес, куда откроется, сверить',
    section: S,
  },
  'pdicts.law.act_add': { ru: 'Акт', section: S },
  'pdicts.law.add_export': { ru: 'Выгрузить ссылки на закон', section: S },
  'pdicts.law.add_import': { ru: 'Загрузить ссылки на закон', section: S },
  'pdicts.law.act_edit': { ru: 'Изменить', section: S },
  'pdicts.law.act_open': { ru: 'Открыть страницу акта', section: S },
  'pdicts.law.act_delete': { ru: 'Удалить', section: S },
  'pdicts.law.act_delete_q': { ru: 'Удалить акт «{name}»?', section: S },
  'pdicts.law.act_delete_text': {
    ru: 'Удалить можно только акт, на который нет ни одной ссылки.',
    section: S,
  },
  'pdicts.law.act_deleted': { ru: 'Акт удалён', section: S },

  // Окно акта (прототип lawActDlg).
  'pdicts.law.act_new': { ru: 'Новый акт', section: S },
  'pdicts.law.act_sub': { ru: 'Справочник платформы «Акты и редакции»', section: S },
  'pdicts.law.ph.key': { ru: 'nk', section: S },
  'pdicts.law.ph.short': { ru: 'Налоговый кодекс', section: S },
  'pdicts.law.ph.edition': { ru: 'ДД.ММ.ГГГГ', section: S },
  'pdicts.law.ph.edition_law': { ru: 'Закон КР от … № …', section: S },
  'pdicts.law.ph.url': { ru: 'https://cbd.minjust.gov.kg/…', section: S },
  'pdicts.law.ph.place': { ru: 'ст. 423', section: S },
  'pdicts.law.ph.opens': { ru: 'пусто — на саму статью', section: S },
  'pdicts.law.hint.key': { ru: 'Не меняется: по нему ссылки находят акт', section: S },
  'pdicts.law.hint.key_new': { ru: 'Латиница и цифры, например «nk»', section: S },
  'pdicts.law.hint.act_edition': { ru: 'Дата последней сверенной редакции', section: S },
  'pdicts.law.hint.act_url': {
    ru: 'Только https. Новая ссылка на этот акт получает этот адрес',
    section: S,
  },
  'pdicts.law.by_ed': { ru: 'Ссылки по редакциям · {n}', section: S },
  'pdicts.law.by_ed_row.one': { ru: 'ред. {ed} — {n} ссылка', section: S },
  'pdicts.law.by_ed_row.few': { ru: 'ред. {ed} — {n} ссылки', section: S },
  'pdicts.law.by_ed_row.many': { ru: 'ред. {ed} — {n} ссылок', section: S },
  'pdicts.law.no_ed': { ru: '—', section: S },
  'pdicts.law.current': { ru: 'текущая', section: S },
  'pdicts.law.no_links': { ru: 'На этот акт пока нет ссылок.', section: S },
  'pdicts.law.move.one': {
    ru: 'Перевести {n} ссылку с ред. {from} на ред. {to}',
    section: S,
  },
  'pdicts.law.move.few': {
    ru: 'Перевести {n} ссылки с ред. {from} на ред. {to}',
    section: S,
  },
  'pdicts.law.move.many': {
    ru: 'Перевести {n} ссылок с ред. {from} на ред. {to}',
    section: S,
  },
  'pdicts.law.move_hint': {
    ru: 'Номер редакции в адресе меняется, место статьи на странице остаётся. Сохраните изменения акта перед переводом',
    section: S,
  },
  'pdicts.law.moved': { ru: 'Переведено: {n}', section: S },
  'pdicts.law.saved': { ru: 'Сохранено', section: S },
  'pdicts.law.saved_old': {
    ru: 'Сохранено. Ссылки остались на прежней редакции: перевести можно в окне акта',
    section: S,
  },

  // Блок записи и окно «Ссылки на закон» (прототип lawBoxHtml, lawEditDlg).
  'pdicts.law.box': { ru: 'Ссылки на закон', section: S },
  'pdicts.law.none': { ru: 'Ссылок нет', section: S },
  'pdicts.law.edit': { ru: 'Изменить ссылки', section: S },
  'pdicts.law.after_save': {
    ru: 'Ссылки на закон добавляются после сохранения записи: откройте её ещё раз',
    section: S,
  },
  'pdicts.law.box_hint': {
    ru: 'Открываются в новой вкладке на сверенной редакции. Акты и их редакции — в справочнике «Акты и редакции»',
    section: S,
  },
  'pdicts.law.dlg_note': {
    ru: 'Каждая ссылка ведёт на статью в сверенной редакции акта. Если у статьи нет своего места на странице, заполните «Куда откроется» — пользователь увидит пометку, например «откроется: глава 25».',
    section: S,
  },
  'pdicts.law.pick_act': { ru: 'Выберите акт…', section: S },
  'pdicts.law.hint.edition': {
    ru: 'Берётся из акта, ссылка сама не переходит на новую редакцию',
    section: S,
  },
  'pdicts.law.hint.edition_old': {
    ru: 'У акта новая редакция {ed}: ссылка пока на прежней',
    section: S,
  },
  'pdicts.law.hint.opens': { ru: 'Например: глава 25', section: S },
  'pdicts.law.hint.url': {
    ru: 'Только https. Пусто — у ссылки пометка «адрес уточняется»',
    section: S,
  },
  'pdicts.law.move_one': { ru: 'Перевести на ред. {ed}', section: S },
  'pdicts.law.remove': { ru: 'Удалить', section: S },
  'pdicts.law.add': { ru: 'Добавить ссылку', section: S },
  'pdicts.law.empty': { ru: 'Ссылок нет.', section: S },
  'pdicts.law.links_saved': { ru: 'Ссылки сохранены', section: S },
  'pdicts.law.same': { ru: 'Без изменений', section: S },
  'pdicts.law.n': { ru: 'Ссылка {n}', section: S },
  'pdicts.law.btn': { ru: 'Ссылки на закон', section: S },

  // Ошибки полей (прототип lawEditDlg, lawActDlg); те же коды отдаёт сервер.
  'pdicts.law.err.act': { ru: 'Выберите акт', section: S },
  'pdicts.law.err.place': { ru: 'Укажите место: статью, пункт или главу', section: S },
  'pdicts.law.err.edition': { ru: 'Дата редакции — ДД.ММ.ГГГГ', section: S },
  'pdicts.law.err.url': { ru: 'Адрес — только https://', section: S },
  'pdicts.law.err.chars': {
    ru: 'Без управляющих знаков и знаков смены направления письма',
    section: S,
  },
  'pdicts.law.err.long': { ru: 'Слишком длинно', section: S },
  'pdicts.law.err.key_empty': { ru: 'Введите ключ', section: S },
  'pdicts.law.err.key_bad': { ru: 'Ключ — латиница и цифры', section: S },
  'pdicts.law.err.key_taken': { ru: 'Такой ключ уже есть', section: S },
  'pdicts.law.err.short': { ru: 'Введите короткое название', section: S },
  'pdicts.law.err.name': { ru: 'Введите полное название', section: S },
  'pdicts.law.err.links': { ru: 'Не больше 99 ссылок у записи', section: S },

  // Excel (прототип DX.acts, DX.lawlinks).
  'pdicts.law.io.err.code': {
    ru: 'код — «код записи#номер ссылки», например НАЛ-01#1; записи с таким кодом нет',
    section: S,
  },
  'pdicts.law.io.err.key': { ru: 'ключ — латиница и цифры', section: S },
  'pdicts.io.err.ref.lawacts': {
    ru: 'акта «{value}» нет в «Актах и редакциях»',
    section: 'Ошибки',
  },
  'pdicts.law.io.err.links': { ru: 'у записи уже 99 ссылок', section: S },
  'pdicts.law.io.err.used': { ru: 'на акт есть ссылки: {n}', section: S },
  'pdicts.law.io.hint_acts': {
    ru: 'Колонки: {cols}. Новая редакция акта ссылки не переводит: перевод — в окне акта.',
    section: S,
  },
  'pdicts.law.io.hint_links': {
    ru: 'Колонки: {cols}. Код — код записи справочника и номер ссылки через #: НАЛ-01#1, nds#2, РЕЖ-03#1. Новый номер добавляет ссылку в конец. Удаление через загрузку не делается — в окне записи. Номера ссылок сдвигаются после удаления: загружайте свежую выгрузку, а не старый файл.',
    section: S,
  },

  // «История изменений» (прототип pdLog).
  // Начало строки истории ссылок — короткое название справочника, как pdLog прототипа (law-admin.js).
  'pdicts.law.hist_dict.taxes': { ru: 'Налоги', section: S },
  'pdicts.law.hist_dict.types': { ru: 'Виды отчётов', section: S },
  'pdicts.law.hist_dict.regimes': { ru: 'Режимы', section: S },
  'pdicts.law.hist_dict.benefits': { ru: 'Льготы и статусы', section: S },
  'pdicts.law.hist_dict.enrates': { ru: 'Ставки единого налога', section: S },
  'pdicts.hist.law': {
    ru: '{dict}: «{name}» — ссылки на закон: было {from}, стало {to}',
    section: S,
  },
  'pdicts.hist.law_edit': {
    ru: '{dict}: «{name}» — ссылка на закон № {n} изменена загрузкой из Excel',
    section: S,
  },
  'pdicts.hist.lawact_create': { ru: 'Акты и редакции: добавлен «{name}»', section: S },
  'pdicts.hist.lawact_delete': { ru: 'Акты и редакции: удалён «{name}»', section: S },
  'pdicts.hist.lawact_update.one': {
    ru: 'Акты и редакции: «{name}» — изменено: {n} поле',
    section: S,
  },
  'pdicts.hist.lawact_update.few': {
    ru: 'Акты и редакции: «{name}» — изменено: {n} поля',
    section: S,
  },
  'pdicts.hist.lawact_update.many': {
    ru: 'Акты и редакции: «{name}» — изменено: {n} полей',
    section: S,
  },
  'pdicts.hist.lawact_edition': {
    ru: '; редакция {from} → {to}, ссылки не переведены',
    section: S,
  },
  'pdicts.hist.lawact_move.one': {
    ru: 'Акты и редакции: «{name}» — {n} ссылка переведена с ред. {from} на ред. {to}',
    section: S,
  },
  'pdicts.hist.lawact_move.few': {
    ru: 'Акты и редакции: «{name}» — {n} ссылки переведены с ред. {from} на ред. {to}',
    section: S,
  },
  'pdicts.hist.lawact_move.many': {
    ru: 'Акты и редакции: «{name}» — {n} ссылок переведено с ред. {from} на ред. {to}',
    section: S,
  },

  // Ошибки ответов API.
  'err.law_act_used': {
    ru: 'На акт есть ссылки: {n}. Удалить можно только акт без ссылок',
    section: 'Ошибки',
  },
  'err.law_invalid': { ru: 'Проверьте поля ссылки или акта', section: 'Ошибки' },
  'err.law_cannot_move': {
    ru: 'Перевести нельзя: у акта нет редакции или адреса https',
    section: 'Ошибки',
  },
} as const satisfies Record<string, UiTextDefault>;
