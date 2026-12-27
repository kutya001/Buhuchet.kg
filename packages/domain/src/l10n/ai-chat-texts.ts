import type { UiTextDefault } from './texts';

const S = 'Подключение ИИ';

/**
 * Одобрение изменений ИИ прямо в чате (версия 224, П1; прототип `modules/ai-approve.js`): окно Claude, почему его нет,
 * «Показать предложение» и переключатели; метка тестового стенда (П2) и «Как подключить: видео» (П3).
 */
export const AI_CHAT_TEXTS = {
  // Окно в чате: его рисует сама программа, наши — слова. `do.<вид>` — что сделает одобрение.
  'ai.chat.head': { ru: '{сервер}: {что}', section: S },
  'ai.chat.head_test': { ru: 'ТЕСТ. {сервер}: {что}', section: S },
  'ai.chat.do.sums': { ru: 'записать суммы', section: S },
  'ai.chat.do.kpi': { ru: 'внести показатели', section: S },
  'ai.chat.do.tasks': { ru: 'создать задачи', section: S },
  'ai.chat.do.comments': { ru: 'добавить комментарий', section: S },
  'ai.chat.do.cp_edit': { ru: 'изменить данные контрагента', section: S },
  'ai.chat.do.cp_tax': { ru: 'изменить налоговые данные', section: S },
  'ai.chat.do.cp_resp': { ru: 'сменить ответственного', section: S },
  'ai.chat.do.cp_types': { ru: 'изменить виды отчётов', section: S },
  'ai.chat.do.cp_pause': { ru: 'изменить обслуживание', section: S },
  'ai.chat.do.rep_work': { ru: 'изменить статус отчёта', section: S },
  'ai.chat.do.rep_done': { ru: 'отметить «Сдан»', section: S },
  'ai.chat.do.rep_none': { ru: 'отметить «Не требуется»', section: S },
  'ai.chat.do.rep_due': { ru: 'изменить срок отчёта', section: S },
  'ai.chat.do.rep_resp': { ru: 'сменить ответственного за отчёт', section: S },
  'ai.chat.do.rep_make': { ru: 'создать отчёт', section: S },
  'ai.chat.do.reply': { ru: 'ответить на запрос', section: S },
  'ai.chat.do.request_note': { ru: 'записать заметку к запросу', section: S },
  'ai.chat.do.lead_note': { ru: 'записать заметку к заявке', section: S },
  'ai.chat.do.lead_status': { ru: 'изменить статус заявки', section: S },
  'ai.chat.do.news': { ru: 'сохранить черновик новости', section: S },
  'ai.chat.ask': { ru: '{что}. Строк: {n}. Снимите лишнее и подтвердите.', section: S },
  'ai.chat.lines': { ru: 'Что записать', section: S },
  'ai.chat.hidden': { ru: 'прежнее значение скрыто', section: S },
  'ai.chat.forms': { ru: 'Строк, которые дополняют на сайте: {n}.', section: S },
  // Ответ на нажатие.
  'ai.chat.written': {
    ru: 'Одобрено в чате, записано строк: {n} из {из}. Открыть: {адрес}',
    section: S,
  },
  'ai.chat.log': { ru: 'Ответ в окне чата', section: S },
  'ai.chat.rejected': { ru: 'Предложение № {no} отклонено, ничего не записано.', section: S },
  'ai.chat.rejected_part': {
    ru: 'Предложение № {no}: строки из окна отклонены, ничего не записано. Остались строки, которые решают на сайте: {n}. Открыть: {адрес}',
    section: S,
  },
  'ai.chat.waits': {
    ru: 'Ответа в окне нет, ничего не записано. Предложение № {no} ждёт до {дата}, решить можно на сайте: {адрес}. Второй раз его не создавай: чтобы показать окно снова, вызови «Показать предложение».',
    section: S,
  },
  // Почему окна нет.
  'ai.chat.no_window': { ru: 'Окно в чате не показано. {почему}.', section: S },
  'ai.chat.site.fee': { ru: 'Стоимость обслуживания одобряют только на сайте', section: S },
  'ai.chat.site.message': { ru: 'Сообщение клиенту проходит два шага на сайте', section: S },
  'ai.chat.site.cp_new': { ru: 'Нового контрагента заводят в форме на сайте', section: S },
  'ai.chat.site.dict': { ru: 'Правку справочника одобряют только на сайте', section: S },
  'ai.chat.site.article': {
    ru: 'Статью одобряют на сайте: там виден её готовый вид',
    section: S,
  },
  'ai.chat.site.off': { ru: 'Владелец организации выключил одобрение в чате', section: S },
  'ai.chat.site.off_admin': {
    ru: 'Одобрение в чате выключено в «ИИ» → «Доступы»',
    section: S,
  },
  'ai.chat.site.program': {
    ru: 'Эта программа не умеет показывать окно одобрения',
    section: S,
  },
  'ai.chat.site.cast': { ru: 'Из этой программы рассылку отправляют на сайте', section: S },
  'ai.chat.site.many': { ru: 'Больше {n} строк одобряют на сайте', section: S },
  'ai.chat.site.long': { ru: 'Список не помещается в окно целиком', section: S },
  'ai.chat.site.lines': { ru: 'Эти строки решают на сайте: {что}', section: S },
  // «Показать предложение».
  'ai.tool.show_proposal': { ru: 'Показать предложение', section: S },
  'ai.args.prop_no': { ru: 'Предложение № {no}', section: S },
  'ai.args.prop_last': { ru: 'Последнее, которое ждёт решения', section: S },
  'ai.show.found': {
    ru: 'Предложение № {no}: {что}. Ждёт решения до {дата}. Словом «окей» ничего не записывается: одобряет кнопка в окне или «Принять» на сайте.',
    section: S,
  },
  'ai.show.closed': { ru: 'Предложение № {no} сейчас не записать: {причина}', section: S },
  'ai.show.none': { ru: 'Ждущих предложений нет.', section: S },
  'ai.show.none_no': {
    ru: 'Предложения № {no} среди ждущих нет: оно записано, отклонено или срок вышел.',
    section: S,
  },
  // Что Claude узнаёт при подключении.
  'ai.mcp.approve': {
    ru: 'Изменения одобряет сам человек: кнопкой в окне чата или «Принять» на сайте. Слово «окей» в разговоре ничего не записывает: на него вызови «Показать предложение» и не говори, что изменение записано, пока этого не ответил инструмент.',
    section: S,
  },
  'ai.mcp.test': {
    ru: 'Это ТЕСТОВЫЙ стенд, а не рабочий сайт: данные здесь тестовые. Называй его «Buhuchet.kg ТЕСТ».',
    section: S,
  },
  // Переключатели владельца и администратора платформы.
  'ai.chat.switch': { ru: 'Одобрять изменения прямо в чате', section: S },
  'ai.chat.switch_x': {
    ru: 'Claude покажет окно со строками и кнопкой одобрения. Стоимость обслуживания, сообщения клиентам, новые контрагенты, «Сдан» с обязательным файлом и больше 20 строк — только на сайте. Выключено — всё одобряется на сайте',
    section: S,
  },
  'ai.chat.switch_adm_x': {
    ru: 'Ответы на запросы, заметки, черновики новостей и шаблонов Витрины одобряются кнопкой в окне Claude, рассылка в Telegram отправляется ею же. Правка справочников и статей — только на сайте. Выключено — всё одобряется на сайте',
    section: S,
  },
  'ai.chat.switch_on': { ru: 'Изменения можно одобрять в чате', section: S },
  'ai.chat.switch_off': { ru: 'Изменения одобряются только на сайте', section: S },
  'ai.chat.hist_on': { ru: 'Одобрение изменений ИИ в чате: включено', section: S },
  'ai.chat.hist_off': { ru: 'Одобрение изменений ИИ в чате: выключено', section: S },
  // Метка тестового стенда.
  'ai.test.tag': { ru: 'Тестовый стенд', section: S },
  'ai.test.consent': {
    ru: 'Данные здесь тестовые, {ии} увидит сервер «Buhuchet.kg ТЕСТ».',
    section: S,
  },
  // Видео и статья рядом с настройками.
  'ai.vid.open': { ru: 'Как подключить: видео', section: S },
  'ai.vid.article': { ru: 'Статья «Подключение ИИ»', section: S },
} as const satisfies Record<string, UiTextDefault>;
