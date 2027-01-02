import type { EmployeeAccess, SessionRecord } from '@buhuchet/db';
// Тип переменной `requestId` (её ставит `requestId()` в app.ts) объявлен в этом модуле hono: подключаем
// объявление здесь, чтобы `c.get('requestId')` проверялся и там, где app.ts не участвует (исполнитель задач).
import type {} from 'hono/request-id';

/** Действующий сеанс запроса: запись из базы и хеш токена из cookie. */
export interface AuthSession extends SessionRecord {
  tokenHash: string;
  /** Запрос инструмента ИИ, а не экрана: записи получают пометку «через ИИ». */
  via?: 'ai';
}

/**
 * Переменные запроса, которые задаёт общий слой (`middleware/session.ts`): сеанс и права сотрудника.
 * На открытых путях (вход, «здоровье», расписание) оба — null. У администратора платформы access — null.
 */
export interface AppEnv {
  /**
   * Задаёт только код, вызывающий API в том же процессе (`handlePageRequest`), — из браузера его не
   * передать. `pageRender` — запрос сделан сервером сайта при показе страницы; `ai` — запрос инструмента ИИ
   * (`modules/ai/dispatch.ts`): кто спрашивает, уже проверено по токену, метод работает с теми же правами
   * сотрудника, что и экран, а записи получают пометку «через ИИ». `inner` — чтение счётчика
   * оболочки внутри `GET /api/reads`: сеанс и права этого же запроса уже проверил `sessionGuard`.
   */
  Bindings:
    | {
        pageRender?: boolean;
        inner?: { session: AuthSession; access: EmployeeAccess | null };
        ai?: { session: AuthSession; access: EmployeeAccess | null };
      }
    | undefined;
  Variables: {
    session: AuthSession | null;
    access: EmployeeAccess | null;
  };
}
