import { CONFIRM_WAIT_DAYS_MESSAGE, REMIND_DAYS_MESSAGE } from '../org/policy';
import { ORG_PROFILE_MESSAGES } from '../org/profile';
import { SLUG_MESSAGES } from '../org/slug';
import type { UiTextDefault } from './texts';

const S = 'Моя организация';

/**
 * Тексты модуля «Моя организация» (задача #19; прототип modules/org.js renderOrg, modules/profile.js
 * orgProfileDlg и orgMainView, modules/onboard.js featOnDlg; core/org.js FEATURES; refDB kbUi.features —
 * «что даёт» у функций; modules/cp-page.js PG_SECS — разделы страницы контрагента).
 */
export const ORG_TEXTS = {
  'org.main.title': { ru: 'Основное', section: S },
  'org.field.name': { ru: 'Название', section: S },
  'org.field.inn': { ru: 'ИНН', section: S },
  // Доработки 14.11.2026, блок 1, пункт 4 (прототип v114 modules/org.js): «Форма» и «ОКПО»; ИНН и форму
  // меняет только администратор платформы.
  'org.field.form': { ru: 'Форма', section: S },
  'org.field.form_none': { ru: '— не указана —', section: S },
  'org.field.okpo': { ru: 'ОКПО', section: S },
  'org.field.okpo_ph': { ru: '8 цифр', section: S },
  'org.field.admin_hint': { ru: 'Изменить может администратор платформы', section: S },
  'org.form.osoo': { ru: 'ОсОО', section: S },
  'org.form.ip': { ru: 'ИП', section: S },
  'org.field.phone': { ru: 'Телефон', section: S },
  'org.field.address': { ru: 'Адрес', section: S },
  'org.field.head': { ru: 'Руководитель', section: S },
  // Доработки 20.12.2026, сайт П1 (прототип v212 modules/org.js, `og-mail`).
  'org.field.email': { ru: 'Электронная почта', section: S },
  'org.field.email_hint': { ru: 'Для кнопки «Почта» на сайте организации', section: S },
  // Доработки 20.12.2026, сайт П1 (прототип v212 `og-slug`): одно поле — и сайт, и страницы контрагентов.
  'org.field.slug': { ru: 'Адрес сайта и страниц контрагентов', section: S },
  'org.field.slug_hint': {
    ru: 'Сайт организации: www.buhuchet.kg/{slug}; страницы контрагентов: www.buhuchet.kg/{slug}/inn/<ИНН>. 3–30 символов: строчные латинские буквы, цифры и дефис',
    section: S,
  },
  'org.field.logo': { ru: 'Логотип', section: S },
  'org.field.logo_hint': { ru: 'PNG или JPG до 2 МБ', section: S },
  // Убрать логотип (docs/deviations.md, п. 19): применяется кнопкой «Сохранить».
  'org.logo.remove': { ru: 'Убрать', section: S },
  'org.field.since': { ru: 'На платформе с', section: S },
  'org.saved': { ru: 'Сохранено', section: S },
  'org.readonly': {
    ru: 'Редактировать может только владелец организации. Вы видите профиль только для просмотра.',
    section: S,
  },
  'org.load_error': { ru: 'Не удалось загрузить данные организации', section: S },
  // Сайт П1 (прототип v212 `og-save`): «Сменить адрес?»; прежний адрес сайта 90 дней ведёт на новый.
  'org.slug.confirm_title': { ru: 'Сменить адрес?', section: S },
  'org.slug.confirm_text': {
    ru: 'Ссылки, отправленные контрагентам, перестанут открываться. Сайт по старому адресу 90 дней будет вести на новый. Новые ссылки контрагентов будут вида www.buhuchet.kg/{slug}/inn/<ИНН> — их нужно отправить заново.',
    section: S,
  },
  'org.slug.confirm_ok': { ru: 'Сменить адрес', section: S },
  // Доработки 29.11.2026, «Моя организация» → «Основное» и «Кнопка «Изменить»» (прототип v176).
  'org.edit': { ru: 'Изменить', section: S },
  'org.edit_title': { ru: 'Включить изменение полей', section: S },
  'org.editing': { ru: 'изменение', section: S },
  'org.card.form_none': { ru: 'форма не указана', section: S },
  'org.field.admin_line': { ru: 'ИНН и форму изменить может администратор платформы', section: S },
  'org.profile.sub': { ru: 'Профиль организации · только просмотр', section: S },
  'org.profile.edit': { ru: 'Редактировать', section: S },

  'org.policy.readonly': {
    ru: 'Менять учётную политику может только владелец. Изменения записываются в историю.',
    section: S,
  },
  // Доработки 29.11.2026, «Кнопка «Изменить»», п. 2 (прототип v176 `og-bar`, `polSave`).
  'org.policy.view_line': {
    ru: 'Только просмотр: чтобы поменять функции и правила, нажмите «Изменить». Изменения записываются в историю.',
    section: S,
  },
  'org.policy.edit_bar': { ru: 'Изменение учётной политики', section: S },
  'org.policy.edit_count': { ru: 'изменений: {n}', section: S },
  'org.policy.edit_none': { ru: 'изменений пока нет', section: S },
  'org.policy.no_changes': { ru: 'Изменений нет', section: S },
  'org.policy.saved_n.one': { ru: 'Учётная политика сохранена: {n} изменение', section: S },
  'org.policy.saved_n.few': { ru: 'Учётная политика сохранена: {n} изменения', section: S },
  'org.policy.saved_n.many': { ru: 'Учётная политика сохранена: {n} изменений', section: S },
  'org.policy.off_and_save': { ru: 'Выключить и сохранить', section: S },
  'org.policy.features': { ru: 'Функции', section: S },
  'org.policy.features_short': {
    ru: 'Выключенная функция скрывается, данные остаются',
    section: S,
  },
  'org.policy.features_hint': {
    ru: 'Отключённая функция пропадает из меню, вкладок, полей и уведомлений, но данные не удаляются: при повторном включении всё вернётся. Основные модули — «Главная», «Контрагенты», «Отчеты для сдачи», «Сотрудники», «Справочники», «Моя организация», «Мой профиль» и «База знаний» — включены всегда.',
    section: S,
  },
  'org.feature.tasks': { ru: 'Задачи', section: S },
  'org.feature.calendar': { ru: 'Календарь отчётов', section: S },
  'org.feature.fee': { ru: 'Плата за обслуживание', section: S },
  'org.feature.taxpay': { ru: 'Учёт оплаты налогов', section: S },
  'org.feature.accounts': { ru: 'Виртуальные счета и бонусы', section: S },
  'org.feature.telegram': { ru: 'Напоминания в Telegram', section: S },
  'org.feature.files': { ru: 'Файлы в карточках', section: S },
  'org.feature.finops': { ru: 'Финансовые операции по контрагентам', section: S },
  'org.feature.projects': { ru: 'Проекты контрагентов', section: S },
  'org.feature.indicators': { ru: 'Показатели контрагентов', section: S },
  'org.feature.cppage': { ru: 'Страница контрагента по ссылке', section: S },
  'org.feature.site': { ru: 'Сайт организации', section: S },
  'org.feature.mgmt': { ru: 'Управленческий учёт', section: S },
  'org.feature.mgmt.hint': { ru: 'Деньги, расходы, зарплата и прибыль вашей фирмы', section: S },
  'org.feature.mgmt.benefit': {
    ru: 'Деньги, расходы, зарплата и прибыль вашей фирмы.',
    section: S,
  },
  'org.feature.tasks.hint': { ru: 'Поручения сотрудникам и контроль их выполнения', section: S },
  'org.feature.calendar.hint': { ru: 'Вкладка «Календарь» в модуле отчётов', section: S },
  'org.feature.fee.hint': { ru: 'Журнал тарифов, начисления, должники', section: S },
  'org.feature.taxpay.hint': { ru: 'Деньги от контрагента и оплата в бюджет', section: S },
  'org.feature.accounts.hint': {
    ru: 'Счета сотрудников и списание остатка в бонус',
    section: S,
  },
  'org.feature.telegram.hint': {
    ru: 'Напоминания о сроках, просрочках и еженедельная сводка',
    section: S,
  },
  'org.feature.files.hint': {
    ru: 'Прикрепление отчётов, квитанций и документов',
    section: S,
  },
  'org.feature.finops.hint': {
    ru: 'Модуль «Финансовые операции» и вкладка «Деньги» в карточке контрагента',
    section: S,
  },
  'org.feature.projects.hint': {
    ru: 'Модуль «Проекты», вкладка «Проекты» в карточке и проекты в задачах',
    section: S,
  },
  'org.feature.indicators.hint': {
    ru: 'Модуль «Показатели контрагентов» и вкладка «Показатели» в карточке контрагента',
    section: S,
  },
  'org.feature.cppage.hint': {
    ru: 'Контрагент по ссылке и коду из 6 цифр смотрит свои отчёты, показатели и оплату за обслуживание',
    section: S,
  },
  'org.feature.site.hint': {
    ru: 'Свой сайт www.buhuchet.kg/<адрес> с конструктором и обращения посетителей во вкладке «Обращения с сайта»',
    section: S,
  },
  'org.feature.tasks.benefit': {
    ru: 'Поручения сотрудникам с контролем выполнения: сроки, файлы, подтверждение.',
    section: S,
  },
  'org.feature.calendar.benefit': {
    ru: 'Вкладка «Календарь» в «Отчетах для сдачи»: все сроки месяца по дням.',
    section: S,
  },
  'org.feature.fee.benefit': {
    ru: 'Журнал тарифов, начисления за обслуживание, должники и напоминание о долге.',
    section: S,
  },
  'org.feature.taxpay.benefit': {
    ru: 'Деньги от контрагента на налоги, сверка «хватает / недостача» и отметка оплаты в бюджет.',
    section: S,
  },
  'org.feature.accounts.benefit': {
    ru: 'Деньги контрагентов хранятся на счетах сотрудников, остаток можно списать в бонус.',
    section: S,
  },
  'org.feature.telegram.benefit': {
    ru: 'Напоминания о сроках за 7 и 3 дня и в день срока, о просрочках и еженедельная сводка.',
    section: S,
  },
  'org.feature.files.benefit': {
    ru: 'Отчёты, квитанции и документы в карточках и в «Файловом менеджере».',
    section: S,
  },
  'org.feature.finops.benefit': {
    ru: 'Единый журнал всех денег контрагентов и вкладка «Деньги» в карточке.',
    section: S,
  },
  'org.feature.projects.benefit': {
    ru: 'Разовые работы за отдельную плату: сроки, работы, транши, задачи.',
    section: S,
  },
  'org.feature.indicators.benefit': {
    ru: 'Помесячные показатели контрагентов: выручка, численность и свои, с итогами за период.',
    section: S,
  },
  'org.feature.cppage.benefit': {
    ru: 'Контрагент сам смотрит свои отчёты и сроки, показатели и оплату за обслуживание по ссылке с кодом — без входа в программу.',
    section: S,
  },
  'org.feature.site.benefit': {
    ru: 'Свой сайт www.buhuchet.kg/<адрес> с конструктором и обращения посетителей во вкладке «Обращения с сайта»',
    section: S,
  },
  'org.feature.needs': { ru: 'требует «{name}»', section: S },
  'org.feature.benefit_line': { ru: 'Что даёт: {text}', section: S },
  'org.feature.needs_tip': { ru: 'Требует «{name}».', section: S },
  'org.feature.more': { ru: 'Подробнее: {name}', section: S },
  'org.feature.requires': { ru: 'Сначала включите «{name}»', section: S },
  'org.feature.required_by': {
    ru: 'Сначала отключите «{name}» — она работает только вместе с этой функцией',
    section: S,
  },
  'org.feature.on_title': { ru: 'Функция «{name}» включена', section: S },
  'org.feature.off': { ru: '{name}: отключено', section: S },
  'org.feature.later': { ru: 'Позже', section: S },
  'org.page.hint': {
    ru: 'Разделы страницы для всех контрагентов; у отдельного контрагента раздел можно скрыть в его карточке. «Ваш бухгалтер» видно всегда.',
    section: S,
  },
  'org.page.section.pay': { ru: 'Куда переводить', section: S },
  'org.page.section.reports': { ru: 'Отчёты', section: S },
  'org.page.section.files': { ru: 'Файлы', section: S },
  'org.page.section.money': { ru: 'Деньги на налоги', section: S },
  'org.page.section.fee': { ru: 'Услуги бухгалтера', section: S },
  'org.page.section.kpi': { ru: 'Цифры компании', section: S },
  'org.page.section.contacts': { ru: 'Контакты', section: S },
  'org.page.section.tg': { ru: 'Telegram', section: S },
  'org.page.section.dash': { ru: 'Дашборды', section: S },
  'org.page.section.msg': { ru: 'Сообщения', section: S },
  'org.page.needs': {
    ru: 'Появится на странице, когда включена функция «{name}»',
    section: S,
  },
  'org.policy.tasks': { ru: 'Задачи', section: S },
  'org.policy.task_confirm': { ru: 'Задачи требуют подтверждения', section: S },
  'org.policy.task_confirm_hint': {
    ru: 'В новой задаче переключатель «Требуется подтверждение» сразу включён, постановщик может его снять. У уже поставленных задач признак не меняется.',
    section: S,
  },
  'org.policy.task_confirm_short': { ru: 'Выполненную задачу проверяет постановщик', section: S },
  'org.policy.task_confirm_on': { ru: 'Новые задачи будут требовать подтверждения', section: S },
  'org.policy.task_confirm_off': {
    ru: 'Новые задачи закрываются сразу после «Выполнена»',
    section: S,
  },
  'org.policy.reports': { ru: 'Отчёты', section: S },
  'org.policy.report_confirm': { ru: 'Сдача отчётов требует подтверждения', section: S },
  'org.policy.report_confirm_hint': {
    ru: 'Отчёт, отмеченный «Сдан», ждёт подтверждения старшего бухгалтера — сотрудника с правом «Подтверждать сдачу отчётов»; тот подтверждает сдачу или возвращает отчёт «На исправление» с причиной. Если выключить, «Сдан» станет окончательной отметкой.',
    section: S,
  },
  'org.policy.report_confirm_short': { ru: '«Сдан» проверяет старший бухгалтер', section: S },
  'org.policy.report_confirm_on': { ru: 'Сданные отчёты будут ждать подтверждения', section: S },
  'org.policy.report_confirm_off': { ru: '«Сдан» теперь окончательная отметка', section: S },
  'org.policy.wait_days': { ru: 'Напомнить о неподтверждённой сдаче через, дней', section: S },
  'org.policy.wait_days_hint': {
    ru: 'Сотрудникам с правом «Подтверждать сдачу отчётов» — в Telegram',
    section: S,
  },
  'org.policy.pay_first': { ru: 'Сдача отчёта только после оплаты', section: S },
  'org.policy.pay_first_hint': {
    ru: 'У отчётов «Сдача + уплата» «Сдан» ставится только после суммы к уплате, а при сумме больше 0 — когда налог оплачен полностью или частично: «Указать сумму» → «Принять деньги» → «Отметить оплаченным» → «Сдан». Нулевой отчёт — сумма 0. Если контрагент оплатил налог сам — «Оплатил контрагент сам» в окне оплаты.',
    section: S,
  },
  'org.policy.pay_first_short': { ru: '«Сдан» — когда налог оплачен', section: S },
  'org.policy.pay_first_on': { ru: '«Сдан» — только после оплаты налога', section: S },
  'org.policy.pay_first_off': { ru: '«Сдан» можно ставить до оплаты', section: S },
  // Доработки 05.12.2026, П3 (прототип v195 `pol-partpay`, `pol-workst`).
  'org.policy.part_pay': { ru: 'Частичная оплата налога', section: S },
  'org.policy.part_pay_hint': {
    ru: 'Выключена: в окне «Оплата налога в бюджет» сумма меньше остатка к уплате не сохраняется (с пеней — можно больше), шкала оплаты — «Не оплачено» → «Оплачено». Платёж графика оплачивается целиком. Включена: налог можно оплачивать частями, шкала «Не оплачено» → «Оплачено частично» → «Оплачено».',
    section: S,
  },
  'org.policy.part_pay_short': { ru: 'Налог можно оплачивать частями', section: S },
  'org.policy.work_st': { ru: 'Статус «В работе» у отчётов', section: S },
  'org.policy.work_st_hint': {
    ru: 'Выключен: шкала сдачи — «К сдаче» → «Сдан», пункта «Взять в работу» и столбца «В работе» на «Доске» нет. Включён: шкала «К сдаче» → «В работе» → «Сдан». Из «К сдаче» отчёт сдаётся сразу в обоих случаях. При выключении отчёты «В работе» станут «К сдаче».',
    section: S,
  },
  'org.policy.work_st_short': { ru: 'Отметка «Взять в работу»', section: S },
  'org.policy.work_st_off.title': { ru: 'Выключить статус «В работе»?', section: S },
  'org.policy.work_st_off.text.one': {
    ru: '{n} отчёт «В работе» станет «К сдаче».',
    section: S,
  },
  'org.policy.work_st_off.text.few': {
    ru: '{n} отчёта «В работе» станут «К сдаче».',
    section: S,
  },
  'org.policy.work_st_off.text.many': {
    ru: '{n} отчётов «В работе» станут «К сдаче».',
    section: S,
  },
  'org.remind.title': { ru: 'Напоминания о сроках по умолчанию', section: S },
  'org.remind.day.one': { ru: 'за {n} день', section: S },
  'org.remind.day.few': { ru: 'за {n} дня', section: S },
  'org.remind.day.many': { ru: 'за {n} дней', section: S },
  'org.remind.remove': { ru: 'Убрать', section: S },
  'org.remind.add': { ru: '+ день', section: S },
  // Повтор дня в наборе (прототип v59, docs/deviations.md, п. 19): день не добавляется.
  'org.remind.exists.one': { ru: 'За {n} день уже есть в наборе', section: S },
  'org.remind.exists.few': { ru: 'За {n} дня уже есть в наборе', section: S },
  'org.remind.exists.many': { ru: 'За {n} дней уже есть в наборе', section: S },
  'org.remind.add_label': { ru: 'Добавить день напоминания', section: S },
  'org.remind.deadline': { ru: 'в день срока — всегда', section: S },
  'org.remind.hint': {
    ru: 'Этот набор получают новые подключённые виды отчётов. Для отдельного вида дни меняются в «Справочники → Виды отчётов». Отключить напоминание в день срока нельзя.',
    section: S,
  },
  'org.remind.short': { ru: 'Для новых видов отчётов', section: S },
  'org.remind.saved': { ru: 'Набор дней сохранён', section: S },
  'org.history.title': { ru: 'История изменений учётной политики · {n}', section: S },
  'org.history.empty': { ru: 'Изменений пока не было', section: S },
  'org.history.created': { ru: 'Учётная политика по умолчанию', section: S },
  'org.history.feature_on': { ru: 'Включена функция «{name}»', section: S },
  'org.history.feature_off': { ru: 'Отключена функция «{name}»', section: S },
  'org.history.task_confirm': { ru: 'Задачи требуют подтверждения: {state}', section: S },
  'org.history.report_confirm': {
    ru: 'Сдача отчётов требует подтверждения: {state}',
    section: S,
  },
  'org.history.pay_first': { ru: 'Сдача отчёта только после оплаты: {state}', section: S },
  'org.history.work_st': { ru: 'Статус «В работе» у отчётов: {state}', section: S },
  'org.history.part_pay': { ru: 'Частичная оплата налога: {state}', section: S },
  'org.history.work_st_reset': { ru: 'Отчёты «В работе» стали «К сдаче»: {n}', section: S },
  'org.history.on': { ru: 'включено', section: S },
  'org.history.off': { ru: 'выключено', section: S },
  'org.history.wait_days': {
    ru: 'Напоминание о неподтверждённой сдаче: через {from} → {n} дн.',
    section: S,
  },
  'org.history.remind_days': { ru: 'Дни напоминаний: за {from} → {days} дн.', section: S },
  'org.history.page_on': {
    ru: 'Страница контрагента: раздел «{name}» показывается',
    section: S,
  },
  'org.history.page_off': {
    ru: 'Страница контрагента: раздел «{name}» не показывается',
    section: S,
  },
  'org.history.reason': { ru: '{text} ({reason})', section: S },
  'org.history.system': { ru: 'Система', section: S },
  'org.settings.general': { ru: 'Общие', section: S },
  'org.settings.timezone': { ru: 'Часовой пояс', section: S },
  'org.settings.timezone_hint': { ru: '«Сегодня» и «эта неделя» считаются по нему', section: S },
  'org.settings.default_role': { ru: 'Роль по умолчанию для новых сотрудников', section: S },
  'org.settings.save': { ru: 'Сохранить настройки', section: S },
  'org.settings.saved': { ru: 'Настройки сохранены', section: S },

  // Отказы сервера — тем же текстом, что у сервера.
  'err.name_required': { ru: ORG_PROFILE_MESSAGES.name_required, section: 'Ошибки' },
  'err.inn_invalid': { ru: ORG_PROFILE_MESSAGES.inn_invalid, section: 'Ошибки' },
  'err.inn_taken': { ru: ORG_PROFILE_MESSAGES.inn_taken, section: 'Ошибки' },
  'err.okpo_invalid': { ru: ORG_PROFILE_MESSAGES.okpo_invalid, section: 'Ошибки' },
  'err.email_invalid': { ru: ORG_PROFILE_MESSAGES.email_invalid, section: 'Ошибки' },
  'err.org_form_required': { ru: ORG_PROFILE_MESSAGES.form_required, section: 'Ошибки' },
  'err.logo_too_large': { ru: ORG_PROFILE_MESSAGES.logo_too_large, section: 'Ошибки' },
  'err.logo_type': { ru: ORG_PROFILE_MESSAGES.logo_type, section: 'Ошибки' },
  'err.slug_invalid': { ru: SLUG_MESSAGES.slug_invalid, section: 'Ошибки' },
  'err.slug_reserved': { ru: SLUG_MESSAGES.slug_reserved, section: 'Ошибки' },
  'err.slug_taken': { ru: SLUG_MESSAGES.slug_taken, section: 'Ошибки' },
  'err.slug_many': { ru: SLUG_MESSAGES.slug_many, section: 'Ошибки' },
  'err.remind_days_invalid': { ru: REMIND_DAYS_MESSAGE, section: 'Ошибки' },
  'err.confirm_wait_days_invalid': { ru: CONFIRM_WAIT_DAYS_MESSAGE, section: 'Ошибки' },
  'err.default_role_owner': {
    ru: 'Роль владельца не бывает ролью по умолчанию',
    section: 'Ошибки',
  },
} as const satisfies Record<string, UiTextDefault>;
