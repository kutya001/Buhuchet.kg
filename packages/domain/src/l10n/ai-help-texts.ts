import type { UiTextDefault } from './texts';

const S = 'Подключение ИИ';

/**
 * Вопросы ИИ о самой платформе и готовые просьбы (доработки 25.12.2026, П8 и П10; прототип v221
 * `modules/ai-chat.js`: `AI_PLACES`, `aiHelp`, `AI_ASKS`). `ai.map.<место>.p` — путь словами, `.x` — что там.
 */
export const AI_HELP_TEXTS = {
  'ai.map.debtors.p': { ru: 'Контрагенты → Должники', section: S },
  'ai.map.debtors.x': {
    ru: 'Здесь видно, кто и сколько должен за обслуживание. Подробности по месяцам — в карточке контрагента, вкладка «Обслуживание».',
    section: S,
  },
  'ai.map.cp_page.p': {
    ru: 'Контрагенты → карточка → Основное → Страница контрагента',
    section: S,
  },
  'ai.map.cp_page.x': {
    ru: 'Нажмите «Включить»: появятся ссылка и код, их можно отправить клиенту.',
    section: S,
  },
  'ai.map.cp_telegram.p': {
    ru: 'Контрагенты → карточка → Основное → Страница контрагента → Telegram',
    section: S,
  },
  'ai.map.cp_telegram.x': {
    ru: 'Клиент подключает Telegram сам кнопкой на своей странице, вы подтверждаете.',
    section: S,
  },
  'ai.map.my_telegram.p': { ru: 'Мой профиль → Telegram для уведомлений', section: S },
  'ai.map.my_telegram.x': { ru: 'Нажмите «Привязать Telegram», затем «Start» в боте.', section: S },
  'ai.map.password.p': { ru: 'Мой профиль → Основное → Сменить пароль', section: S },
  'ai.map.password.x': { ru: 'Понадобится текущий пароль.', section: S },
  'ai.map.theme.p': { ru: 'Верхняя панель → кнопка с солнцем или луной', section: S },
  'ai.map.theme.x': { ru: 'На телефоне кнопка — вверху меню «≡».', section: S },
  'ai.map.my_ai.p': { ru: 'Мой профиль → Мой ИИ', section: S },
  'ai.map.my_ai.x': {
    ru: 'Там адрес для Claude и ChatGPT, шаги подключения, видео, доступы и ваш журнал.',
    section: S,
  },
  'ai.map.ai_undo.p': {
    ru: 'Мой профиль → Мой ИИ → Журнал → запись → Отменить изменение',
    section: S,
  },
  'ai.map.ai_undo.x': {
    ru: 'Вернётся прежнее значение, если запись с тех пор не меняли. Для статусов нужны право «Откат статусов» и причина.',
    section: S,
  },
  'ai.map.org_ai.p': { ru: 'Моя организация → Настройки → Подключение ИИ', section: S },
  'ai.map.org_ai.x': {
    ru: 'Владелец включает подключение, одобрение изменений в чате, режим «Делать сразу» и предел изменений в день.',
    section: S,
  },
  'ai.map.org_ai_acts.p': {
    ru: 'Сотрудники → Роли → роль → Изменить → Доступы ИИ',
    section: S,
  },
  'ai.map.org_ai_acts.x': {
    ru: 'Отметьте, что ИИ этой роли читает и меняет, и сохраните. Доступы ИИ меняет только владелец.',
    section: S,
  },
  'ai.map.cp_kind.p': {
    ru: 'Контрагенты → карточка → Действия → Перевести в разовые',
    section: S,
  },
  'ai.map.cp_kind.x': {
    ru: 'Обратно — «Перевести в постоянное обслуживание» там же. Прошлые начисления, долг и отчёты остаются.',
    section: S,
  },
  'ai.map.new_cp.p': { ru: 'Контрагенты → + Добавить → Контрагент', section: S },
  'ai.map.new_cp.x': {
    ru: 'Можно ввести вручную, загрузить из Excel или из свидетельства и выписки.',
    section: S,
  },
  'ai.map.import.p': { ru: 'Контрагенты → + Добавить → Из Excel', section: S },
  'ai.map.import.x': { ru: 'Сначала выгрузите шаблон: в нём нужные столбцы.', section: S },
  'ai.map.tariff.p': { ru: 'Контрагенты → карточка → Обслуживание', section: S },
  'ai.map.tariff.x': {
    ru: 'Новый тариф действует с выбранного месяца, прошлые месяцы не меняются.',
    section: S,
  },
  'ai.map.assign.p': { ru: 'Контрагенты → карточка → Подбор отчётов', section: S },
  'ai.map.assign.x': { ru: 'Рекомендуемые отчёты подобраны по режиму и статусам.', section: S },
  'ai.map.submitted.p': { ru: 'Отчеты для сдачи → отчёт → Отметить сданным', section: S },
  'ai.map.submitted.x': {
    ru: 'Если включена «Сдача отчёта только после оплаты», сначала отметьте оплату.',
    section: S,
  },
  'ai.map.sum.p': { ru: 'Отчеты для сдачи → отчёт → Сумма → Указать', section: S },
  'ai.map.sum.x': { ru: 'Можно отметить «Повторять эту сумму», если она не меняется.', section: S },
  'ai.map.money_in.p': { ru: 'Отчеты для сдачи → отчёт → Принять деньги', section: S },
  'ai.map.money_in.x': {
    ru: 'Деньги попадут на счёт клиента и пойдут на оплату налога.',
    section: S,
  },
  'ai.map.roles.p': { ru: 'Сотрудники → Роли', section: S },
  'ai.map.roles.x': { ru: 'Права даются роли, а роль — сотруднику.', section: S },
  'ai.map.new_staff.p': { ru: 'Сотрудники → + Добавить', section: S },
  'ai.map.new_staff.x': { ru: 'Система создаст логин и временный пароль.', section: S },
  'ai.map.requisites.p': { ru: 'Моя организация → Основное → Реквизиты', section: S },
  'ai.map.requisites.x': { ru: 'Основной счёт подставляется в сообщения клиентам.', section: S },
  'ai.map.calendar.p': { ru: 'Справочники → Производственный календарь', section: S },
  'ai.map.calendar.x': {
    ru: 'Если срок выпал на выходной, он переносится на следующий рабочий день.',
    section: S,
  },
  'ai.map.api_token.p': { ru: 'Витрина данных → API Токены', section: S },
  'ai.map.api_token.x': {
    ru: 'Сначала владелец включает «Внешний доступ по API» в настройках организации.',
    section: S,
  },
  'ai.map.archive.p': { ru: 'Контрагенты → карточка → Действия → В архив', section: S },
  'ai.map.archive.x': { ru: 'Данные сохраняются, контрагент исчезает из списков.', section: S },
  'ai.map.pause.p': { ru: 'Контрагенты → карточка → Действия → Приостановить', section: S },
  'ai.map.pause.x': { ru: 'Пока контрагент приостановлен, новые отчёты не создаются.', section: S },
  'ai.map.subscription.p': { ru: 'Моя организация → Подписка', section: S },
  'ai.map.subscription.x': { ru: 'Оплачивает и прикрепляет чек владелец.', section: S },
  'ai.map.my_requests.p': { ru: 'Помощь → Мои запросы', section: S },
  'ai.map.my_requests.x': {
    ru: 'Ответ придёт в «Мои запросы», колокольчик и Telegram.',
    section: S,
  },
  'ai.map.learn.p': { ru: 'База знаний', section: S },
  'ai.map.learn.x': { ru: 'Там уроки с «Показать как», статьи и видео.', section: S },
  'ai.tool.platform_help': { ru: 'Где это в Buhuchet.kg', section: S },
  'ai.tool.platform_article': { ru: 'Статья «Базы знаний»', section: S },
  'ai.args.article': { ru: 'Статья «{статья}»', section: S },
  'ai.help.none': { ru: 'В материалах Buhuchet.kg ответа на этот вопрос нет.', section: S },
  'ai.help.none_x': {
    ru: 'Предложите сотруднику отправить вопрос администратору платформы: по ссылке откроется форма, где вопрос уже вписан, останется проверить и отправить.',
    section: S,
  },
  'ai.help.found': { ru: 'Отдельного экрана для этого нет, ответ ищите в материалах.', section: S },
  'ai.help.right': {
    ru: 'Экран закрыт: не хватает права «{право}». Его выдаёт владелец организации.',
    section: S,
  },
  'ai.help.owner': { ru: 'Этот экран видит только владелец организации.', section: S },
  'ai.help.feature': {
    ru: 'Раздел выключен в учётной политике организации. Включают его в «Моя организация» → «Учётная политика».',
    section: S,
  },
  'ai.help.open': { ru: 'Открыть этот экран', section: S },
  'ai.help.article': { ru: 'Статья «{статья}»', section: S },
  'ai.help.ask': { ru: 'Отправить вопрос администратору', section: S },
  'ai.help.kind_screen': { ru: 'Экран', section: S },
  'ai.help.kind_article': { ru: 'Статья', section: S },
  'ai.help.kind_step': { ru: 'Урок, есть «Показать как»', section: S },
  'ai.help.kind_video': { ru: 'Видео', section: S },
  'ai.help.more': {
    ru: 'Полный текст статьи даёт функция platform_article по её коду.',
    section: S,
  },
  'ai.help.part': { ru: 'Часть {n} из {всего}.', section: S },
  'ai.help.no_article': { ru: 'Такой статьи нет или она вам не видна', section: S },
  'ai.col.material': { ru: 'Материал', section: S },
  'ai.col.name': { ru: 'Название', section: S },
  'ai.col.about': { ru: 'О чём', section: S },
  'ai.col.code': { ru: 'Код статьи', section: S },
  // Готовые просьбы в Claude (П8): название и слова просьбы.
  'ai.ask.due.t': { ru: 'Мои сроки на неделю', section: S },
  'ai.ask.due.q': { ru: 'Что мне сдавать на этой неделе?', section: S },
  'ai.ask.nosum.t': { ru: 'Где нет суммы', section: S },
  'ai.ask.nosum.q': { ru: 'В каких отчётах не указана сумма?', section: S },
  'ai.ask.msg.t': { ru: 'Письмо клиенту о налогах', section: S },
  'ai.ask.msg.q': { ru: 'Напиши клиентам, сколько платить налогов', section: S },
  'ai.ask.sum.t': { ru: 'Суммы из файла', section: S },
  'ai.ask.sum.q': {
    ru: 'Проставь суммы из этого файла. Файл я приложу к сообщению.',
    section: S,
  },
  'ai.ask.fail.t': { ru: 'Сбои за сутки', section: S },
  'ai.ask.fail.q': { ru: 'Какие сбои были за сутки?', section: S },
  'ai.ask.reqs.t': { ru: 'Запросы без ответа', section: S },
  'ai.ask.reqs.q': { ru: 'Какие запросы ждут ответа?', section: S },
  'ai.ask.reply.t': { ru: 'Ответ на запрос', section: S },
  'ai.ask.reply.q': { ru: 'Подготовь ответ на новый запрос', section: S },
  'ai.ask.leads.t': { ru: 'Новые заявки', section: S },
  'ai.ask.leads.q': { ru: 'Какие заявки новые?', section: S },
} as const satisfies Record<string, UiTextDefault>;
