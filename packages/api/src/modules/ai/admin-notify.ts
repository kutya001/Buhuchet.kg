import { adminAiConnectionsSince, messageTemplates, platformNotice, type Tx } from '@buhuchet/db';
import {
  BELL_KEEP_DAYS,
  fillTemplate,
  formatMomentRu,
  TELEGRAM_TEMPLATE_DEFAULTS,
} from '@buhuchet/domain';
import type { ApiDeps } from '../../deps';
import { putBell } from '../telegram/bell';

/*
 * «Подключён ИИ администратора» (доработки 25.12.2026, П12; прототип v221 `aiAdmTell`): всем администраторам
 * платформы в Telegram и колокольчик, чтобы чужое подключение заметили сразу. Сообщение уходит после обмена
 * кода — когда доступ выдан на самом деле, а не после кнопки «Разрешить».
 */

const textOf = (templates: Readonly<Record<string, string>>, name: string, at: Date) =>
  fillTemplate(templates.tgAiAdm ?? TELEGRAM_TEMPLATE_DEFAULTS.tgAiAdm, {
    ии: name,
    когда: formatMomentRu(at),
  });

export async function notifyAdminAi(
  deps: ApiDeps,
  conn: { connectionId: string; name: string },
): Promise<void> {
  if (!deps.telegram) return;
  const now = deps.clock.now();
  try {
    await platformNotice(deps.db, {
      kind: 'ai_admin',
      text: textOf(await messageTemplates(deps.db), conn.name, now),
      key: conn.connectionId,
      now,
    });
  } catch (err) {
    // Доступ уже выдан: без сообщения подключение всё равно видно в колокольчике и в модуле «ИИ».
    deps.logger.error({ err }, 'сообщение о подключении ИИ администратора не поставлено');
    await deps.errors?.capture(err, { method: 'AI', path: 'admin-notify', requestId: '' });
  }
}

/** Строки колокольчика Админки — при чтении, как заявки и чеки; повтор ничего не добавляет. */
export async function aiAdminBellSync(
  tx: Tx,
  templates: Readonly<Record<string, string>>,
  userId: string,
  now: Date,
): Promise<number> {
  const rows = await adminAiConnectionsSince(
    tx,
    new Date(now.getTime() - BELL_KEEP_DAYS * 86_400_000),
  );
  return putBell(
    tx,
    rows.map((r) => ({
      userId,
      kind: 'other' as const,
      event: 'ai_adm',
      target: { kind: 'ai_adm' as const, id: r.id },
      text: textOf(templates, r.name, r.createdAt),
      eventKey: `ai_adm:${r.id}`,
    })),
    now,
  );
}
