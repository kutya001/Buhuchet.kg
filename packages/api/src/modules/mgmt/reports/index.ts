import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';
import * as cal from './calendar';
import * as debt from './debts';
import * as rep from './reports';

/** «Учёт», платёжный календарь, долги, отчёты (поток 4): адреса `/mgmt/…`. */
export function mgmtReportsModule(deps: ApiDeps) {
  return createModuleApp()
    .openapi(cal.calendarRoute, cal.calendarHandler(deps))
    .openapi(cal.lateCountRoute, cal.lateCountHandler(deps))
    .openapi(cal.planFactRoute, cal.planFactHandler(deps))
    .openapi(cal.planRowsRoute, cal.planRowsHandler(deps))
    .openapi(cal.planValuesRoute, cal.planValuesHandler(deps))
    .openapi(cal.planExportRoute, cal.planExportHandler(deps))
    .openapi(cal.mainPlanRoute, cal.mainPlanHandler(deps))
    .openapi(cal.recurringListRoute, cal.recurringListHandler(deps))
    .openapi(cal.recurringFormRoute, cal.recurringFormHandler(deps))
    .openapi(cal.recurringCreateRoute, cal.recurringCreateHandler(deps))
    .openapi(cal.recurringEditRoute, cal.recurringEditHandler(deps))
    .openapi(cal.recurringSkipRoute, cal.recurringSkipHandler(deps))
    .openapi(cal.recurringDeleteRoute, cal.recurringDeleteHandler(deps))
    .openapi(debt.debtSummaryRoute, debt.debtSummaryHandler(deps))
    .openapi(debt.debtLoansRoute, debt.debtLoansHandler(deps))
    .openapi(debt.debtListRoute, debt.debtListHandler(deps))
    .openapi(debt.debtValuesRoute, debt.debtValuesHandler(deps))
    .openapi(debt.debtExportRoute, debt.debtExportHandler(deps))
    .openapi(rep.reportInfoRoute, rep.reportInfoHandler(deps))
    .openapi(rep.profitRoute, rep.profitHandler(deps))
    .openapi(rep.cashRoute, rep.cashHandler(deps))
    .openapi(rep.cashDaysRoute, rep.cashDaysHandler(deps))
    .openapi(rep.balanceRoute, rep.balanceHandler(deps))
    .openapi(rep.balanceRecordsRoute, rep.balanceRecordsHandler(deps))
    .openapi(rep.stateRoute, rep.stateHandler(deps))
    .openapi(rep.stateListRoute, rep.stateListHandler(deps))
    .openapi(rep.stateValuesRoute, rep.stateValuesHandler(deps))
    .openapi(rep.stateExportRoute, rep.stateExportHandler(deps))
    .openapi(rep.entriesRoute, rep.entriesHandler(deps))
    .openapi(rep.contractorSummaryRoute, rep.contractorSummaryHandler(deps))
    .openapi(rep.contractorListRoute, rep.contractorListHandler(deps))
    .openapi(rep.contractorValuesRoute, rep.contractorValuesHandler(deps))
    .openapi(rep.contractorExportRoute, rep.contractorExportHandler(deps))
    .openapi(rep.planReportRoute, rep.planReportHandler(deps))
    .openapi(rep.planSaveRoute, rep.planSaveHandler(deps))
    .openapi(rep.reportExportRoute, rep.reportExportHandler(deps));
}
