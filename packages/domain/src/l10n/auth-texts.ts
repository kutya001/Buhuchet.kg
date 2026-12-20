import type { UiTextDefault } from './texts';

/**
 * Тексты входа и «Мой профиль» (задача #13): страница входа, «Забыли пароль?» и ввод кода — прототип
 * core/login.js showLogin; «Мой профиль» — modules/profile.js profileDlg; смена временного пароля и
 * предложение привязать Telegram после неё — core/login.js (шаги `first` и `tglink`). Ключи
 * `auth.forgot`, `auth.bad_login`, `auth.locked`, `auth.user_blocked`, `auth.org_blocked` и
 * `auth.code_sent` — из раздела `localization` refDB.json, с тем же текстом: их показывает страница
 * входа. `{min}` — наименьшая длина пароля, `{code}` — число цифр кода, `{minutes}` — числа из правил
 * входа (@buhuchet/domain). Тексты ошибок `err.*` совпадают с текстами ответов сервера
 * (packages/api/src/auth-errors.ts, modules/auth).
 */
export const AUTH_TEXTS = {
  // Страница входа
  'auth.brand_mode': { ru: 'Автоматизация бухгалтерского аутсорсинга', section: 'Вход' },
  'auth.title': { ru: 'Вход', section: 'Вход' },
  'auth.login': { ru: 'Логин', section: 'Вход' },
  'auth.password': { ru: 'Пароль', section: 'Вход' },
  'auth.password_show': { ru: 'Показать пароль', section: 'Вход' },
  'auth.password_hide': { ru: 'Скрыть пароль', section: 'Вход' },
  'auth.sign_in': { ru: 'Войти', section: 'Вход' },
  'auth.forgot': { ru: 'Забыли пароль?', section: 'Вход' },
  // Ссылка на лендинг под формой входа (прототип core/login.js `#lg-about`, задача #165).
  'auth.about': { ru: 'О платформе', section: 'Вход' },
  // Ошибка входа — плашкой над «Войти» (прототип core/login.js `LG_T`, решение заказчика 26.10.2026).
  'auth.bad_login': { ru: 'Неверный логин или пароль', section: 'Вход' },
  'auth.locked': {
    ru: 'Вход временно закрыт: слишком много неверных попыток. Попробуйте через 15 минут.',
    section: 'Вход',
  },
  'auth.user_blocked': {
    ru: 'Учётная запись заблокирована. Обратитесь к владельцу организации.',
    section: 'Вход',
  },
  'auth.org_blocked': {
    ru: 'Организация заблокирована. Обратитесь к администратору платформы.',
    section: 'Вход',
  },
  // Доступ организации закрыт по подписке (доработки 20.11.2026, блок 4, пункт 4; прототип
  // core/login.js `LG_T.sub`): только после верного пароля, владельцу не показывается.
  'auth.sub_closed': {
    ru: 'Доступ закрыт: подписка организации не оплачена. Обратитесь к владельцу организации.',
    section: 'Вход',
  },

  // «Забыли пароль?»
  'auth.reset_title': { ru: 'Восстановление пароля', section: 'Вход' },
  'auth.reset_text': { ru: 'Введите логин и нажмите «Получить код».', section: 'Вход' },
  'auth.get_code': { ru: 'Получить код', section: 'Вход' },
  'auth.back': { ru: 'Вернуться ко входу', section: 'Вход' },
  'auth.code_title': { ru: 'Введите код', section: 'Вход' },
  'auth.code_sent': {
    ru: 'Если к логину привязан Telegram, бот пришлёт код. Если код не пришёл, пароль сбросит владелец организации.',
    section: 'Вход',
  },
  'auth.code_ttl': { ru: 'Код действует {minutes} минут.', section: 'Вход' },
  'auth.code': { ru: 'Код из Telegram', section: 'Вход' },
  'auth.new_password': { ru: 'Новый пароль', section: 'Вход' },
  'auth.password_hint': { ru: 'Не короче {min} символов', section: 'Вход' },
  'auth.repeat_password': { ru: 'Повторите пароль', section: 'Вход' },
  'auth.change': { ru: 'Сменить пароль', section: 'Вход' },
  'auth.reset_note': {
    ru: 'После смены пароля все прежние сеансы завершатся, а бот сообщит о смене в Telegram.',
    section: 'Вход',
  },
  'auth.reset_done': { ru: 'Пароль изменён. Войдите с новым паролем.', section: 'Вход' },

  // Смена временного пароля и Telegram после неё
  'auth.temp_title': { ru: 'Смените временный пароль', section: 'Вход' },
  'auth.temp_text': {
    ru: 'Вы вошли с временным паролем. Придумайте свой: пока пароль не сменён, работать в программе нельзя.',
    section: 'Вход',
  },
  'auth.temp_password': { ru: 'Временный пароль', section: 'Вход' },
  'auth.tg_title': { ru: 'Привяжите Telegram', section: 'Вход' },
  'auth.tg_text': {
    ru: 'Бот будет напоминать о сроках отчётов и пришлёт код, если вы забудете пароль. Откройте ссылку в Telegram — бот привяжет чат и пришлёт подтверждение.',
    section: 'Вход',
  },
  'auth.later': { ru: 'Позже', section: 'Вход' },
  'auth.continue': { ru: 'Продолжить', section: 'Вход' },

  // Вход администратора платформы: код из Telegram (docs/deviations.md п. О-13)
  'auth.admin_code_title': { ru: 'Код для входа в Админку', section: 'Вход' },
  'auth.admin_code_sent': {
    ru: 'Бот прислал код в ваш Telegram. Код действует {minutes} минут.',
    section: 'Вход',
  },
  'auth.admin_tg_title': { ru: 'Привяжите Telegram', section: 'Вход' },
  'auth.admin_tg_text': {
    ru: 'Чтобы войти в Админку, нужен код из Telegram. Откройте ссылку в Telegram и нажмите «Старт» — бот привяжет чат. Затем войдите снова.',
    section: 'Вход',
  },
  'auth.admin_tg_done': { ru: 'Telegram привязан — войти', section: 'Вход' },

  // Ошибки полей
  'auth.err.login': { ru: 'Введите логин', section: 'Вход' },
  'auth.err.password': { ru: 'Введите пароль', section: 'Вход' },
  'auth.err.current': { ru: 'Введите текущий пароль', section: 'Вход' },
  'auth.err.short': { ru: 'Пароль короче {min} символов', section: 'Вход' },
  'auth.err.mismatch': { ru: 'Пароли не совпадают', section: 'Вход' },
  'auth.err.same': { ru: 'Новый пароль совпадает с текущим', section: 'Вход' },
  'auth.err.code': { ru: 'Введите код из Telegram: {code} цифр', section: 'Вход' },
  'form.too_long': { ru: 'Слишком длинное значение', section: 'Формы' },
  // Ошибки ответа API по коду (`err.<код>`, useErrorText; `err.<код>.<вариант>` — по details.variant).
  // Подстановки — из details ответа; чего-то нет — экран показывает текст сервера.
  'err.invalid_credentials': { ru: 'Неверный логин или пароль', section: 'Ошибки' },
  'err.login_locked': {
    ru: 'Вход временно закрыт: слишком много неверных попыток. Попробуйте через {minutes} минут.',
    section: 'Ошибки',
  },
  'err.employee_blocked': {
    ru: 'Учётная запись заблокирована. Обратитесь к владельцу организации.',
    section: 'Ошибки',
  },
  'err.user_blocked': {
    ru: 'Учётная запись заблокирована. Обратитесь к владельцу организации.',
    section: 'Ошибки',
  },
  'err.user_blocked.platform_admin': {
    ru: 'Учётная запись заблокирована. Обратитесь к администратору платформы.',
    section: 'Ошибки',
  },
  'err.account_locked': {
    ru: 'Вход заблокирован: {failures} неверных паролей подряд. Обратитесь к владельцу организации — он выдаст новый пароль.',
    section: 'Ошибки',
  },
  'err.account_locked.owner': {
    ru: 'Вход заблокирован: {failures} неверных паролей подряд. Обратитесь к администратору платформы — он выдаст новый пароль.',
    section: 'Ошибки',
  },
  // Вход закрыт кнопкой «Это не я» под сообщением бота (прототип v101 core/login.js, `LG_T.notMe`).
  'err.account_locked.not_me': {
    ru: 'Вход закрыт кнопкой «Это не я» в Telegram. Обратитесь к владельцу организации — он выдаст новый пароль.',
    section: 'Ошибки',
  },
  'err.account_locked.not_me_owner': {
    ru: 'Вход закрыт кнопкой «Это не я» в Telegram. Обратитесь к администратору платформы — он выдаст новый пароль.',
    section: 'Ошибки',
  },
  'err.auth_ip_limited': {
    ru: 'Слишком много попыток входа с этого адреса. Попробуйте через {minutes} минут.',
    section: 'Ошибки',
  },
  'err.server_busy': {
    ru: 'Сервер занят, попробуйте ещё раз через несколько секунд',
    section: 'Ошибки',
  },
  'err.admin_code_invalid': {
    ru: 'Код неверный или истёк. После {attempts} неверных кодов войдите заново.',
    section: 'Ошибки',
  },
  'err.admin_code_limited': {
    ru: 'Слишком много кодов для входа. Попробуйте через {minutes} минут.',
    section: 'Ошибки',
  },
  'err.admin_code_limited.day': {
    ru: 'Слишком много кодов для входа за сутки. Если вы не входили, кто-то знает ваш пароль: смените его кнопкой «Забыли пароль?» — вход откроется.',
    section: 'Ошибки',
  },
  'err.telegram_unavailable.admin': {
    ru: 'Telegram-бот не подключён: вход в Админку невозможен без кода из Telegram.',
    section: 'Ошибки',
  },
  'err.telegram_send_failed': {
    ru: 'Не удалось отправить код в Telegram. Попробуйте войти ещё раз через минуту.',
    section: 'Ошибки',
  },
  'err.org_blocked': {
    ru: 'Организация заблокирована. Обратитесь к администратору платформы.',
    section: 'Ошибки',
  },
  'err.sub_closed': {
    ru: 'Доступ закрыт: подписка организации не оплачена. Обратитесь к владельцу организации.',
    section: 'Ошибки',
  },
  'err.sub_closed_owner': {
    ru: 'Доступ закрыт: подписка организации не оплачена. Оплатите её в «Моя организация» → «Подписка».',
    section: 'Ошибки',
  },
  'err.password_change_required': {
    ru: 'Смените временный пароль, чтобы продолжить',
    section: 'Ошибки',
  },
  'err.current_password_invalid': { ru: 'Текущий пароль неверный', section: 'Ошибки' },
  'err.password_same': { ru: 'Новый пароль совпадает с текущим', section: 'Ошибки' },
  'err.reset_code_invalid': { ru: 'Код неверный или истёк', section: 'Ошибки' },
  'err.telegram_unavailable': {
    ru: 'Telegram-бот пока не подключён к платформе',
    section: 'Ошибки',
  },
  'err.telegram_unavailable.reset': {
    ru: 'Telegram-бот пока не подключён к платформе. Пароль сбросит владелец организации.',
    section: 'Ошибки',
  },
  'err.unauthorized': { ru: 'Войдите в систему', section: 'Ошибки' },
  'err.origin_mismatch': { ru: 'Запрос с другого сайта отклонён', section: 'Ошибки' },
  'err.validation_failed': { ru: 'Неверные данные запроса', section: 'Ошибки' },
  'err.internal_error': { ru: 'Внутренняя ошибка', section: 'Ошибки' },
  // Защита тяжёлых запросов (docs/decisions.md, п. 38; docs/deviations.md, п. 42).
  'err.query_timeout': {
    ru: 'Запрос выполнялся слишком долго. Попробуйте ещё раз.',
    section: 'Ошибки',
  },
  'err.export_busy': {
    ru: 'Предыдущая выгрузка в Excel ещё готовится. Попробуйте позже.',
    section: 'Ошибки',
  },
  'err.export_limit': {
    ru: 'Не больше {n} выгрузок в Excel за час. Попробуйте позже.',
    section: 'Ошибки',
  },
  // Обрыв связи и непонятный ответ сервера.
  'err.network': {
    ru: 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.',
    section: 'Ошибки',
  },
  'err.unknown': { ru: 'Не получилось. Попробуйте ещё раз.', section: 'Ошибки' },
  // Технические работы на время выпуска (ТЗ «Доработки 06.12.2026», П19; аудит Н-69).
  'err.maintenance': {
    ru: 'Идут технические работы, сохранение недоступно несколько минут',
    section: 'Ошибки',
  },

  // «Мой профиль»
  'profile.title': { ru: 'Мой профиль', section: 'Профиль' },
  'profile.main': { ru: 'Основное', section: 'Профиль' },
  'profile.fio': { ru: 'ФИО', section: 'Профиль' },
  // «Отображаемое имя» меняет сам сотрудник (решение заказчика 06.11.2026, прототип v74 shortDlg).
  'profile.display_name': { ru: 'Отображаемое имя', section: 'Профиль' },
  'profile.display_name.change': { ru: 'Изменить', section: 'Профиль' },
  'profile.display_name.done': { ru: 'Отображаемое имя сохранено', section: 'Профиль' },
  // Фото профиля (доработки 20.12.2026, П6; прототип v214 modules/profile.js pfPhotoPick, pfPhotoDel).
  'profile.photo': { ru: 'Фото профиля', section: 'Профиль' },
  'profile.photo.hint': {
    ru: 'Фото видят коллеги. Если вас добавят в блок «Команда», оно будет на сайте организации',
    section: 'Профиль',
  },
  'profile.photo.upload': { ru: 'Загрузить фото', section: 'Профиль' },
  'profile.photo.replace': { ru: 'Заменить фото', section: 'Профиль' },
  'profile.photo.remove': { ru: 'Убрать фото', section: 'Профиль' },
  'profile.photo.saved': { ru: 'Фото профиля сохранено', section: 'Профиль' },
  'profile.photo.removed': { ru: 'Фото убрано', section: 'Профиль' },
  'profile.photo.del.title': { ru: 'Убрать фото профиля?', section: 'Профиль' },
  'profile.photo.del.text': {
    ru: 'Вместо фото снова будут инициалы, в том числе на сайте организации в блоке «Команда».',
    section: 'Профиль',
  },
  'profile.photo.err.type': { ru: 'Только фото (JPG, PNG, WEBP, HEIC)', section: 'Профиль' },
  'profile.photo.err.heic': {
    ru: 'Этот браузер не читает фото HEIC: сохраните его как JPG',
    section: 'Профиль',
  },
  'profile.photo.err.size': { ru: 'Файл больше 10 МБ', section: 'Профиль' },
  'profile.photo.err.read': {
    ru: 'Не удалось прочитать фото: файл повреждён или это не картинка',
    section: 'Профиль',
  },
  'profile.login': { ru: 'Логин', section: 'Профиль' },
  'profile.phone': { ru: 'Телефон', section: 'Профиль' },
  'profile.role': { ru: 'Роль', section: 'Профиль' },
  'profile.platform_admin': { ru: 'Администратор платформы', section: 'Профиль' },
  'profile.tg': { ru: 'Telegram для уведомлений', section: 'Профиль' },
  'profile.tg_linked': { ru: 'Привязан', section: 'Профиль' },
  'profile.tg_unlink': { ru: 'Отвязать', section: 'Профиль' },
  'profile.tg_missing': {
    ru: 'Telegram не привязан: напоминания не приходят, а восстановить пароль самостоятельно нельзя.',
    section: 'Профиль',
  },
  'profile.tg_copy': { ru: 'Скопировать ссылку', section: 'Профиль' },
  'profile.tg_copied': { ru: 'Ссылка скопирована', section: 'Профиль' },
  'profile.tg_hint': {
    ru: 'Ссылка одноразовая и действует {minutes} минут. Бот проверит её, привяжет чат и пришлёт подтверждение.',
    section: 'Профиль',
  },
  'profile.tg_prev': {
    ru: 'Прежний Telegram {name}: другой чат бот привяжет только по коду, который пришлёт туда.',
    section: 'Профиль',
  },
  'profile.tg_prev_unnamed': {
    ru: 'Прежний Telegram: другой чат бот привяжет только по коду, который пришлёт туда.',
    section: 'Профиль',
  },
  'profile.tg_done': { ru: 'Telegram привязан', section: 'Профиль' },
  'profile.tg_unlinked': { ru: 'Telegram отвязан', section: 'Профиль' },
  'profile.settings': { ru: 'Личные настройки', section: 'Профиль' },
  'profile.theme': { ru: 'Тема', section: 'Профиль' },
  'profile.theme_light': { ru: 'Светлая', section: 'Профиль' },
  'profile.theme_dark': { ru: 'Тёмная', section: 'Профиль' },
  'profile.password': { ru: 'Смена пароля', section: 'Профиль' },
  'profile.current_password': { ru: 'Текущий пароль', section: 'Профиль' },
  'profile.repeat': { ru: 'Повторите', section: 'Профиль' },
  'profile.password_changed': {
    ru: 'Пароль изменён. Другие сеансы завершены.',
    section: 'Профиль',
  },
  'btn.done': { ru: 'Готово', section: 'Кнопки' },
} as const satisfies Record<string, UiTextDefault>;
