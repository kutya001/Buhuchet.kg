import { hashSessionToken } from '@buhuchet/adapters/tokens';
import { endSession, sessionAccessByToken } from '@buhuchet/db';
import { loginDenial } from '@buhuchet/domain';
import { createMiddleware } from 'hono/factory';
import { denialError, subClosedError, subClosedOwnerError } from '../auth-errors';
import type { ApiDeps } from '../deps';
import type { AppEnv } from '../env';
import { apiError } from '../errors';
import { ownerOpenWhenClosed, subscriptionToday } from '../subscription-access';
import { clearSessionCookie, readSessionToken, writeSessionCookie } from './cookie';

/** Открытые методы: без входа. Все остальные пути API требуют действующий сеанс. */
const PUBLIC_PATHS = new Set([
  '/api/health',
  '/api/cron/tick',
  // Словарь текстов нужен уже на странице входа.
  '/api/l10n',
  '/api/auth/login',
  // Код из Telegram при входе администратора платформы: сеанса ещё нет (docs/deviations.md п. О-13).
  '/api/auth/login/code',
  '/api/auth/logout',
  '/api/auth/password-reset',
  '/api/auth/password-reset/confirm',
  // «Оставить заявку» с лендинга: без входа, предел по адресу (задача #165).
  '/api/leads',
  // «Зарегистрироваться» и второй шаг заявки (доработки 23.12.2026, П1): тот же предел по адресу, у второго
  // шага — ключ заявки в теле запроса.
  '/api/leads/register',
  '/api/leads/docs',
  '/api/leads/docs/open',
  // Документ формы заявки: начать загрузку (доработки 14.11.2026, блок 1; пределы по адресу и общий).
  '/api/leads/uploads',
  // Вебхук бота проверяет свой секрет (X-Telegram-Bot-Api-Secret-Token).
  '/api/telegram/webhook',
  // Отчёт браузера о нарушении CSP страниц (аудит 06.12, Н-56): ничего не меняет, пишет только журнал.
  '/api/csp-report',
  // Карта сайта для поисковиков: адреса опубликованных сайтов организаций с «Показывать в поиске».
  '/api/site-map',
  // Подключение ИИ (доработки 25.12.2026, П4): описание входа, регистрация приложения и обмен кода на токены
  // — их зовёт сервер Claude без cookie; `/api/mcp` проверяет токен сам; `authorize` только ведёт на окно
  // «Разрешить Claude доступ?», которое открывается после входа.
  '/api/mcp',
  '/api/oauth/resource',
  '/api/oauth/server',
  '/api/oauth/register',
  '/api/oauth/authorize',
  '/api/oauth/token',
]);

/**
 * Открытые методы с параметрами в пути: страница контрагента по ссылке — что показать
 * (`/api/page/<адрес организации>/<ИНН>`), ввод кода (`…/code`, задача 2.42) и файл отчёта с неё
 * (`…/files/<номер>`, задача 2.43), без входа, только чтение одного контрагента после кода доступа;
 * ссылка «Подключить Telegram» (`…/telegram`, задача К3) — только браузеру с запомненным кодом;
 * конец обзора страницы (`…/tour`, доработки 15.11.2026) — тоже;
 * видео для контрагентов из «Помощи» (`…/videos/<код>/cover|play|seen`, решение 24.12.2026) — только
 * браузеру с запомненным кодом. Новый метод под `/api/page/` без сеанса не откроется: путь нужно
 * добавить сюда. Видео лендинга
 * (прототип v79): обложка, чем играть, запуск и «досмотрел» — только видео с отметкой «На лендинге».
 * «Прочитать» документ формы заявки (доработки 14.11.2026, блок 1) — только с номером черновика,
 * который знает браузер заявителя.
 */
const PUBLIC_PATTERNS: readonly RegExp[] = [
  /^\/api\/page\/[^/]+\/[^/]+(?:\/code|\/telegram|\/files\/[^/]+|\/sent|\/sent\/complete|\/message|\/paid|\/paid\/complete|\/forgot|\/tour|\/dash\/[^/]+\/data|\/videos\/[^/]+\/(?:cover|play|seen))?$/,
  // «Задать пароль» по ссылке из Telegram (доработки 14.11.2026, блок 1): ключ ссылки — в пути.
  /^\/api\/auth\/setup\/[A-Za-z0-9_-]{43}$/,
  /^\/api\/landing\/videos\/[a-z0-9][a-z0-9_-]{0,63}\/(?:cover|play|start|watched)$/,
  /^\/api\/leads\/uploads\/[0-9a-f-]{36}\/read$/,
  // Внешний адрес «Витрины данных» (доработки 20.11.2026: Витрина данных, блок 6): кто просит — API-токен
  // в заголовке, его проверяет сам метод; cookie не читаются.
  /^\/api\/ext\/v1\/[a-z0-9][a-z0-9-]{1,59}$/,
  // Дашборд по ссылке с кодом (доработки 11.12.2026, блоки 5 и 8): кто смотрит — cookie своей ссылки,
  // её проверяет база (`app.dm_link_state`); неизвестный адрес — как неизвестная ссылка.
  /^\/api\/d\/[^/]{1,64}(?:\/code|\/data|\/leave)?$/,
  // Сайт организации без входа (доработки 20.12.2026, сайт П1, П2, П6–П8): опубликованная копия, её картинки,
  // «Пожаловаться», «Написать нам», счётчик просмотров и прежний адрес; что видно — решает база (`app.site_public`), неизвестный адрес — «Страница не найдена».
  /^\/api\/site\/[^/]{1,64}(?:\/complaint|\/appeal|\/seen|\/moved|\/logo|\/photo\/[0-9a-f-]{36}|\/team\/[A-Za-z0-9_-]{1,40}\/\d{1,2}|\/yt\/[A-Za-z0-9_-]{11})?$/,
];

const isPublicPath = (path: string) =>
  PUBLIC_PATHS.has(path) || PUBLIC_PATTERNS.some((pattern) => pattern.test(path));

/** Что доступно, пока пользователь не сменил временный пароль. */
const BEFORE_PASSWORD_CHANGE = new Set(['/api/auth/me', '/api/auth/password']);

/**
 * Общий слой для всех методов API (ТЗ «Проверка входа, организации и прав — общим промежуточным
 * слоем»): cookie → сеанс → организация. Без сеанса — 401; заблокированный пользователь или
 * организация — 403, сеанс закрывается; с временным паролем — только «кто я» и смена пароля. Для
 * сотрудника права и области загружаются вместе с сеансом одним вызовом базы (`sessionAccessByToken`,
 * только организация сеанса; аудит 06.12.2026, Н-61) и лежат в `access`;
 * право конкретного метода проверяет `requirePermission`. Доступ организации закрыт по подписке
 * (доработки 20.11.2026, блок 4, пункты 4–5) — сеанс сотрудника закрывается (403 `sub_closed`), а
 * владельцу открыта только «Подписка» (`ownerOpenWhenClosed`, иначе 403 `sub_closed_owner`).
 */
export function sessionGuard(deps: ApiDeps) {
  return createMiddleware<AppEnv>(async (c, next) => {
    c.set('session', null);
    c.set('access', null);
    if (isPublicPath(c.req.path)) return next();
    // Инструмент ИИ в этом же процессе: токен, права, подписку и выключатели проверил `modules/ai/run-tool.ts`.
    // Методы экрана он только читает: записывает человек кнопкой «Принять» или предложение в режиме «Делать
    // сразу» — своим кодом, а не чужим методом (docs/decisions.md п. О-110).
    const ai = c.env?.ai;
    if (ai) {
      if (c.req.method !== 'GET') return c.json(apiError('ai_read_only', 'ИИ только читает'), 403);
      c.set('session', ai.session);
      c.set('access', ai.access);
      return next();
    }
    // Счётчик внутри `GET /api/reads`: сеанс, временный пароль и подписку только что проверил внешний запрос.
    const inner = c.env?.inner;
    if (inner) {
      if (c.req.method !== 'GET') return c.json(apiError('forbidden', 'Только чтение'), 403);
      c.set('session', inner.session);
      c.set('access', inner.access);
      return next();
    }

    const token = readSessionToken(c, deps);
    const tokenHash = token ? hashSessionToken(token) : null;
    // При показе страницы сервером сеанс не продлевается: новая cookie из такого ответа до браузера не
    // дойдёт, а продление забрало бы часовой слот у запросов самой страницы — тогда срок в базе
    // сдвигался бы, а cookie в браузере нет.
    const touch = c.env?.pageRender !== true;
    // Сеанс, права и подписка — одним обращением к базе (аудит 06.12.2026, Н-61; app.request_access).
    const loaded = tokenHash
      ? await sessionAccessByToken(deps.db, tokenHash, { touch, today: subscriptionToday(deps) })
      : null;
    const session = loaded?.session ?? null;
    if (!token || !tokenHash || !session) {
      // Мусор вместо токена стирается; cookie правильного вида без сеанса — нет: смена пароля меняет
      // токен этого окна, и ответ на запрос, ушедший со старой cookie (опрос привязки Telegram), пришёл
      // бы позже ответа смены пароля и стёр новую cookie (docs/typical-mistakes.md № 140). Токен без
      // сеанса ничего не открывает, новый вход cookie перезаписывает.
      if (!token) clearSessionCookie(c, deps);
      return c.json(apiError('unauthorized', 'Войдите в систему'), 401);
    }
    const denial = loginDenial(session);
    if (denial) {
      await endSession(deps.db, tokenHash, 'blocked');
      clearSessionCookie(c, deps);
      return c.json(denialError(denial, session), 403);
    }
    if (session.touched) writeSessionCookie(c, deps, token);
    c.set('session', { ...session, tokenHash });

    if (session.mustChangePassword && !BEFORE_PASSWORD_CHANGE.has(c.req.path)) {
      return c.json(
        apiError('password_change_required', 'Смените временный пароль, чтобы продолжить'),
        403,
      );
    }
    if (loaded && session.orgId && session.employeeId) {
      const { access, closed } = loaded;
      // ОТКЛОНЕНИЕ: docs/deviations.md#О-89
      if (closed && !access?.subject.isOwner) {
        await endSession(deps.db, tokenHash, 'blocked');
        clearSessionCookie(c, deps);
        return c.json(subClosedError(), 403);
      }
      c.set('access', access);
      if (closed && !ownerOpenWhenClosed(c.req.path)) return c.json(subClosedOwnerError(), 403);
    }
    return next();
  });
}
