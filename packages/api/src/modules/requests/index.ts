import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import {
  adminCloseRequestHandler,
  adminCloseRequestRoute,
  adminGetRequestHandler,
  adminGetRequestRoute,
  adminNoteRequestHandler,
  adminNoteRequestRoute,
  adminRequestCountsHandler,
  adminRequestCountsRoute,
  adminRequestValuesHandler,
  adminRequestValuesRoute,
  adminSayRequestHandler,
  adminSayRequestRoute,
  adminTakeRequestHandler,
  adminTakeRequestRoute,
  exportAdminRequestsHandler,
  exportAdminRequestsRoute,
  listAdminRequestsHandler,
  listAdminRequestsRoute,
} from './admin';
import {
  createRequestHandler,
  createRequestRoute,
  exportMyRequestsHandler,
  exportMyRequestsRoute,
  getRequestHandler,
  getRequestRoute,
  listMyRequestsHandler,
  listMyRequestsRoute,
  myRequestCountsHandler,
  myRequestCountsRoute,
  myRequestValuesHandler,
  myRequestValuesRoute,
  postRequestMessageHandler,
  postRequestMessageRoute,
  readRequestHandler,
  readRequestRoute,
  requestSimilarHandler,
  requestSimilarRoute,
  withdrawRequestHandler,
  withdrawRequestRoute,
} from './org';

/**
 * Модуль «Запросы администратору» (доработки 28.11.2026, этап 2): запросы организации — отправить, «Мои
 * запросы», карточка и переписка; Админка → «Запросы» — список всех организаций, карточка и действия.
 * Пути `values`, `export`, `counts`, `similar` — раньше `{id}`, иначе они разбирались бы как номер.
 */
export function requestsModule(deps: ApiDeps) {
  return createModuleApp()
    .openapi(createRequestRoute, createRequestHandler(deps))
    .openapi(listMyRequestsRoute, listMyRequestsHandler(deps))
    .openapi(myRequestValuesRoute, myRequestValuesHandler(deps))
    .openapi(exportMyRequestsRoute, exportMyRequestsHandler(deps))
    .openapi(myRequestCountsRoute, myRequestCountsHandler(deps))
    .openapi(requestSimilarRoute, requestSimilarHandler(deps))
    .openapi(getRequestRoute, getRequestHandler(deps))
    .openapi(postRequestMessageRoute, postRequestMessageHandler(deps))
    .openapi(withdrawRequestRoute, withdrawRequestHandler(deps))
    .openapi(readRequestRoute, readRequestHandler(deps))
    .openapi(listAdminRequestsRoute, listAdminRequestsHandler(deps))
    .openapi(adminRequestValuesRoute, adminRequestValuesHandler(deps))
    .openapi(exportAdminRequestsRoute, exportAdminRequestsHandler(deps))
    .openapi(adminRequestCountsRoute, adminRequestCountsHandler(deps))
    .openapi(adminGetRequestRoute, adminGetRequestHandler(deps))
    .openapi(adminTakeRequestRoute, adminTakeRequestHandler(deps))
    .openapi(adminSayRequestRoute, adminSayRequestHandler(deps))
    .openapi(adminNoteRequestRoute, adminNoteRequestHandler(deps))
    .openapi(adminCloseRequestRoute, adminCloseRequestHandler(deps));
}
