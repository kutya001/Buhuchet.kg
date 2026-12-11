import { googlePickerEnvIssues } from '@buhuchet/adapters/config';
import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { GdrivePicker } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { requirePermission } from '../../middleware/access';
import { error } from './files';

/**
 * «Прикрепить файл с Google Диска» (доработки 08.12.2026): ключи окна выбора Google для браузера.
 * Ключи открыты браузеру и ограничены адресами сайта в Google Cloud; секретов нет. Токен доступа к
 * Диску получает и держит браузер, на сервер он не приходит. Не задан хоть один — `picker: null`,
 * кнопки «С Google Диска» нет. Только с правом «Загружать файлы»: без него кнопка не нужна.
 */
export const gdrivePickerRoute = createRoute({
  method: 'get',
  path: '/files/gdrive',
  tags: ['files'],
  summary: 'Ключи окна выбора Google Диска (нет хоть одного — кнопки нет)',
  middleware: [requirePermission('filesUpload')] as const,
  responses: {
    200: {
      description: 'Ключи или null',
      content: { 'application/json': { schema: GdrivePicker } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Загружать файлы»', content: error },
  },
});

export function gdrivePickerHandler(deps: ApiDeps): RouteHandler<typeof gdrivePickerRoute, AppEnv> {
  // Ключи вписаны, а кнопки нет — один раз за жизнь процесса в журнал, какие не заданы или не того
  // вида (только имена, без значений): иначе на стенде не понять, почему кнопка не появилась.
  let logged = false;
  return (c) => {
    const {
      GOOGLE_PICKER_CLIENT_ID: clientId,
      GOOGLE_PICKER_API_KEY: apiKey,
      GOOGLE_PICKER_APP_ID: appId,
    } = deps.config;
    const picker = clientId && apiKey && appId ? { clientId, apiKey, appId } : null;
    if (!picker && !logged) {
      logged = true;
      const issues = googlePickerEnvIssues();
      const filled = issues.length < 3 || issues.some((i) => i.problem === 'format');
      if (issues.length > 0 && filled) {
        deps.logger.warn({ gdrive: issues }, 'gdrive keys not usable');
      }
    }
    c.header('Cache-Control', 'no-store');
    return c.json({ picker }, 200);
  };
}
