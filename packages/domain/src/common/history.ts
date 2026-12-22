/**
 * История изменений (ТЗ «Общие правила для всей платформы»): любое изменение важных данных
 * записывается — кто, когда, что было и что стало. Здесь — что считается изменением и как значения
 * полей попадают в историю; запись в базу — `writeHistory` и `updateWithHistory` из @buhuchet/db.
 */

/** Записи, у которых ведётся история. Модуль добавляет свои, когда появляются его таблицы. */
export const HISTORY_ENTITIES = [
  'organization',
  'org_settings',
  // Подписка организации (доработки 20.11.2026, блоки 4–6): изменения администратора, проверка чека.
  'subscription',
  // Виды подписок и «Цены и реквизиты» платформы (блок 6, пункты 5–6) — история платформы.
  'subscription_plan',
  'subscription_settings',
  'user',
  'employee',
  'role',
  'contractor',
  // Страница контрагента по ссылке (задача 2.42): включение, код, разделы, открытия.
  'contractor_page',
  // Файлы от контрагентов (доработки 14.11.2026, блок 2): отправлен, принят, отклонён, удалён через 30 дней.
  'sent_file',
  // Загрузка контрагентов из Excel (задача 2.16): кто, когда, сколько создано и пропущено.
  'contractor_import',
  'assignment',
  'report',
  'task',
  // Повторяющаяся задача (доработки 28.11.2026: повторяющиеся задачи, блок 3): настроен, изменён,
  // остановлен, возобновлён. Запросы администратору всех видов — прежний вид `dict_request`.
  'task_series',
  'file',
  // Свои папки файлов организации (доработки 19.12.2026, П9): создана, переименована, удалена.
  'file_folder',
  'org_report_type',
  'dict_request',
  'org_account',
  'employee_wallet',
  // Деньги контрагента: поступление, оплата налога и другие операции (задача 2.19).
  'money_operation',
  // Оплата за обслуживание с распределением по месяцам (задача 2.21).
  'fee_payment',
  // Разовая услуга и её оплаты (задача 2.22).
  'one_off_service',
  'one_off_service_payment',
  // Проект контрагента (задача 2.26): поля, ответственные, работы, файлы.
  'project',
  // Оплата по проекту — транш (задача 2.26, часть 2).
  'project_payment',
  // Показатели контрагентов: показатель (настройка, «Кому вести»), значение за месяц, ввод из Excel.
  'indicator',
  'indicator_value',
  'indicator_import',
  'news',
  'ui_text',
  'platform_dict',
  // Админка → «Телеграм» → «Рассылка»: кто, когда, кому и с каким текстом поставил объявление (задача 2.41).
  'telegram_broadcast',
  // Админка → «Телеграм» → «Бот платформы» → «Сообщения с таблицами» (поток Т, задача Т1).
  'telegram_bot',
  // Админка → «Файлы» (доработки 20.11.2026, пакет 2, блок 5): лишний файл хранилища удалён, удалённый
  // файл возвращён — история платформы (прототип `ent:'pfile'`).
  'storage_file',
  // «Витрина данных» → «API Токены» (доработки 20.11.2026: Витрина данных, блок 5): выпуск, перевыпуск,
  // отзыв токена организации; токены Админки — в истории платформы.
  'dm_token',
  // «Витрина данных» → «Шаблоны» Админки (блок 2, пункт 2; блок 3, пункт 1): создан, копия, правка,
  // смена состояния с причиной — история платформы (прототип `dmHist`).
  'dm_template',
  // Консоль запросов «Витрины данных» (доработки 27.11.2026: консоль запросов, блок 2, пункт 9): журнал
  // запусков — история платформы видом события «Запрос консоли», хранится год (миграция 0177).
  'dm_console',
  // «План запроса» консоли (аудит 06.12.2026, Н-44): кто и какой запрос оценил — история платформы
  // отдельным видом, чтобы «История» консоли (только `dm_console`) осталась как в прототипе: «В журнал
  // консоли он не пишется». ОТКЛОНЕНИЕ: docs/deviations.md#С-7
  'dm_console_plan',
  // «Витрина данных» → «Ссылки» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке,
  // блок 5): выдача, смена кода, отзыв, закрытие после неверных кодов — история организации, у ссылки на
  // одного контрагента — и его история.
  'dm_link',
] as const;
export type HistoryEntity = (typeof HISTORY_ENTITIES)[number];

/**
 * Что сделали с записью. Смена статуса с откатом — отдельная «История статусов» (#17), не здесь.
 * Модуль добавляет свои действия (например, «напоминание отправлено»), когда они появляются.
 */
export const HISTORY_ACTIONS = [
  'create',
  'update',
  'delete',
  // Учётная запись: вход закрыт после 10 неверных паролей подряд (от имени системы, миграция 0095).
  'login_lock',
  // Учётная запись: нажато «Это не я» под сообщением бота о безопасности — сеансы завершены, вход
  // закрыт (поток Т, задача Т4; прототип v101).
  'not_me',
  // Админка → карточка пользователя (прототип v83): карточку открыл администратор платформы; он же
  // завершил все сеансы пользователя.
  'card_view',
  'sessions_end',
  // Страница контрагента по ссылке: включена, выключена, сменён код, скопирована и отправлена ссылка,
  // открыта контрагентом, ввод кода закрыт после неверных кодов подряд, страница закрыта до смены
  // кода после неверных кодов за сутки (docs/deviations.md п. О-21).
  'page_on',
  'page_off',
  'page_code',
  'page_copy',
  // Скопирован код доступа (прототип v86, `codecopy`).
  'page_code_copy',
  'page_send',
  'page_open',
  'page_lock',
  // Telegram контрагента (прототип v92): запрос клиента, подтверждён, отклонён, отключён сотрудником,
  // отключён самим клиентом командой «Отключить».
  'page_tg_request',
  'page_tg_on',
  'page_tg_no',
  'page_tg_off',
  'page_tg_leave',
  // «К оплате» клиенту в Telegram (задача К4): отправка, «Оплатил», вопрос клиента бухгалтеру и ответ
  // сотрудника клиенту из Telegram.
  'page_tg_pay',
  'page_tg_paid',
  'page_tg_question',
  'page_tg_answer',
  // Напоминание о долге (задача К5): клиент выключил его кнопкой «Не напоминать» и включил снова.
  'page_tg_nodebt',
  'page_tg_debt_on',
  'page_close',
  // Страница контрагента (доработки 14.11.2026, блок 6; прототип v116): «Я оплатил» с чеком и код,
  // отправленный в Telegram («Забыли код?» на странице или команда бота «Код от страницы»).
  'page_paid',
  'page_code_tg',
  // Обзор страницы контрагентом (доработки 15.11.2026; прототип v120 `cphTourEnd`): досмотрел до
  // «Готово» или закрыл на шаге N из M.
  'page_tour',
  // Файлы записи (блок «Файлы»): «Прикреплён файл», «Удалён файл» — в истории той записи; скрыт со
  // страницы контрагента и снова показывается на ней (решение заказчика 06.11.2026).
  'file_attach',
  'file_delete',
  // «Изменить файл» (прототип v95): название, примечание, замена файла — что изменилось, в `changes`.
  'file_edit',
  'file_hide',
  'file_show',
  // «Вернуть» удалённый файл администратором платформы (доработки 20.11.2026, пакет 2, блок 5, пункт 4)
  // и «Удалить» лишний файл хранилища (пункт 2) — в истории записи и платформы.
  'file_restore',
  'storage_delete',
  // Экран «Подписка» владельца (доработки 20.11.2026, блок 5, пункт 7): чек отправлен на проверку и
  // файл чека заменён до проверки — в истории подписки организации.
  'sub_pay_send',
  'sub_receipt_replace',
  // Файлы от контрагентов (доработки 14.11.2026, блок 2; прототип v112): контрагент отправил файлы
  // (одна запись на отправку), сотрудник принял или отклонил с причиной, непринятый удалён через 30 дней.
  'sent_file_send',
  'sent_file_accept',
  'sent_file_reject',
  'sent_file_purge',
  // Плата за обслуживание: «Напоминание в WhatsApp о долге за обслуживание» (задача 2.21).
  'remind',
  // «Скопировать для клиента»: текст «К оплате» за месяц (доработки 13.11.2026, К4; прототип v94).
  'pay_text_copy',
  // Работы проекта: «Добавлена работа», «Сделано», «Снова в работе» (задача 2.26).
  'work_add',
  'work_done',
  'work_undone',
  // Справочники платформы: загрузка из Excel и её откат («Загрузки»).
  'import',
  'rollback',
  // Подписка организации (доработки 20.11.2026, блок 6, пункт 3): чек подтверждён или отклонён
  // администратором платформы.
  'sub_paid',
  'sub_rejected',
  // «Витрина данных» → API-токен: перевыпущен (старый работает ещё сутки) и отозван.
  'dm_reissue',
  'dm_revoke',
  // Шаблон «Витрины данных»: создан копированием другого; состояние сменилось (с причиной у
  // «Отключить» и «Включить», без неё — у «Опубликовать», проверки после выпуска и ночью).
  'dm_copy',
  'dm_state',
  // «Запрос консоли»: выполнен на экран или выгружен в Excel — текст, параметры, строк, время, итог.
  'dm_console_run',
  'dm_console_export',
  // «План запроса» консоли построен или база отказала (аудит 06.12.2026, Н-44).
  'dm_console_plan',
  // Повтор задачи (доработки 28.11.2026: повторяющиеся задачи, блок 3, пункт 6): «Повтор настроен»,
  // «Повтор изменён», «Повтор остановлен», «Повтор возобновлён» — в истории задачи и серии.
  'series_set',
  'series_edit',
  'series_stop',
  'series_resume',
  // Без человека (ночной запуск «Задачи: повторы»): «Задача поставлена по повтору», «Повтор закончился».
  'series_make',
  'series_end',
  // Ссылка на дашборд (доработки 11.12.2026, блок 5): «код изменён» и «закрыта: 10 неверных кодов за
  // сутки» (выдача — `create`, отзыв — `dm_revoke`).
  'dm_code',
  'dm_close',
  // Дашборд шаблона в Админке (доработки 11.12.2026, блок 2, пункт 4): черновик сохранён, черновик
  // отменён, «Дашборд опубликован: версия N».
  'dm_dash_draft',
  'dm_dash_drop',
  'dm_dash_publish',
  // Сайт организации (доработки 20.12.2026, сайт П3, П6, П7; прототип `log('org','site',…)`): опубликован
  // (первый раз) и опубликованы изменения, снят с публикации и разрешён администратором платформы,
  // отправлен на проверку, жалоба посетителя (пишет функция страницы без входа, без автора).
  'site_publish',
  'site_off',
  'site_on',
  'site_review',
  'site_complaint',
] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];

/** Значение поля в истории — как в JSON. */
export type HistoryValue =
  string | number | boolean | null | HistoryValue[] | { [key: string]: HistoryValue };

/** Одно изменённое поле: было → стало. У секретных полей значений нет — только факт изменения. */
export interface HistoryChange {
  field: string;
  from?: HistoryValue;
  to?: HistoryValue;
}

/**
 * Поля, значения которых в историю не пишутся никогда, — только факт изменения. Кроме списка
 * секретным считается любое поле с окончанием Hash, Token или Secret (хеш сеанса, код
 * привязки Telegram, хеш кода страницы контрагента): так новое секретное поле не утечёт случайно.
 */
export const HISTORY_SECRET_FIELDS: readonly string[] = ['passwordHash'];
const SECRET_FIELD_SUFFIX = /(Hash|Token|Secret)$/;

/** Секретное ли поле: по общему правилу или по списку вызова. */
export function isSecretField(field: string, extra: readonly string[] = []): boolean {
  return (
    HISTORY_SECRET_FIELDS.includes(field) ||
    SECRET_FIELD_SUFFIX.test(field) ||
    extra.includes(field)
  );
}

/** Убрать значения секретных полей из готового списка изменений. */
export function redactChanges(
  changes: readonly HistoryChange[],
  secretFields: readonly string[] = [],
): HistoryChange[] {
  return changes.map((c) => (isSecretField(c.field, secretFields) ? { field: c.field } : c));
}

/** Значение поля для истории: дата — строкой ISO, отсутствие — null, вложенное — как в JSON. */
export function toHistoryValue(value: unknown): HistoryValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(toHistoryValue);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, toHistoryValue(v)]),
    );
  }
  return String(value);
}

/** Одинаковы ли значения; у объектов порядок ключей не важен, у массивов — важен. */
export function sameHistoryValue(a: HistoryValue, b: HistoryValue): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => sameHistoryValue(x, b[i]!))
    );
  }
  const ka = Object.keys(a);
  return (
    ka.length === Object.keys(b).length && ka.every((k) => k in b && sameHistoryValue(a[k]!, b[k]!))
  );
}

/**
 * Что изменит правка: поля из `patch`, значение которых отличается от `before`. Поля со значением
 * undefined правкой не считаются (их не трогают). Порядок — как в `patch`.
 */
export function diffChanges(
  before: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
  /** Секретные поля сверх общего правила (`isSecretField`). */
  secretFields: readonly string[] = [],
): HistoryChange[] {
  const changes: HistoryChange[] = [];
  for (const [field, next] of Object.entries(patch)) {
    if (next === undefined) continue;
    const from = toHistoryValue(before[field]);
    const to = toHistoryValue(next);
    if (sameHistoryValue(from, to)) continue;
    changes.push(isSecretField(field, secretFields) ? { field } : { field, from, to });
  }
  return changes;
}
