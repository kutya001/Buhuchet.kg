import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import {
  leadUploadReadHandler,
  leadUploadReadRoute,
  leadUploadStartHandler,
  leadUploadStartRoute,
} from './lead-uploads';
import {
  attachLeadDocsHandler,
  attachLeadDocsRoute,
  openLeadDocsHandler,
  openLeadDocsRoute,
  registerLeadHandler,
  registerLeadRoute,
  submitLeadHandler,
  submitLeadRoute,
} from './leads';

/**
 * Модуль «Заявки с лендинга»: открытые методы без входа — «Оставить заявку»,
 * «Зарегистрироваться», второй шаг с документами и загрузка файлов
 * формы (начать загрузку, прочитать). Вынесены из модуля «Админка», где все остальные методы — только
 * администратору платформы (аудит 06.12.2026, Н-41): открытый путь не теряется среди закрытых. Список
 * открытых путей — `PUBLIC_PATHS` (`middleware/session.ts`); работа с заявками в Админке — `admin/leads-admin.ts`
 * и `admin/lead-approve.ts`.
 */
export function leadsModule(deps: ApiDeps) {
  return createModuleApp()
    .openapi(submitLeadRoute, submitLeadHandler(deps))
    .openapi(registerLeadRoute, registerLeadHandler(deps))
    .openapi(openLeadDocsRoute, openLeadDocsHandler(deps))
    .openapi(attachLeadDocsRoute, attachLeadDocsHandler(deps))
    .openapi(leadUploadStartRoute, leadUploadStartHandler(deps))
    .openapi(leadUploadReadRoute, leadUploadReadHandler(deps));
}
