import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';
import {
  acceptClosingHandler,
  acceptClosingRoute,
  closeClosingHandler,
  closeClosingRoute,
  closingAccessHandler,
  closingAccessRoute,
  closingMoveFormHandler,
  closingMoveFormRoute,
  closingMoveHandler,
  closingMoveRoute,
  createClosingHandler,
  createClosingRoute,
  deleteClosingHandler,
  deleteClosingRoute,
  reopenClosingHandler,
  reopenClosingRoute,
} from './actions';
import {
  closingCardHandler,
  closingCardRoute,
  closingFileHandler,
  closingFileRoute,
  closingHistoryHandler,
  closingHistoryRoute,
  closingTabHandler,
  closingTabRoute,
} from './document';
import {
  closedMonthsHandler,
  closedMonthsRoute,
  closingSummaryHandler,
  closingSummaryRoute,
  closingValuesHandler,
  closingValuesRoute,
  exportClosingsHandler,
  exportClosingsRoute,
  listClosingsHandler,
  listClosingsRoute,
} from './list';

/** «Учёт», закрытие месяца и запрет правок (поток 3): адреса `/mgmt/closings…`. */
export function mgmtClosingModule(deps: ApiDeps) {
  return (
    createModuleApp()
      .openapi(listClosingsRoute, listClosingsHandler(deps))
      // Раньше `/{id}`: иначе «summary», «values» и «export» разбирались бы как номер.
      .openapi(closedMonthsRoute, closedMonthsHandler(deps))
      .openapi(closingSummaryRoute, closingSummaryHandler(deps))
      .openapi(closingValuesRoute, closingValuesHandler(deps))
      .openapi(exportClosingsRoute, exportClosingsHandler(deps))
      .openapi(createClosingRoute, createClosingHandler(deps))
      .openapi(closingCardRoute, closingCardHandler(deps))
      .openapi(closingTabRoute, closingTabHandler(deps))
      .openapi(closingHistoryRoute, closingHistoryHandler(deps))
      .openapi(closingFileRoute, closingFileHandler(deps))
      .openapi(closingMoveFormRoute, closingMoveFormHandler(deps))
      .openapi(closingMoveRoute, closingMoveHandler(deps))
      .openapi(closeClosingRoute, closeClosingHandler(deps))
      .openapi(reopenClosingRoute, reopenClosingHandler(deps))
      .openapi(closingAccessRoute, closingAccessHandler(deps))
      .openapi(acceptClosingRoute, acceptClosingHandler(deps))
      .openapi(deleteClosingRoute, deleteClosingHandler(deps))
  );
}
