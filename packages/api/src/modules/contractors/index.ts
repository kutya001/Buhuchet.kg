import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import { newContractorLine } from '../ai/cps/form-line';
import { assignContractorsHandler, assignContractorsRoute } from './assign';
import {
  bulkFillCurrentHandler,
  bulkFillCurrentRoute,
  bulkFillHandler,
  bulkFillRoute,
} from './bulk-fill';
import { bulkParamsHandler, bulkParamsRoute } from './bulk-params';
import {
  getContractorHandler,
  getContractorRoute,
  gkedCheckHandler,
  gkedCheckRoute,
  formOptionsHandler,
  formOptionsRoute,
  gkedSearchHandler,
  gkedSearchRoute,
} from './card';
import { contractorHistoryHandler, contractorHistoryRoute } from './history';
import { contractorSeatsHandler, contractorSeatsRoute } from './seats';
import {
  addPlaceHandler,
  addPlaceRoute,
  placePastHandler,
  placePastRoute,
  savePlaceHandler,
  savePlaceRoute,
} from './places';
import {
  importApplyHandler,
  importApplyRoute,
  importCheckHandler,
  importCheckRoute,
  importTemplateHandler,
  importTemplatePreviewHandler,
  importTemplatePreviewRoute,
  importTemplateRoute,
} from './import';
import {
  contractorSummaryHandler,
  contractorSummaryRoute,
  contractorTabCountsHandler,
  contractorTabCountsRoute,
  contractorValuesHandler,
  contractorValuesRoute,
  exportContractorsHandler,
  exportContractorsRoute,
  listContractorsHandler,
  listContractorsRoute,
} from './list';
import { reregKeepHandler, reregKeepRoute, reregPreviewHandler, reregPreviewRoute } from './rereg';
import {
  cancelPlannedHandler,
  cancelPlannedRoute,
  contractorInfoHandler,
  contractorInfoRoute,
  keepReportsHandler,
  keepReportsRoute,
  plannedReportsHandler,
  plannedReportsRoute,
  sincePreviewHandler,
  sincePreviewRoute,
} from './info-changes';
import {
  addContactHandler,
  addContactRoute,
  addContractHandler,
  addContractRoute,
  contractorListsHandler,
  contractorListsRoute,
  deleteContactHandler,
  deleteContactRoute,
  deleteContractHandler,
  deleteContractRoute,
  saveContactHandler,
  saveContactRoute,
  saveContractHandler,
  saveContractRoute,
} from './lists';
import {
  regdocsRecognizeHandler,
  regdocsRecognizeRoute,
  regdocsUploadHandler,
  regdocsUploadRoute,
} from './regdocs';
import {
  applyReportPickHandler,
  applyReportPickRoute,
  reportPickContextHandler,
  reportPickContextRoute,
  reportPickPreviewHandler,
  reportPickPreviewRoute,
} from './report-pick';
import {
  createContractorHandler,
  createContractorRoute,
  deleteContractorHandler,
  deleteContractorRoute,
  updateContractorHandler,
  updateContractorRoute,
} from './save';
import {
  saveSocfundHandler,
  saveSocfundRoute,
  socfundCheckHandler,
  socfundCheckRoute,
} from './socfund';
import {
  archiveContractorsHandler,
  archiveContractorsRoute,
  serviceImpactHandler,
  serviceImpactRoute,
  cancelPauseHandler,
  cancelPauseRoute,
  getServiceHandler,
  getServiceRoute,
  pauseServiceHandler,
  pauseServiceRoute,
  resumeServiceHandler,
  resumeServiceRoute,
  rollbackPauseHandler,
  rollbackPauseRoute,
  toOneoffHandler,
  toOneoffImpactHandler,
  toOneoffImpactRoute,
  toOneoffRoute,
  toRegularHandler,
  toRegularRoute,
  unarchiveContractorHandler,
  unarchiveContractorRoute,
} from './service';

/**
 * Модуль «Контрагенты»: список (значения для фильтра, выгрузка в Excel, счётчики вкладок, итоги плашек),
 * карточка и её «История», значения формы, поиск и сверка с ГКЭД и тариф Соцфонда для формы, создание
 * одним целым вместе с отчётами, «Изменить», удаление, назначение ответственного, передача дел, окно «Тариф Соцфонда»,
 * «Подбор отчётов», обслуживание (приостановка, возобновление, архив, перевод разового в постоянное —
 * задача 2.12), загрузка из Excel (задача 2.16), создание «Из свидетельства и выписки» (задача 2.17) и
 * «Изменить параметры» у выбранных (доработки 03.12.2026, часть Б, П2).
 * Экраны — задачи 2.09–2.11, 2.16 и 2.17.
 */
export function contractorsModule(deps: ApiDeps) {
  return (
    createModuleApp()
      .openapi(listContractorsRoute, listContractorsHandler(deps))
      // Раньше `/contractors/{id}`: иначе «values», «export», «tab-counts», «summary», «transfer»,
      // «gked-check», «gked-search», «form-options», «socfund-check» и «report-pick» разбирались бы как
      // номер контрагента; «regdocs» — тоже.
      .openapi(contractorValuesRoute, contractorValuesHandler(deps))
      .openapi(contractorTabCountsRoute, contractorTabCountsHandler(deps))
      .openapi(contractorSummaryRoute, contractorSummaryHandler(deps))
      .openapi(contractorSeatsRoute, contractorSeatsHandler(deps))
      .openapi(exportContractorsRoute, exportContractorsHandler(deps))
      .openapi(assignContractorsRoute, assignContractorsHandler(deps))
      .openapi(bulkParamsRoute, bulkParamsHandler(deps))
      .openapi(bulkFillCurrentRoute, bulkFillCurrentHandler(deps))
      .openapi(bulkFillRoute, bulkFillHandler(deps))
      .openapi(gkedCheckRoute, gkedCheckHandler(deps))
      .openapi(gkedSearchRoute, gkedSearchHandler(deps))
      .openapi(formOptionsRoute, formOptionsHandler(deps))
      .openapi(socfundCheckRoute, socfundCheckHandler(deps))
      .openapi(reportPickContextRoute, reportPickContextHandler(deps))
      .openapi(importTemplatePreviewRoute, importTemplatePreviewHandler(deps))
      .openapi(importTemplateRoute, importTemplateHandler(deps))
      .openapi(importCheckRoute, importCheckHandler(deps))
      .openapi(importApplyRoute, importApplyHandler(deps))
      .openapi(regdocsUploadRoute, regdocsUploadHandler(deps))
      .openapi(regdocsRecognizeRoute, regdocsRecognizeHandler(deps))
      .openapi(getContractorRoute, getContractorHandler(deps))
      .openapi(contractorHistoryRoute, contractorHistoryHandler(deps))
      .openapi(createContractorRoute, createContractorHandler(deps, newContractorLine(deps)))
      .openapi(updateContractorRoute, updateContractorHandler(deps))
      .openapi(deleteContractorRoute, deleteContractorHandler(deps))
      .openapi(saveSocfundRoute, saveSocfundHandler(deps))
      // Места учёта (доработки 11.12.2026, места учёта, П1).
      .openapi(placePastRoute, placePastHandler(deps))
      .openapi(addPlaceRoute, addPlaceHandler(deps))
      .openapi(savePlaceRoute, savePlaceHandler(deps))
      // Контакты и договоры списком (доработки 26.12.2026, П10).
      .openapi(contractorListsRoute, contractorListsHandler(deps))
      .openapi(contractorInfoRoute, contractorInfoHandler(deps))
      .openapi(sincePreviewRoute, sincePreviewHandler(deps))
      .openapi(plannedReportsRoute, plannedReportsHandler(deps))
      .openapi(cancelPlannedRoute, cancelPlannedHandler(deps))
      .openapi(keepReportsRoute, keepReportsHandler(deps))
      // Перерегистрация (доработки 26.12.2026, П6).
      .openapi(reregPreviewRoute, reregPreviewHandler(deps))
      .openapi(reregKeepRoute, reregKeepHandler(deps))
      .openapi(addContactRoute, addContactHandler(deps))
      .openapi(saveContactRoute, saveContactHandler(deps))
      .openapi(deleteContactRoute, deleteContactHandler(deps))
      .openapi(addContractRoute, addContractHandler(deps))
      .openapi(saveContractRoute, saveContractHandler(deps))
      .openapi(deleteContractRoute, deleteContractHandler(deps))
      .openapi(reportPickPreviewRoute, reportPickPreviewHandler(deps))
      .openapi(applyReportPickRoute, applyReportPickHandler(deps))
      // Обслуживание: приостановка, возобновление, архив, разовые (задача 2.12).
      .openapi(archiveContractorsRoute, archiveContractorsHandler(deps))
      .openapi(serviceImpactRoute, serviceImpactHandler(deps))
      .openapi(getServiceRoute, getServiceHandler(deps))
      .openapi(pauseServiceRoute, pauseServiceHandler(deps))
      .openapi(resumeServiceRoute, resumeServiceHandler(deps))
      .openapi(cancelPauseRoute, cancelPauseHandler(deps))
      .openapi(rollbackPauseRoute, rollbackPauseHandler(deps))
      .openapi(unarchiveContractorRoute, unarchiveContractorHandler(deps))
      .openapi(toRegularRoute, toRegularHandler(deps))
      .openapi(toOneoffImpactRoute, toOneoffImpactHandler(deps))
      .openapi(toOneoffRoute, toOneoffHandler(deps))
  );
}
