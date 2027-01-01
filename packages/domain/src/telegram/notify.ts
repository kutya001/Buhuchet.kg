/*
 * Уведомления в Telegram (ТЗ «Уведомления в Telegram»; прототип modules/profile.js — `NMODES`,
 * `NKINDS`, `notifyBox`; admin/telegram.js — журнал `TG_LOG`, `tgSvc`, `tgNoRetry`): журнал отправок
 * и очередь с повторами, режим и переключатели сотрудника (задача 2.25, docs/decisions.md, п. Б-5).
 */

/**
 * Состояние строки журнала (прототип: «Ожидает», «Отправлено», «Ошибка»); «устарело» — ждало дольше
 * суток (организация заблокирована, бот отключён) и уже не отправляется (аудит 06.12.2026, Н-47).
 */
export const OUTBOX_STATUSES = ['pending', 'sent', 'error', 'stale'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

/**
 * Что за сообщение (столбец «Что» журнала Админки): напоминания за день (одно сообщение в день, по
 * понедельникам — со сводкой на неделю), события задач и отчётов — сразу, служебные сообщения бота.
 */
export const OUTBOX_KINDS = [
  'reminders',
  'task_new',
  'task_on_confirm',
  'task_confirmed',
  'task_rework',
  'task_cancelled',
  'report_fix',
  'code',
  'linked',
  'relinked',
  'unlinked',
  'pass_changed',
  'pass_reset',
  'broadcast',
  'lead',
  // Вход закрыт после 10 неверных паролей подряд: пользователю и тому, кто снимает блокировку.
  'login_locked',
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-30 — оповещение о сбое администратору платформы.
  'alert',
  // Код подтверждения замены Telegram в прежний чат и «страница контрагента закрыта» ответственному
  // (docs/deviations.md, пп. О-20, О-21).
  'relink_code',
  'page_closed',
  // «Проверить бота» в «Мой профиль»: сообщение с таблицей и кнопкой (поток Т, задача Т1).
  'bot_test',
  // Telegram контрагента (прототип v92): запрос на подключение — ответственному сотруднику.
  'cp_tg_request',

  // Действия из чата бота (поток Т, задача Т2): постановщику — «задача взята в работу» и «задача
  // выполнена»; просьба бота прислать файл или причину ответом на сообщение.
  'task_started',
  'task_done',
  'bot_ask',
  // «Напомнить» под сводкой недели (поток Т, задача Т3): сотруднику — список его просроченного.
  'nudge',
  // «Это не я» под сообщением о безопасности (поток Т, задача Т4): ответ нажавшему и сообщение тем,
  // кто выдаёт новый пароль.
  'not_me',
  // Ответ на команду меню бота: «Сегодня», «Неделя», «Просрочено», карточка контрагента (поток Т,
  // задача Т5).
  'bot_cmd',
  // Общий чат фирмы (поток Т, задача Т8): сводка дня, «подключён» и «отключён» — в группу.
  'group',
  // Доработки 14.11.2026: ответственному — «новый файл от контрагента» (блок 2, пункт 2).
  'cp_file',
  // Доработки 14.11.2026, блок 1: владельцу — «Организация создана» и «Задать пароль» с одноразовой
  // ссылкой. Как код — без текста и кнопок в журнале и без повтора (прототип v113 «Ссылка, чтобы задать пароль»).
  'setup_link',
  // Подписки (доработки 20.11.2026, блок 4, пункт 3; блок 2, пункт 5): владельцам — срок, итог проверки
  // чека, память 80 % и 100 %; уходят и при закрытом по подписке доступе, отключить нельзя.
  'sub',
  // Администраторам платформы: новый чек на проверку и повтор каждый день (блок 6, пункт 3), первое
  // появление расхождений сверки хранилища (пакет 2, блок 3, пункт 6).
  'sub_check',
  'storage_check',
  // «Витрина данных» (Витрина данных, блок 5, пункт 10; общий план 20.11, этап 3, П5): владельцам —
  // API-токен создан, отозван, до конца срока 7 дней.
  'dm_token',
  // Ссылки на дашборды (доработки 11.12.2026: дашборды, блок 5, пункт 12; этап 2): выдавшему и владельцам —
  // ссылку закрыли неверные коды, до конца срока 7 дней; выдавшему — дашборд открыли по ссылке.
  'dm_link',
  // Повторяющиеся задачи (доработки 28.11.2026, блок 6, пункт 4): постановщику — «Повтор закончился»
  // и «Повтор остановлен» (прототип `task-series.js`).
  'task_series_end',
  'task_series_stop',
  // Запросы администратору (доработки 28.11.2026, блок 5): автору — «Ответ на запрос»;
  // администраторам платформы — «Новый запрос» и «Ответ автора в запросе» (прототип `requests.js`).
  'request',
  'request_new',
  'request_reply',
  // Сайт организации (доработки 20.12.2026, сайт П7): владельцам — «снят с публикации» и «публикация
  // разрешена»; администраторам платформы — жалоба посетителя на сайт.
  'site',
  'site_complaint',
  // Обращения (сайт П8, П9): получателям — новое обращение с сайта и повтор о «Новом» дольше рабочего дня;
  // ответственному за контрагента — новое сообщение с его страницы.
  'site_appeal',
  'site_appeal_rep',
  'cp_msg',
  // Подключение ИИ (доработки 25.12.2026, П12): администраторам платформы — «подключён ИИ администратора».
  'ai_admin',
  // Смена владельца организации (доработки 25.12.2026, В9): прежнему владельцу — всегда, новому — если он
  // был сотрудником.
  'owner_changed',
  // Доработки 26.12.2026: получателю — «Вам переданы дела» (П3); участникам — замещение (П4); ответственному —
  // перемена сведений с месяца (П5) и «Договор заканчивается» (П10).
  'handover',
  'stand_in',
  'info_change',
  'contract_end',
  // «Управленческий учёт» (доработки 01.01.2027, П10, И4): сотруднику — «расчётный листок готов», тем, кто
  // видит деньги фирмы (maView), — «оплатить до», тем, кто видит зарплату (payView), — конец стажировки.
  // Новый вид `ma_*` с суммой или именем — скрыть и в журнале Админки: `outboxHide` и app.admin_telegram_journal.
  'ma_slip',
  'ma_due',
  'ma_intern',
] as const;
export type OutboxKind = (typeof OUTBOX_KINDS)[number];

/** Служебные сообщения бота уходят сразу и пишутся в журнал после отправки (docs/deviations.md, п. 12). */
export const SERVICE_KINDS: readonly OutboxKind[] = [
  'code',
  'linked',
  'relinked',
  'unlinked',
  'pass_changed',
  'pass_reset',
  'relink_code',
  'setup_link',
  'owner_changed',
];

/**
 * Сообщения с кодом: в журнал отправок пишутся без текста и повторно не отправляются
 * (docs/deviations.md, п. 12).
 */
export const CODE_KINDS = [
  'code',
  'relink_code',
  'setup_link',
] as const satisfies readonly OutboxKind[];

/** Пачка отправки и пауза между пачками (прототип: «отправляются пачками»; предел Telegram — 30 в секунду). */
export const OUTBOX_BATCH = 25;
export const OUTBOX_PAUSE_MS = 1200;
/** За один запуск — не больше стольких пачек: запуск расписания должен уложиться в минуту. */
export const OUTBOX_MAX_BATCHES = 8;
/** После стольких попыток строка получает «Ошибка» (прототип: «после 5 повторов»). */
export const OUTBOX_MAX_TRIES = 5;
/** Пока строка отправляется, её не берёт другой запуск: столько секунд. */
export const OUTBOX_LEASE_SECONDS = 120;
/** Длина текста ошибки в журнале. */
export const OUTBOX_ERROR_MAX = 300;
/**
 * Код итога строки, получатель которой отвязал или сменил Telegram или заблокирован: пишется в «Ошибку»
 * журнала вместо ответа Telegram, текст для Админки — по словарю (задача 2.41).
 */
export const OUTBOX_UNDELIVERABLE = 'recipient_unlinked';
/** Код итога строки, получатель которой остановил бота (аудит Н-46): сообщение не отправляется. */
export const OUTBOX_BOT_STOPPED = 'bot_stopped';
/** Код итога строки, которая ждала отправки дольше суток (аудит Н-47, `app.telegram_outbox_expire`). */
export const OUTBOX_STALE = 'stale';
/** Подписи кодов итога в «Ошибке» журнала по словарю; остальное в «Ошибке» — ответ Telegram как есть. */
export const OUTBOX_RESULT_TEXTS = {
  [OUTBOX_UNDELIVERABLE]: 'tgadm.err.unlinked',
  [OUTBOX_BOT_STOPPED]: 'tgadm.err.bot_stopped',
  [OUTBOX_STALE]: 'tgadm.err.stale',
} as const;

/** Ключ словаря для кода итога строки или null — ошибка Telegram (показывается как есть). */
export function outboxResultTextKey(
  error: string,
): (typeof OUTBOX_RESULT_TEXTS)[keyof typeof OUTBOX_RESULT_TEXTS] | null {
  return Object.hasOwn(OUTBOX_RESULT_TEXTS, error)
    ? OUTBOX_RESULT_TEXTS[error as keyof typeof OUTBOX_RESULT_TEXTS]
    : null;
}

/**
 * Через сколько секунд повторить после временной ошибки: сколько попросил Telegram (429), иначе 1, 2,
 * 4, 8 минут после 1–4-й попытки.
 */
export function outboxRetryDelaySeconds(tries: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds && retryAfterSeconds > 0) return Math.ceil(retryAfterSeconds);
  return 60 * 2 ** Math.max(0, Math.min(tries, OUTBOX_MAX_TRIES) - 1);
}

/*
 * Пределы Telegram при отправке очереди (аудит 06.12.2026, Н-48, Н-50): всего — не больше 30 сообщений в
 * секунду, в один чат — около одного в секунду. Очередь всех организаций разбирает один отправитель
 * (`OUTBOX_SEND_LEASE`), разные чаты — одновременно, сообщения одного чата — по порядку.
 */

/** Между любыми двумя отправками — не меньше стольких миллисекунд (25 в секунду, с запасом до 30). */
export const OUTBOX_GAP_MS = 40;
/** Между сообщениями в один чат — не меньше стольких миллисекунд. */
export const OUTBOX_CHAT_GAP_MS = 1000;
/** Сколько чатов отправляется одновременно. */
export const OUTBOX_PARALLEL_CHATS = 10;
/** За один круг отправитель берёт из очереди всех организаций не больше стольких строк (около 10 с). */
export const OUTBOX_ROUND_MAX = 250;
/**
 * Отправитель очереди работает не дольше стольких миллисекунд: запуск расписания — раз в минуту, следующий
 * продолжит. Остаток уйдёт в следующую минуту.
 */
export const OUTBOX_SEND_BUDGET_MS = 45_000;
/** Если Telegram ответил «слишком часто» (429) без срока — подождать столько секунд. */
export const OUTBOX_TOO_MANY_SECONDS = 5;
/**
 * Один отправитель очереди на все организации: занятие через счёт частоты действий (`app.rate_limit_take`).
 * Отправитель, который упал и не отпустил, считается идущим `leaseSeconds`.
 */
export const OUTBOX_SEND_LEASE = {
  kind: 'tg_send',
  max: 100_000,
  windowSeconds: 60,
  leaseSeconds: 90,
} as const;

/**
 * Расписание отправок с учётом пределов Telegram: `reserve` отдаёт момент (мс), не раньше которого можно
 * отправить сообщение в чат, и сразу занимает его — одновременные отправители получают разные моменты.
 * `holdUntil` — Telegram попросил подождать (429): раньше этого момента не отправляется ничего.
 */
export interface OutboxPacer {
  reserve(chatId: number, now: number): number;
  holdUntil(at: number): void;
  /** До какого момента ждать по просьбе Telegram; 0 — не просил. */
  readonly heldUntil: number;
}

export function outboxPacer(o: { gapMs?: number; chatGapMs?: number } = {}): OutboxPacer {
  const gap = o.gapMs ?? OUTBOX_GAP_MS;
  const chatGap = o.chatGapMs ?? OUTBOX_CHAT_GAP_MS;
  let next = 0;
  let held = 0;
  const chats = new Map<number, number>();
  return {
    reserve(chatId, now) {
      const at = Math.max(now, next, held, chats.get(chatId) ?? 0);
      next = at + gap;
      chats.set(chatId, at + chatGap);
      return at;
    },
    holdUntil(at) {
      held = Math.max(held, at);
    },
    get heldUntil() {
      return held;
    },
  };
}

/** Ответ Telegram «слишком часто»: через сколько секунд можно снова. null — это не 429. */
export function outboxTooMany(res: {
  ok: boolean;
  errorCode?: number;
  retryAfterSeconds?: number;
}): number | null {
  if (res.ok || res.errorCode !== 429) return null;
  return res.retryAfterSeconds && res.retryAfterSeconds > 0
    ? Math.ceil(res.retryAfterSeconds)
    : OUTBOX_TOO_MANY_SECONDS;
}

/** Почему строку журнала нельзя повторить (прототип `tgNoRetry`); null — можно. */
export function outboxRetryRefusal(row: {
  status: OutboxStatus;
  kind: string;
}):
  | 'outbox_not_error'
  | 'outbox_code'
  | 'outbox_relink_code'
  | 'outbox_setup_link'
  | 'outbox_bot_cmd'
  | null {
  if (row.status !== 'error') return 'outbox_not_error';
  if (row.kind === 'code') return 'outbox_code';
  if (row.kind === 'relink_code') return 'outbox_relink_code';
  // Ссылка «Задать пароль» (доработки 14.11.2026, блок 1, пункт 3): новую отправляют из карточки
  // организации, прежняя при этом гаснет (docs/deviations.md п. Т-18).
  if (row.kind === 'setup_link') return 'outbox_setup_link';
  // Ответ на команду бота собран по правам и области сотрудника на момент запроса (задача Т5): позже
  // их могли снять, поэтому он не повторяется — человек запросит его снова (как `app.admin_telegram_retry`).
  if (row.kind === 'bot_cmd') return 'outbox_bot_cmd';
  // Новый вид кода без своего текста: всё равно не повторяется (как `app.admin_telegram_retry`).
  if ((CODE_KINDS as readonly string[]).includes(row.kind)) return 'outbox_code';
  return null;
}

/** Режим уведомлений владельца и главного бухгалтера (прототип `NMODES`), по умолчанию — «Все». */
export const NOTIFY_MODES = ['all', 'digest', 'manual'] as const;
export type NotifyMode = (typeof NOTIFY_MODES)[number];

/**
 * Переключатели (прототип `NKINDS`): «за N дней» и просрочки по отчётам других сотрудников, ручные
 * задачи, возврат своих отчётов на исправление (ключ `regtasks` прежний, решение заказчика 17.11.2026),
 * сводка за неделю. Сотрудник без режима видит только «Ручные задачи» и «Возврат моих отчётов на
 * исправление»: напоминания по своим отчётам у него не отключаются.
 */
export const NOTIFY_KINDS = ['before', 'over', 'tasks', 'regtasks', 'week', 'req'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

/**
 * Что база принимает в «отключённых» (`telegram_notify_settings_off_check`): все переключатели, и `req` —
 * «Ответы на мои запросы администратору» (доработки 28.11.2026: запросы, блок 5, пункт 5).
 */
export const NOTIFY_STORED_KINDS = NOTIFY_KINDS;

/** Переключатели сотрудника без режима (прототип: `boss || !['week','before','over'].includes(k)`). */
export const STAFF_NOTIFY_KINDS: readonly NotifyKind[] = ['tasks', 'regtasks', 'req'];

export interface NotifySettings {
  mode: NotifyMode;
  /** Отключённые переключатели. */
  off: readonly NotifyKind[];
}

export const DEFAULT_NOTIFY_SETTINGS: NotifySettings = { mode: 'all', off: [] };

/** Что входит в режим (прототип `on` в `notifyBox`). */
const MODE_KINDS: Readonly<Record<NotifyMode, readonly NotifyKind[]>> = {
  all: NOTIFY_KINDS,
  // «Ответы на мои запросы» режим не выключает (прототип v169 `on`: `k === 'req' || …`).
  digest: ['over', 'tasks', 'week', 'req'],
  manual: ['tasks', 'req'],
};

/**
 * Включено ли у получателя (прототип `on` в `notifyBox`): у владельца и главного бухгалтера — по режиму
 * и переключателям; у остальных — только переключатели «Ручные задачи» и `regtasks`, режим
 * не действует. Напоминания по своим отчётам, в день срока и о просрочке своих отчётов — всегда.
 */
export function notifyOn(settings: NotifySettings, boss: boolean, kind: NotifyKind): boolean {
  if (settings.off.includes(kind)) return false;
  if (!boss) return STAFF_NOTIFY_KINDS.includes(kind);
  return MODE_KINDS[settings.mode].includes(kind);
}

/**
 * Переключатель недоступен (прототип: «Отключённый переключатель — это то, что не входит в выбранный
 * режим»): у владельца и главного бухгалтера — то, что не входит в режим.
 */
export function notifyKindLocked(
  settings: NotifySettings,
  boss: boolean,
  kind: NotifyKind,
): boolean {
  return boss && !MODE_KINDS[settings.mode].includes(kind);
}

/** Какие переключатели видит сотрудник (прототип `NKINDS.filter`). */
export function notifyKindsFor(boss: boolean): readonly NotifyKind[] {
  return boss ? NOTIFY_KINDS : STAFF_NOTIFY_KINDS;
}

/** Смена режима сбрасывает переключатели (прототип: `n.mode = r.value; n.off = {}`). */
export function withNotifyMode(mode: NotifyMode): NotifySettings {
  return { mode, off: [] };
}

/** Переключатель включён или выключен: порядок — как в каталоге. */
export function withNotifyKind(
  settings: NotifySettings,
  kind: NotifyKind,
  on: boolean,
): NotifySettings {
  const off = new Set(settings.off);
  if (on) off.delete(kind);
  else off.add(kind);
  return { mode: settings.mode, off: NOTIFY_KINDS.filter((k) => off.has(k)) };
}
