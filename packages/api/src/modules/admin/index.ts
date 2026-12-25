import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import {
  blockOrganizationRoute,
  createOrganizationHandler,
  createOrganizationRoute,
  exportOrganizationsHandler,
  exportOrganizationsRoute,
  listOrganizationsHandler,
  listOrganizationsRoute,
  organizationStatusHandler,
  organizationSummaryHandler,
  organizationSummaryRoute,
  organizationValuesHandler,
  organizationValuesRoute,
  unblockOrganizationRoute,
} from './organizations';
import {
  orgActivityExportHandler,
  orgActivityExportRoute,
  orgActivityListHandler,
  orgActivityListRoute,
  orgActivityOverviewHandler,
  orgActivityOverviewRoute,
  orgActivityValuesHandler,
  orgActivityValuesRoute,
} from './org-activity';
import {
  approveLeadHandler,
  approveLeadRoute,
  leadDocLinkHandler,
  leadDocLinkRoute,
  orgInnFormHandler,
  orgInnFormRoute,
} from './lead-approve';
import {
  deleteLeadHandler,
  deleteLeadRoute,
  exportLeadsHandler,
  exportLeadsRoute,
  leadCardHandler,
  leadCardRoute,
  leadDocsAskHandler,
  leadDocsAskRoute,
  leadDocsLinkHandler,
  leadDocsLinkRoute,
  leadNoteHandler,
  leadNoteRoute,
  leadStatusHandler,
  leadStatusRoute,
  leadSummaryHandler,
  leadSummaryRoute,
  leadValuesHandler,
  leadValuesRoute,
  listLeadsHandler,
  listLeadsRoute,
} from './leads-admin';
import { adminResetPasswordHandler, adminResetPasswordRoute } from './password-reset';
import {
  jobExportHandler,
  jobExportRoute,
  jobListHandler,
  jobListRoute,
  jobSummaryHandler,
  jobSummaryRoute,
  jobValuesHandler,
  jobValuesRoute,
  runCardHandler,
  runCardRoute,
  runExportHandler,
  runExportRoute,
  runListHandler,
  runListRoute,
  runValuesHandler,
  runValuesRoute,
} from './runs';
import {
  subscriptionCardHandler,
  subscriptionCardRoute,
  subscriptionConfirmHandler,
  subscriptionConfirmRoute,
  subscriptionEditHandler,
  subscriptionEditRoute,
  subscriptionPlanCreateHandler,
  subscriptionPlanCreateRoute,
  subscriptionPlanDeleteHandler,
  subscriptionPlanDeleteRoute,
  subscriptionPlansHandler,
  subscriptionPlansRoute,
  subscriptionPlanUpdateHandler,
  subscriptionPlanUpdateRoute,
  subscriptionRejectHandler,
  subscriptionRejectRoute,
  subscriptionSettingsHandler,
  subscriptionSettingsRoute,
  subscriptionSettingsUpdateHandler,
  subscriptionSettingsUpdateRoute,
  subscriptionsExportHandler,
  subscriptionsExportRoute,
  subscriptionsListHandler,
  subscriptionsListRoute,
  subscriptionsSummaryHandler,
  subscriptionsSummaryRoute,
  subscriptionsValuesHandler,
  subscriptionsValuesRoute,
} from './subscriptions-tab';
import {
  telegramBotHandler,
  telegramBotRoute,
  telegramBotViewHandler,
  telegramBotViewRoute,
  telegramBroadcastHandler,
  telegramBroadcastRoute,
  telegramOrgsHandler,
  telegramOrgsRoute,
  telegramRetryHandler,
  telegramRetryRoute,
} from './telegram';
import {
  telegramLogExportHandler,
  telegramLogExportRoute,
  telegramLogHandler,
  telegramLogRoute,
  telegramLogValuesHandler,
  telegramLogValuesRoute,
  telegramMessageHandler,
  telegramMessageRoute,
  telegramSummaryHandler,
  telegramSummaryRoute,
} from './telegram-journal';
import {
  telegramCastCountHandler,
  telegramCastCountRoute,
  telegramCastImageHandler,
  telegramCastImageRoute,
  telegramCastOptionsHandler,
  telegramCastOptionsRoute,
} from './telegram-cast';
import {
  blockUserRoute,
  exportUsersHandler,
  exportUsersRoute,
  listUsersHandler,
  listUsersRoute,
  unblockUserRoute,
  userBlockHandler,
  userValuesHandler,
  userValuesRoute,
} from './users';
import {
  orgCardHandler,
  orgCardRoute,
  orgLogoHandler,
  orgLogoRoute,
  orgLookupHandler,
  orgLookupRoute,
} from './org-card';
import {
  extraDeleteHandler,
  extraDeleteRoute,
  orgFilesHandler,
  orgFilesRoute,
  storageCheckHandler,
  storageCheckRoute,
  storageFileExportHandler,
  storageFileExportRoute,
  storageFileDownloadHandler,
  storageFileDownloadRoute,
  storageFileLinkHandler,
  storageFileLinkRoute,
  storageFilesHandler,
  storageFilesRoute,
  storageFileValuesHandler,
  storageFileValuesRoute,
  storageSummaryHandler,
  storageSummaryRoute,
  trashListHandler,
  trashListRoute,
  trashRestoreHandler,
  trashRestoreRoute,
} from './files';
import {
  orgContractorExportHandler,
  orgContractorExportRoute,
  orgContractorsHandler,
  orgContractorsRoute,
  orgContractorValuesHandler,
  orgContractorValuesRoute,
  orgRepMonthExportHandler,
  orgRepMonthExportRoute,
  orgRepMonthsHandler,
  orgRepMonthsRoute,
  orgRepMonthValuesHandler,
  orgRepMonthValuesRoute,
  orgReportExportHandler,
  orgReportExportRoute,
  orgReportHandler,
  orgReportRoute,
  orgReportsHandler,
  orgReportsRoute,
  orgReportValuesHandler,
  orgReportValuesRoute,
  orgStaffExportHandler,
  orgStaffExportRoute,
  orgStaffHandler,
  orgStaffRoute,
  orgStaffValuesHandler,
  orgStaffValuesRoute,
} from './org-lists';
import {
  changeOwnerHandler,
  changeOwnerRoute,
  ownerChangeInfoHandler,
  ownerChangeInfoRoute,
} from './owner-change';
import { ownerSetupHandler, ownerSetupRoute } from './owner-setup';
import {
  apiMethodCardHandler,
  apiMethodCardRoute,
  apiMethodValuesHandler,
  apiMethodValuesRoute,
  apiSchemaFieldsHandler,
  apiSchemaFieldsRoute,
  exportApiMethodsHandler,
  exportApiMethodsRoute,
  listApiMethodsHandler,
  listApiMethodsRoute,
  schemaPageHandler,
  schemaPageRoute,
  techDocsMetaHandler,
  techDocsMetaRoute,
  techDocsOpenApiHandler,
  techDocsOpenApiRoute,
} from './techdocs';
import {
  exportTdocHandler,
  exportTdocRoute,
  listTdocHandler,
  listTdocRoute,
  tdocAboutHandler,
  tdocAboutRoute,
  tdocModuleHandler,
  tdocModuleRoute,
  tdocValuesHandler,
  tdocValuesRoute,
  techDbHandler,
  techDbRoute,
} from './techdocs-docs';
import {
  endUserSessionsHandler,
  endUserSessionsRoute,
  userCardHandler,
  userCardRoute,
  userLookupHandler,
  userLookupRoute,
} from './user-card';

/**
 * Модуль «Админка»: «Учётные записи» — список всех пользователей платформы, сброс пароля (#6),
 * блокировка; «Организации» — список, создание вместе с владельцем, блокировка; «Телеграм» — журнал
 * отправок с повтором, вебхук бота платформы, рассылка (задача 2.41); «Оставить заявку» с лендинга —
 * единственный метод без входа на нём, и вкладка «Заявки» в «Организациях» (задача #165).
 */
export function adminModule(deps: ApiDeps) {
  return (
    createModuleApp()
      .openapi(listUsersRoute, listUsersHandler(deps))
      .openapi(userValuesRoute, userValuesHandler(deps))
      .openapi(exportUsersRoute, exportUsersHandler(deps))
      .openapi(userLookupRoute, userLookupHandler(deps))
      .openapi(userCardRoute, userCardHandler(deps))
      .openapi(endUserSessionsRoute, endUserSessionsHandler(deps))
      .openapi(blockUserRoute, userBlockHandler(deps, 'block'))
      .openapi(unblockUserRoute, userBlockHandler(deps, 'unblock'))
      .openapi(adminResetPasswordRoute, adminResetPasswordHandler(deps))
      .openapi(listOrganizationsRoute, listOrganizationsHandler(deps))
      .openapi(organizationValuesRoute, organizationValuesHandler(deps))
      .openapi(exportOrganizationsRoute, exportOrganizationsHandler(deps))
      .openapi(organizationSummaryRoute, organizationSummaryHandler(deps))
      .openapi(orgActivityOverviewRoute, orgActivityOverviewHandler(deps))
      .openapi(orgActivityListRoute, orgActivityListHandler(deps))
      .openapi(orgActivityValuesRoute, orgActivityValuesHandler(deps))
      .openapi(orgActivityExportRoute, orgActivityExportHandler(deps))
      .openapi(orgLookupRoute, orgLookupHandler(deps))
      .openapi(orgCardRoute, orgCardHandler(deps))
      .openapi(orgLogoRoute, orgLogoHandler(deps))
      // Списки карточки организации: адреса «values» и «export» — раньше окна отчёта `reports/{reportId}`.
      .openapi(orgStaffRoute, orgStaffHandler(deps))
      .openapi(orgStaffValuesRoute, orgStaffValuesHandler(deps))
      .openapi(orgStaffExportRoute, orgStaffExportHandler(deps))
      .openapi(orgContractorsRoute, orgContractorsHandler(deps))
      .openapi(orgContractorValuesRoute, orgContractorValuesHandler(deps))
      .openapi(orgContractorExportRoute, orgContractorExportHandler(deps))
      .openapi(orgReportsRoute, orgReportsHandler(deps))
      .openapi(orgReportValuesRoute, orgReportValuesHandler(deps))
      .openapi(orgReportExportRoute, orgReportExportHandler(deps))
      .openapi(orgRepMonthsRoute, orgRepMonthsHandler(deps))
      .openapi(orgRepMonthValuesRoute, orgRepMonthValuesHandler(deps))
      .openapi(orgRepMonthExportRoute, orgRepMonthExportHandler(deps))
      .openapi(orgReportRoute, orgReportHandler(deps))
      .openapi(orgFilesRoute, orgFilesHandler(deps))
      // «Файлы» (доработки 20.11.2026, пакет 2, блоки 3–5): адреса без номера — раньше ссылки на файл.
      .openapi(storageSummaryRoute, storageSummaryHandler(deps))
      .openapi(storageFilesRoute, storageFilesHandler(deps))
      .openapi(storageFileValuesRoute, storageFileValuesHandler(deps))
      .openapi(storageFileExportRoute, storageFileExportHandler(deps))
      .openapi(trashListRoute, trashListHandler(deps))
      .openapi(trashRestoreRoute, trashRestoreHandler(deps))
      .openapi(storageCheckRoute, storageCheckHandler(deps))
      .openapi(extraDeleteRoute, extraDeleteHandler(deps))
      .openapi(storageFileLinkRoute, storageFileLinkHandler(deps))
      .openapi(storageFileDownloadRoute, storageFileDownloadHandler(deps))
      .openapi(ownerSetupRoute, ownerSetupHandler(deps))
      .openapi(ownerChangeInfoRoute, ownerChangeInfoHandler(deps))
      .openapi(changeOwnerRoute, changeOwnerHandler(deps))
      .openapi(techDocsMetaRoute, techDocsMetaHandler(deps))
      .openapi(apiMethodValuesRoute, apiMethodValuesHandler(deps))
      .openapi(exportApiMethodsRoute, exportApiMethodsHandler(deps))
      .openapi(listApiMethodsRoute, listApiMethodsHandler(deps))
      .openapi(apiMethodCardRoute, apiMethodCardHandler(deps))
      .openapi(apiSchemaFieldsRoute, apiSchemaFieldsHandler(deps))
      .openapi(schemaPageRoute, schemaPageHandler(deps))
      .openapi(techDocsOpenApiRoute, techDocsOpenApiHandler(deps))
      .openapi(tdocValuesRoute, tdocValuesHandler(deps))
      .openapi(exportTdocRoute, exportTdocHandler(deps))
      .openapi(listTdocRoute, listTdocHandler(deps))
      .openapi(techDbRoute, techDbHandler(deps))
      .openapi(tdocAboutRoute, tdocAboutHandler(deps))
      .openapi(tdocModuleRoute, tdocModuleHandler(deps))
      .openapi(createOrganizationRoute, createOrganizationHandler(deps))
      .openapi(blockOrganizationRoute, organizationStatusHandler(deps, 'block'))
      .openapi(unblockOrganizationRoute, organizationStatusHandler(deps, 'unblock'))
      .openapi(orgInnFormRoute, orgInnFormHandler(deps))
      // Вкладка «Заявки»: адреса без номера — раньше окна заявки `/admin/leads/{id}`.
      .openapi(listLeadsRoute, listLeadsHandler(deps))
      .openapi(leadValuesRoute, leadValuesHandler(deps))
      .openapi(exportLeadsRoute, exportLeadsHandler(deps))
      .openapi(leadSummaryRoute, leadSummaryHandler(deps))
      .openapi(leadCardRoute, leadCardHandler(deps))
      .openapi(leadStatusRoute, leadStatusHandler(deps))
      .openapi(leadNoteRoute, leadNoteHandler(deps))
      .openapi(leadDocsLinkRoute, leadDocsLinkHandler(deps))
      .openapi(leadDocsAskRoute, leadDocsAskHandler(deps))
      .openapi(deleteLeadRoute, deleteLeadHandler(deps))
      .openapi(approveLeadRoute, approveLeadHandler(deps))
      .openapi(leadDocLinkRoute, leadDocLinkHandler(deps))
      // «Подписки»: адреса без номера организации — раньше окна `/admin/subscriptions/{orgId}`.
      .openapi(subscriptionsListRoute, subscriptionsListHandler(deps))
      .openapi(subscriptionsValuesRoute, subscriptionsValuesHandler(deps))
      .openapi(subscriptionsExportRoute, subscriptionsExportHandler(deps))
      .openapi(subscriptionsSummaryRoute, subscriptionsSummaryHandler(deps))
      .openapi(subscriptionConfirmRoute, subscriptionConfirmHandler(deps))
      .openapi(subscriptionRejectRoute, subscriptionRejectHandler(deps))
      .openapi(subscriptionCardRoute, subscriptionCardHandler(deps))
      .openapi(subscriptionEditRoute, subscriptionEditHandler(deps))
      .openapi(subscriptionPlansRoute, subscriptionPlansHandler(deps))
      .openapi(subscriptionPlanCreateRoute, subscriptionPlanCreateHandler(deps))
      .openapi(subscriptionPlanUpdateRoute, subscriptionPlanUpdateHandler(deps))
      .openapi(subscriptionPlanDeleteRoute, subscriptionPlanDeleteHandler(deps))
      .openapi(subscriptionSettingsRoute, subscriptionSettingsHandler(deps))
      .openapi(subscriptionSettingsUpdateRoute, subscriptionSettingsUpdateHandler(deps))
      // «Запуски»: задачи по расписанию и журнал их запусков (только чтение).
      .openapi(jobListRoute, jobListHandler(deps))
      .openapi(jobValuesRoute, jobValuesHandler(deps))
      .openapi(jobExportRoute, jobExportHandler(deps))
      .openapi(jobSummaryRoute, jobSummaryHandler(deps))
      .openapi(runListRoute, runListHandler(deps))
      .openapi(runValuesRoute, runValuesHandler(deps))
      .openapi(runExportRoute, runExportHandler(deps))
      .openapi(runCardRoute, runCardHandler(deps))
      .openapi(telegramLogRoute, telegramLogHandler(deps))
      .openapi(telegramLogValuesRoute, telegramLogValuesHandler(deps))
      .openapi(telegramLogExportRoute, telegramLogExportHandler(deps))
      .openapi(telegramSummaryRoute, telegramSummaryHandler(deps))
      .openapi(telegramRetryRoute, telegramRetryHandler(deps))
      .openapi(telegramMessageRoute, telegramMessageHandler(deps))
      .openapi(telegramBotRoute, telegramBotHandler(deps))
      .openapi(telegramBotViewRoute, telegramBotViewHandler(deps))
      .openapi(telegramOrgsRoute, telegramOrgsHandler(deps))
      .openapi(telegramBroadcastRoute, telegramBroadcastHandler(deps))
      .openapi(telegramCastCountRoute, telegramCastCountHandler(deps))
      .openapi(telegramCastOptionsRoute, telegramCastOptionsHandler(deps))
      .openapi(telegramCastImageRoute, telegramCastImageHandler(deps))
  );
}
