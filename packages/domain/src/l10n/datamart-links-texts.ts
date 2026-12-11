import type { UiTextDefault } from './texts';

const S = 'Витрина данных';
const P = 'Страница контрагента';

/**
 * Ссылки на дашборды (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блоки 5, 7, 8;
 * этап 1; прототип v207 `modules/vitrina-links.js`): вкладка «Ссылки» (`renderDmLinks`), окно «+ Ссылка»
 * (`dlNewDlg`), «Ссылка готова» (`dlReady`), «Отозвать» (`dlRevoke`), страница по ссылке (`dlDraw`,
 * `dlSubmit`; ключи `dm.pub.*` уходят в тексты страницы `/d/<адрес>`), выключатель «Моя организация» →
 * «Настройки» (`dlBox`, `dm.dl.*`) и блок «Дашборды» страницы контрагента (`dlCpSec`, `pub.dash.*`).
 */
export const DATAMART_LINKS_TEXTS = {
  'tab.dm.lnk': { ru: 'Ссылки', section: 'Вкладки' },
  'add.dm.lnk': { ru: 'Ссылка', section: 'Добавление' },
  // Над списком.
  'dm.lnk.note': {
    ru: 'Ссылка открывает дашборд в браузере без входа — после кода из 2 цифр и 2 букв. Отправляйте код отдельным сообщением. Каждое открытие пишется в журнал ссылки. Действующих ссылок: {live} из {max}.',
    section: S,
  },
  'dm.lnk.off': {
    ru: '«Дашборды по ссылке» выключены: выдать ссылку нельзя, выданные не открываются. Включает владелец в «Моя организация» → «Настройки».',
    section: S,
  },
  'dm.lnk.off_open': { ru: 'Открыть настройки', section: S },
  'dm.lnk.demo_title': { ru: 'В демо-версии ссылки не выдаются', section: S },
  'dm.lnk.empty_title': { ru: 'Ссылок пока нет', section: S },
  'dm.lnk.empty_text': {
    ru: 'Выдайте ссылку на дашборд: «+ Добавить» → «Ссылка». Человек откроет его без входа, по коду.',
    section: S,
  },
  'dm.lnk.count.one': { ru: '{n} ссылка', section: S },
  'dm.lnk.count.few': { ru: '{n} ссылки', section: S },
  'dm.lnk.count.many': { ru: '{n} ссылок', section: S },
  // Столбцы списка (прототип grid `dm-links`).
  'dm.lnk.col.name': { ru: 'Название', section: S },
  'dm.lnk.col.tpl': { ru: 'Шаблон', section: S },
  'dm.lnk.col.cp': { ru: 'Контрагент', section: S },
  'dm.lnk.col.st': { ru: 'Состояние', section: S },
  'dm.lnk.col.till': { ru: 'Действует до', section: S },
  'dm.lnk.col.last': { ru: 'Последнее открытие', section: S },
  'dm.lnk.col.n30': { ru: 'Открытий за 30 дней', section: S },
  'dm.lnk.col.by': { ru: 'Выдал', section: S },
  'dm.lnk.col.at': { ru: 'Выдана', section: S },
  'dm.lnk.state.active': { ru: 'Действует', section: S },
  'dm.lnk.state.expired': { ru: 'Истекла', section: S },
  'dm.lnk.state.revoked': { ru: 'Отозвана', section: S },
  'dm.lnk.state.closed': { ru: 'Закрыта', section: S },
  'dm.lnk.cp_all': { ru: 'Все контрагенты', section: S },
  'dm.lnk.cp_pinned': { ru: 'закреплён', section: S },
  'dm.lnk.tpl_gone': { ru: 'Шаблон удалён', section: S },
  'dm.lnk.by_fired': { ru: '{name} (уволен)', section: S },
  'dm.lnk.by_admin': { ru: 'администратор платформы', section: S },
  'dm.lnk.col.org': { ru: 'Организация', section: S },
  'dm.lnk.never': { ru: 'не открывали', section: S },
  'dm.lnk.notify_on': { ru: 'Сообщать об открытиях', section: S },
  'dm.lnk.from_page': { ru: 'Со страницы контрагента', section: S },
  'dm.lnk.notice_page': { ru: '{name} (страница контрагента)', section: S },
  'dm.lnk.act.revoke': { ru: 'Отозвать', section: S },
  // Окно «+ Ссылка» (прототип `dlNewDlg`).
  'dm.lnk.new.title': { ru: 'Новая ссылка на дашборд', section: S },
  'dm.lnk.new.sub': {
    ru: 'Ссылка открывает дашборд без входа, после кода. Каждое открытие записывается в журнал',
    section: S,
  },
  'dm.lnk.new.tpl': { ru: 'Шаблон с дашбордом', section: S },
  'dm.lnk.new.name': { ru: 'Название', section: S },
  'dm.lnk.new.name_ph': { ru: 'Например, «Для директора»', section: S },
  'dm.lnk.new.name_hint': {
    ru: 'Видите только вы и коллеги: в списке ссылок и в журнале',
    section: S,
  },
  'dm.lnk.new.term': { ru: 'Срок', section: S },
  'dm.lnk.new.term.one': { ru: '{n} день', section: S },
  'dm.lnk.new.term.few': { ru: '{n} дня', section: S },
  'dm.lnk.new.term.many': { ru: '{n} дней', section: S },
  'dm.lnk.new.term_hint': {
    ru: 'Действует до {date} включительно. Продлить нельзя: срок вышел — новая ссылка',
    section: S,
  },
  'dm.lnk.new.cp': { ru: 'Контрагент', section: S },
  'dm.lnk.new.cp_none': {
    ru: 'У шаблона нет столбца «Контрагент»: закрепить контрагента нельзя',
    section: S,
  },
  'dm.lnk.new.cp_hint': {
    ru: 'По ссылке видны только строки этого контрагента, снять фильтр нельзя. Ссылка появится в блоке «Дашборды» на его странице',
    section: S,
  },
  'dm.lnk.new.all_warn': {
    ru: 'По ссылке видны все контрагенты. Не отправляйте её клиенту: для клиента выберите его в «Контрагент».',
    section: S,
  },
  'dm.lnk.new.fix': { ru: 'Закрепить параметры шаблона', section: S },
  'dm.lnk.new.fix_hint': { ru: 'иначе их выбирает тот, кто открыл ссылку', section: S },
  'dm.lnk.new.no_params': { ru: 'У шаблона нет параметров', section: S },
  'dm.lnk.new.code': { ru: 'Код', section: S },
  'dm.lnk.new.code_other': { ru: 'Другой', section: S },
  'dm.lnk.new.code_own': { ru: 'Ввести свой', section: S },
  'dm.lnk.new.code_random': { ru: 'Создать случайный', section: S },
  'dm.lnk.new.code_hint': {
    ru: '2 цифры и 2 латинские буквы в любом порядке; большие и маленькие буквы различаются, например 34df или d3F4',
    section: S,
  },
  'dm.lnk.new.notify': { ru: 'Сообщать мне об открытиях', section: S },
  'dm.lnk.new.notify_hint': {
    ru: 'в Telegram и колокольчик; иначе — только когда ссылку закрыли неверные коды и за 7 дней до конца срока',
    section: S,
  },
  'dm.lnk.new.ok': { ru: 'Создать ссылку', section: S },
  // Окно «Ссылка готова» (прототип `dlReady`).
  'dm.lnk.ready.title': { ru: 'Ссылка готова', section: S },
  'dm.lnk.ready.sub': { ru: '{name} · {tpl} · до {date}', section: S },
  'dm.lnk.ready.link': { ru: 'Ссылка', section: S },
  'dm.lnk.ready.code': { ru: 'Код', section: S },
  'dm.lnk.ready.note': {
    ru: 'Отправьте код отдельным сообщением: тот, у кого только ссылка, ничего не увидит.',
    section: S,
  },
  'dm.lnk.ready.note_cp': {
    ru: 'Ссылка с кодом видна и на странице контрагента в блоке «Дашборды».',
    section: S,
  },
  'dm.lnk.ready.visit': { ru: 'Открыть как посетитель', section: S },
  'dm.lnk.ready.done': { ru: 'Готово', section: S },
  'dm.lnk.copy': { ru: 'Скопировать', section: S },
  'dm.lnk.copied_link': { ru: 'Ссылка скопирована', section: S },
  'dm.lnk.copied_code': { ru: 'Код скопирован', section: S },
  // «Отозвать» (прототип `dlRevoke`).
  'dm.lnk.revoke.title': { ru: 'Отозвать ссылку?', section: S },
  'dm.lnk.revoke.text': {
    ru: 'Ссылка «{name}» перестанет открываться сразу и навсегда. Понадобится снова — выдайте новую.',
    section: S,
  },
  'dm.lnk.revoke.text_cp': {
    ru: 'Ссылка «{name}» перестанет открываться сразу и навсегда и пропадёт со страницы контрагента. Понадобится снова — выдайте новую.',
    section: S,
  },
  'dm.lnk.revoke.ok': { ru: 'Отозвать', section: S },
  'dm.lnk.revoked': { ru: 'Ссылка отозвана', section: S },
  'dm.lnk.revoke.text_adm': {
    ru: 'Ссылка «{name}» перестанет открываться сразу и навсегда; организация «{org}» увидит, что её отозвал администратор платформы. Понадобится снова — выдайте новую.',
    section: S,
  },
  'dm.lnk.revoke.text_cp_adm': {
    ru: 'Ссылка «{name}» перестанет открываться сразу и навсегда и пропадёт со страницы контрагента; организация «{org}» увидит, что её отозвал администратор платформы. Понадобится снова — выдайте новую.',
    section: S,
  },
  // Вкладка «Ссылки» Админки (этап 2; прототип `renderDmLinks` у администратора).
  'dm.lnk.adm_note': {
    ru: 'Ссылки на дашборды всех организаций. Код и ссылку видит только организация; администратор платформы может отозвать ссылку при утечке — организация увидит, кто отозвал.',
    section: S,
  },
  // Меню строки и окно ссылки (этап 2; прототип `dlDlg`, `dlLogGrid`, `dlRecode`).
  'dm.lnk.act.open': { ru: 'Открыть', section: S },
  'dm.lnk.act.recode': { ru: 'Сменить код', section: S },
  'dm.lnk.card.closed': {
    ru: 'За сутки было {n} неверных кодов: ссылка закрыта. Нажмите «Сменить код» и отправьте новый код отдельно.',
    section: S,
  },
  'dm.lnk.card.off': {
    ru: '«Дашборды по ссылке» выключены в настройках организации: ссылка сейчас не открывается.',
    section: S,
  },
  'dm.lnk.card.link': { ru: 'Ссылка', section: S },
  'dm.lnk.card.code': { ru: 'Код', section: S },
  'dm.lnk.card.code_at': { ru: 'с {at}', section: S },
  'dm.lnk.card.hidden_k': { ru: 'Ссылка и код', section: S },
  'dm.lnk.card.hidden': { ru: 'видны только организации', section: S },
  'dm.lnk.card.hidden_scope': {
    ru: 'видны тому, кто видит шаблон ссылки с областью «Все контрагенты»',
    section: S,
  },
  'dm.lnk.card.cp': { ru: 'Контрагент', section: S },
  'dm.lnk.card.cp_hint': { ru: 'только его строки, снять нельзя', section: S },
  'dm.lnk.card.params': { ru: 'Параметры', section: S },
  'dm.lnk.card.params_free': { ru: 'выбирает тот, кто открыл', section: S },
  'dm.lnk.card.params_none': { ru: 'нет', section: S },
  'dm.lnk.card.till': { ru: 'Действует до', section: S },
  'dm.lnk.card.issued': { ru: '· выдана {at}, {by}', section: S },
  'dm.lnk.card.revoked': { ru: 'Отозвана', section: S },
  'dm.lnk.card.revoked_v': { ru: '{at}, {by}', section: S },
  'dm.lnk.card.msgs': { ru: 'Сообщения', section: S },
  'dm.lnk.card.notify_on': { ru: 'Об открытиях придёт сообщение', section: S },
  'dm.lnk.card.notify_off': { ru: 'Сообщений об открытиях не будет', section: S },
  'dm.lnk.log.title': { ru: 'Журнал открытий', section: S },
  'dm.lnk.log.at': { ru: 'Когда', section: S },
  'dm.lnk.log.res': { ru: 'Итог', section: S },
  'dm.lnk.log.name': { ru: 'Кто', section: S },
  'dm.lnk.log.ip': { ru: 'Адрес IP', section: S },
  'dm.lnk.log.city': { ru: 'Город', section: S },
  'dm.lnk.log.dev': { ru: 'Устройство и браузер', section: S },
  'dm.lnk.log.note': { ru: 'Подробно', section: S },
  'dm.lnk.log.from_page': { ru: 'со страницы контрагента', section: S },
  'dm.lnk.log.empty': { ru: 'Открытий пока не было', section: S },
  'dm.lnk.log.keep': {
    ru: 'Хранится 1 год. Пишутся открытия, неверные коды, смена параметра и «Обновить данные»; нажатия на диаграммы и срезы — нет.',
    section: S,
  },
  'dm.lnk.log.last': { ru: 'Показаны последние {n} из {total}.', section: S },
  'dm.lnk.res.open': { ru: 'Открыто', section: S },
  'dm.lnk.res.wrong': { ru: 'Неверный код', section: S },
  'dm.lnk.res.closed': { ru: 'Закрыто после неверных кодов', section: S },
  'dm.lnk.res.gone': { ru: 'Ссылка отозвана или истекла', section: S },
  'dm.lnk.res.param': { ru: 'Смена параметра', section: S },
  'dm.lnk.res.refresh': { ru: 'Обновить данные', section: S },
  'dm.lnk.recode.title': { ru: 'Сменить код?', section: S },
  'dm.lnk.recode.text': {
    ru: 'Новый код действует сразу, старый больше ничего не открывает. Браузеры с запомненным кодом снова его попросят. Если ссылка закрыта неверными кодами — она откроется.',
    section: S,
  },
  'dm.lnk.recode.ok': { ru: 'Сменить код', section: S },
  'dm.lnk.ready.title_code': { ru: 'Новый код', section: S },
  'dm.lnk.ready.note_code': {
    ru: 'Старый код больше ничего не открывает, браузеры с запомненным кодом снова его попросят.',
    section: S,
  },
  // Кнопка блока «Страница контрагента» карточки (прототип cp-page.js `btn('dash')`).
  'dm.lnk.cp_issue': { ru: 'Выдать дашборд', section: S },
  // Страница по ссылке без входа (прототип `dlDraw`, `dlSubmit`).
  'dm.pub.meta_title': { ru: 'Дашборд по ссылке', section: S },
  'dm.pub.title': { ru: 'Дашборд по ссылке', section: S },
  'dm.pub.lead': {
    ru: 'Введите код, который вам прислали отдельным сообщением, и ваше имя.',
    section: S,
  },
  'dm.pub.code': { ru: 'Код', section: S },
  'dm.pub.code_hint': {
    ru: '2 цифры и 2 латинские буквы, большие и маленькие буквы различаются',
    section: S,
  },
  'dm.pub.name': { ru: 'Как вас зовут', section: S },
  'dm.pub.open': { ru: 'Открыть', section: S },
  'dm.pub.journal': {
    ru: 'Открытие записывается в журнал организации, которая дала вам ссылку: время, адрес IP, город, браузер, устройство и ваше имя.',
    section: S,
  },
  'dm.pub.wrong': {
    ru: 'Неверный код. Осталось попыток с вашего адреса: {n}',
    section: S,
  },
  'dm.pub.ip_title': { ru: 'Слишком много неверных кодов', section: S },
  'dm.pub.ip_text': {
    ru: 'С вашего адреса было {n} неверных кода за час. Попробуйте снова через час.',
    section: S,
  },
  'dm.pub.lock_title': { ru: 'Ввод кода временно закрыт', section: S },
  'dm.pub.lock_text': {
    ru: 'Было {n} неверных кодов подряд. Попробуйте снова после {time}.',
    section: S,
  },
  'dm.pub.closed_title': { ru: 'Ссылка закрыта', section: S },
  'dm.pub.closed_text': {
    ru: 'Было много неверных кодов. Попросите новый код у того, кто дал вам ссылку.',
    section: S,
  },
  'dm.pub.paused_title': { ru: 'Ссылка временно не работает', section: S },
  'dm.pub.paused_text': { ru: 'Обратитесь к тому, кто дал вам ссылку.', section: S },
  'dm.pub.who': { ru: '{name} · до {date}', section: S },
  'dm.pub.leave': { ru: 'Выйти', section: S },
  'dm.pub.cp': { ru: 'Только контрагент: {name}', section: S },
  'dm.pub.show': { ru: 'Показать', section: S },
  'dm.pub.foot': {
    ru: 'Открытие записано в журнал организации «{org}». Только просмотр: изменить дашборд или выгрузить данные по ссылке нельзя.',
    section: S,
  },
  'dm.pub.retry': { ru: 'Попробовать снова', section: S },
  // «Моя организация» → «Настройки»: выключатель (прототип `dlBox`, `dlMount`).
  'dm.dl.title': { ru: 'Дашборды по ссылке', section: S },
  'dm.dl.switch': {
    ru: 'Показывать дашборды «Витрины данных» по ссылке с кодом',
    section: S,
  },
  'dm.dl.tip': {
    ru: 'Ссылки выдают в «Витрина данных» → «Ссылки» сотрудники с правом «Выдавать ссылки на дашборды». Человек открывает ссылку без входа, вводит код из 2 цифр и 2 букв и своё имя; каждое открытие пишется в журнал. Пока выключено, выдать ссылку нельзя, а выданные не открываются и пропадают со страниц контрагентов; после включения снова работают.',
    section: S,
  },
  'dm.dl.demo': { ru: 'В демо-версии ссылки не выдаются', section: S },
  'dm.dl.owner': { ru: 'Включает и выключает только владелец', section: S },
  'dm.dl.not_owner': { ru: 'Включает и выключает владелец организации', section: S },
  'dm.dl.live': { ru: ' · действующих ссылок: {n}', section: S },
  'dm.dl.off_title': { ru: 'Выключить дашборды по ссылке?', section: S },
  'dm.dl.off_text': {
    ru: 'Действующих ссылок: {n}. Они перестанут открываться и пропадут со страниц контрагентов, пока доступ снова не включат; отзывать их не нужно.',
    section: S,
  },
  'dm.dl.off_ok': { ru: 'Выключить', section: S },
  'dm.dl.on_toast': { ru: 'Дашборды по ссылке включены', section: S },
  // История учётной политики (прототип `log('org','dash', …)`).
  'dm.dl.hist_on': { ru: 'Дашборды по ссылке: включены', section: S },
  'dm.dl.hist_off': { ru: 'Дашборды по ссылке: выключены', section: S },
  'dm.dl.off_toast': {
    ru: 'Дашборды по ссылке выключены: ссылки не открываются',
    section: S,
  },
  // Блок «Дашборды» страницы контрагента (прототип `dlCpSec`).
  'pub.sec.dash': { ru: 'Дашборды', section: P },
  'pub.dash.count.one': { ru: '{n} дашборд', section: P },
  'pub.dash.count.few': { ru: '{n} дашборда', section: P },
  'pub.dash.count.many': { ru: '{n} дашбордов', section: P },
  'pub.dash.help': {
    ru: 'Отчёты-дашборды, которые бухгалтер выдал вам по ссылке. Срезы и фильтры работают; изменить дашборд нельзя.',
    section: P,
  },
  'pub.dash.hint': { ru: '{name} · действует до {date}', section: P },
  'pub.dash.open': { ru: 'Открыть', section: P },
  'pub.dash.close': { ru: 'Свернуть', section: P },
  'pub.dash.full': { ru: 'На весь экран', section: P },
  'pub.dash.apart': { ru: 'Открыть отдельно', section: P },
  'pub.dash.apart_title': {
    ru: 'Отдельная ссылка: на другом устройстве её откроет код',
    section: P,
  },
  'pub.dash.code': { ru: 'код', section: P },
  'pub.dash.copied': { ru: 'Код скопирован', section: P },
} as const satisfies Record<string, UiTextDefault>;
