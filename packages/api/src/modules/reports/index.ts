import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import { proposalKindOf } from '../ai/proposal-kinds';
import {
  assignmentPeriodsHandler,
  assignmentPeriodsRoute,
  assignmentPreviewHandler,
  assignmentPreviewRoute,
  createAssignmentHandler,
  createAssignmentRoute,
  endAssignmentHandler,
  endAssignmentRoute,
  listAssignmentsHandler,
  listAssignmentsRoute,
  updateAssignmentHandler,
  updateAssignmentRoute,
} from './assignments';
import { reportCalendarHandler, reportCalendarRoute } from './calendar';
import { reportIpSelfHandler, reportIpSelfRoute } from './ip-self';
import {
  contractorMonthPayCopiedHandler,
  contractorMonthPayCopiedRoute,
  contractorMonthPaySendHandler,
  contractorMonthPaySendRoute,
  contractorMonthPayHandler,
  contractorMonthPayRoute,
} from './month-pay';
import {
  changeReportDueHandler,
  changeReportDueRoute,
  changeReportResponsibleHandler,
  changeReportResponsibleRoute,
  changeReportTermHandler,
  changeReportTermRoute,
  createManualReportHandler,
  createManualReportRoute,
  createRevisionHandler,
  createRevisionRoute,
  getReportHandler,
  getReportRoute,
} from './card';
import {
  exportReportsHandler,
  exportReportsRoute,
  listReportsHandler,
  listReportsRoute,
  reportMonthOverviewHandler,
  reportMonthOverviewRoute,
  reportMonthSummaryHandler,
  reportMonthSummaryRoute,
  reportTabCountsHandler,
  reportTabCountsRoute,
  reportValuesHandler,
  reportValuesRoute,
} from './list';
import {
  closePastReportsHandler,
  closePastReportsRoute,
  pastReportsHandler,
  pastReportsRoute,
  undoPastReportsHandler,
  undoPastReportsRoute,
} from './past';
import {
  confirmReportHandler,
  confirmReportRoute,
  confirmReportsHandler,
  confirmReportsRoute,
  fixReportHandler,
  fixReportRoute,
  notRequiredReportHandler,
  notRequiredReportRoute,
  notRequiredReportsHandler,
  notRequiredReportsRoute,
  rejectReportHandler,
  rejectReportRoute,
  reportAmountHandler,
  reportAmountRoute,
  responsibleReportsHandler,
  responsibleReportsRoute,
  rollbackReportHandler,
  rollbackReportRoute,
  startReportHandler,
  startReportRoute,
  submitReportHandler,
  submitReportRoute,
  submitReportsHandler,
  submitReportsRoute,
} from './status';
import {
  manualReportDueHandler,
  manualReportDueRoute,
  manualReportOptionsHandler,
  manualReportOptionsRoute,
  reportDueShiftHandler,
  reportDueShiftRoute,
} from './manual';
import {
  assignmentEndPreviewHandler,
  assignmentEndPreviewRoute,
  bulkAssignHandler,
  bulkAssignRoute,
  massAssignOptionsHandler,
  massAssignOptionsRoute,
  reportMatrixHandler,
  reportMatrixRoute,
  responsibleOptionsHandler,
  responsibleOptionsRoute,
} from './matrix';

/**
 * Модуль «Отчеты для сдачи» (задачи 2.06, 2.13): назначения контрагентам (список в карточке
 * контрагента, предпросмотр прошлых периодов, назначить, «Изменить», «Снять»), список отчётов (значения
 * для фильтра, выгрузка в Excel, счётчики вкладок и плашек), карточка, «Изменить срок», «Разовый отчёт»
 * (со списками окна и сроком по дате события), «Создать уточнённый»; сдача, подтверждение, «На
 * исправление», шаги без окна, откат и «Указать сумму» — по одному и массово (задача 2.14); сетка «Кто
 * что сдаёт», массовое назначение, «Снять назначение» с числом отчётов, «Календарь», «сменить»
 * ответственного и перенос срока «Разового отчёта» с нерабочего дня (задача 2.15). Экраны — задачи
 * 2.11, 2.13–2.15; деньги — 2.19.
 */
export function reportsModule(deps: ApiDeps) {
  return (
    createModuleApp()
      .openapi(listAssignmentsRoute, listAssignmentsHandler(deps))
      .openapi(assignmentPreviewRoute, assignmentPreviewHandler(deps))
      .openapi(assignmentPeriodsRoute, assignmentPeriodsHandler(deps))
      .openapi(createAssignmentRoute, createAssignmentHandler(deps))
      .openapi(updateAssignmentRoute, updateAssignmentHandler(deps))
      .openapi(endAssignmentRoute, endAssignmentHandler(deps))
      .openapi(massAssignOptionsRoute, massAssignOptionsHandler(deps))
      .openapi(bulkAssignRoute, bulkAssignHandler(deps))
      .openapi(responsibleOptionsRoute, responsibleOptionsHandler(deps))
      .openapi(assignmentEndPreviewRoute, assignmentEndPreviewHandler(deps))
      .openapi(contractorMonthPayRoute, contractorMonthPayHandler(deps))
      .openapi(contractorMonthPayCopiedRoute, contractorMonthPayCopiedHandler(deps))
      .openapi(contractorMonthPaySendRoute, contractorMonthPaySendHandler(deps))
      .openapi(listReportsRoute, listReportsHandler(deps))
      // Раньше `/reports/{id}`: иначе «values», «export», «tab-counts», «manual-options», «manual-due»,
      // «due-shift», «matrix», «calendar» и «past» разбирались бы как номер отчёта.
      .openapi(reportValuesRoute, reportValuesHandler(deps))
      .openapi(reportTabCountsRoute, reportTabCountsHandler(deps))
      .openapi(reportMonthSummaryRoute, reportMonthSummaryHandler(deps))
      .openapi(reportMonthOverviewRoute, reportMonthOverviewHandler(deps))
      .openapi(exportReportsRoute, exportReportsHandler(deps))
      .openapi(manualReportOptionsRoute, manualReportOptionsHandler(deps))
      .openapi(manualReportDueRoute, manualReportDueHandler(deps))
      .openapi(reportDueShiftRoute, reportDueShiftHandler(deps))
      .openapi(reportMatrixRoute, reportMatrixHandler(deps))
      .openapi(reportCalendarRoute, reportCalendarHandler(deps))
      .openapi(pastReportsRoute, pastReportsHandler(deps))
      .openapi(closePastReportsRoute, closePastReportsHandler(deps))
      .openapi(undoPastReportsRoute, undoPastReportsHandler(deps))
      .openapi(getReportRoute, getReportHandler(deps))
      .openapi(reportIpSelfRoute, reportIpSelfHandler(deps))
      .openapi(createManualReportRoute, createManualReportHandler(deps))
      .openapi(changeReportDueRoute, changeReportDueHandler(deps))
      .openapi(changeReportResponsibleRoute, changeReportResponsibleHandler(deps))
      .openapi(changeReportTermRoute, changeReportTermHandler(deps))
      .openapi(createRevisionRoute, createRevisionHandler(deps))
      .openapi(submitReportsRoute, submitReportsHandler(deps))
      .openapi(confirmReportsRoute, confirmReportsHandler(deps))
      .openapi(notRequiredReportsRoute, notRequiredReportsHandler(deps))
      .openapi(responsibleReportsRoute, responsibleReportsHandler(deps))
      .openapi(submitReportRoute, submitReportHandler(deps, proposalKindOf))
      .openapi(startReportRoute, startReportHandler(deps))
      .openapi(confirmReportRoute, confirmReportHandler(deps))
      .openapi(fixReportRoute, fixReportHandler(deps))
      .openapi(rejectReportRoute, rejectReportHandler(deps))
      .openapi(notRequiredReportRoute, notRequiredReportHandler(deps))
      .openapi(rollbackReportRoute, rollbackReportHandler(deps))
      .openapi(reportAmountRoute, reportAmountHandler(deps))
  );
}
