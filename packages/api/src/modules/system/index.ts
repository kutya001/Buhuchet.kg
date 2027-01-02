import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import { cronTickGetRoute, cronTickHandler, cronTickPostRoute } from './cron';
import { cspReportHandler, cspReportRoute } from './csp-report';
import type { AppFetch } from '../ai/dispatch';
import { adminHealthHandler, adminHealthRoute, healthHandler, healthRoute } from './health';
import { readsHandler, readsRoute } from './reads';

/**
 * Модуль «Система»: проверка «здоровья» (подробно — администратору платформы), запуск задач по расписанию
 * отчёты браузера о нарушениях CSP страниц и чтения оболочки одним запросом.
 */
export function systemModule(deps: ApiDeps, fetchApp: AppFetch) {
  return createModuleApp()
    .openapi(healthRoute, healthHandler(deps))
    .openapi(adminHealthRoute, adminHealthHandler(deps))
    .openapi(cronTickGetRoute, cronTickHandler(deps))
    .openapi(cronTickPostRoute, cronTickHandler(deps))
    .openapi(cspReportRoute, cspReportHandler(deps))
    .openapi(readsRoute, readsHandler(deps, fetchApp));
}
