import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import {
  adminSiteSlugHandler,
  adminSiteSlugRoute,
  adminSiteWritesHandler,
  adminSiteWritesRoute,
  adminSiteComplaintHandler,
  adminSiteComplaintRoute,
  adminSiteOffHandler,
  adminSiteOffRoute,
  adminSitesHandler,
  adminSitesRoute,
  adminSiteTemplateHandler,
  adminSiteTemplateRoute,
} from './admin';
import {
  siteAppealAssignHandler,
  siteAppealAssignRoute,
  siteAppealCardHandler,
  siteAppealCloseHandler,
  siteAppealCloseRoute,
  siteAppealCountsHandler,
  siteAppealCountsRoute,
  siteAppealExportHandler,
  siteAppealExportRoute,
  siteAppealNoteHandler,
  siteAppealNoteRoute,
  siteAppealReopenHandler,
  siteAppealReopenRoute,
  siteAppealReplyHandler,
  siteAppealReplyRoute,
  siteAppealRoute,
  siteAppealsHandler,
  siteAppealsRoute,
  siteAppealTakeHandler,
  siteAppealTakeRoute,
  siteAppealValuesHandler,
  siteAppealValuesRoute,
} from './appeals';
import {
  siteDraftHandler,
  siteDraftRoute,
  siteHistoryHandler,
  siteHistoryRoute,
  siteOpenHandler,
  siteOpenRoute,
  sitePublishHandler,
  sitePublishRoute,
  siteReviewHandler,
  siteReviewRoute,
  siteSettingsHandler,
  siteSettingsRoute,
  siteStateHandler,
  siteStateRoute,
  siteUnlockHandler,
  siteUnlockRoute,
  siteVersionHandler,
  siteVersionRoute,
} from './editor';
import {
  siteCoverGetHandler,
  siteCoverGetRoute,
  sitePhotoDeleteHandler,
  sitePhotoDeleteRoute,
  sitePhotoGetHandler,
  sitePhotoGetRoute,
  sitePhotoUploadHandler,
  sitePhotoUploadRoute,
} from './photos';
import {
  siteAppealHandler,
  siteAppealRoute as siteAppealSendRoute,
  siteComplaintHandler,
  siteComplaintRoute,
  siteMapHandler,
  siteMapRoute,
  siteMovedHandler,
  siteMovedRoute,
  sitePageCoverHandler,
  sitePageCoverRoute,
  sitePageHandler,
  sitePageLogoHandler,
  sitePageLogoRoute,
  sitePagePhotoHandler,
  sitePagePhotoRoute,
  sitePageRoute,
  sitePageTeamHandler,
  sitePageTeamRoute,
  siteSeenHandler,
  siteSeenRoute,
} from './public';

export { SITE_PHOTO_UPLOAD_PATH } from './photos';

/**
 * Модуль «Сайт организации» (доработки 20.12.2026, сайт П1–П9): вкладка «Сайт» в «Моя организация»
 * (право `siteEdit` и функция `site`), сайт без входа по адресу www.buhuchet.kg/<адрес>, жалобы,
 * Админка → «Сайты организаций»; «Контрагенты» → «Обращения с сайта» (право `siteAppeals`).
 */
export function siteModule(deps: ApiDeps) {
  return (
    createModuleApp()
      .openapi(siteOpenRoute, siteOpenHandler(deps))
      .openapi(siteStateRoute, siteStateHandler(deps))
      .openapi(siteDraftRoute, siteDraftHandler(deps))
      .openapi(sitePublishRoute, sitePublishHandler(deps))
      .openapi(siteSettingsRoute, siteSettingsHandler(deps))
      .openapi(siteReviewRoute, siteReviewHandler(deps))
      .openapi(siteUnlockRoute, siteUnlockHandler(deps))
      .openapi(siteHistoryRoute, siteHistoryHandler(deps))
      .openapi(siteVersionRoute, siteVersionHandler(deps))
      .openapi(sitePhotoUploadRoute, sitePhotoUploadHandler(deps))
      .openapi(sitePhotoGetRoute, sitePhotoGetHandler(deps))
      .openapi(sitePhotoDeleteRoute, sitePhotoDeleteHandler(deps))
      .openapi(siteCoverGetRoute, siteCoverGetHandler(deps))
      .openapi(siteMapRoute, siteMapHandler(deps))
      .openapi(sitePageRoute, sitePageHandler(deps))
      .openapi(sitePagePhotoRoute, sitePagePhotoHandler(deps))
      .openapi(sitePageLogoRoute, sitePageLogoHandler(deps))
      .openapi(sitePageTeamRoute, sitePageTeamHandler(deps))
      .openapi(sitePageCoverRoute, sitePageCoverHandler(deps))
      .openapi(siteComplaintRoute, siteComplaintHandler(deps))
      .openapi(siteAppealSendRoute, siteAppealHandler(deps))
      .openapi(siteSeenRoute, siteSeenHandler(deps))
      .openapi(siteMovedRoute, siteMovedHandler(deps))
      .openapi(siteAppealsRoute, siteAppealsHandler(deps))
      // Раньше «/site-appeals/{id}»: иначе «values» и «counts» разбираются как номер обращения.
      .openapi(siteAppealValuesRoute, siteAppealValuesHandler(deps))
      .openapi(siteAppealExportRoute, siteAppealExportHandler(deps))
      .openapi(siteAppealCountsRoute, siteAppealCountsHandler(deps))
      .openapi(siteAppealRoute, siteAppealCardHandler(deps))
      .openapi(siteAppealTakeRoute, siteAppealTakeHandler(deps))
      .openapi(siteAppealAssignRoute, siteAppealAssignHandler(deps))
      .openapi(siteAppealCloseRoute, siteAppealCloseHandler(deps))
      .openapi(siteAppealReopenRoute, siteAppealReopenHandler(deps))
      .openapi(siteAppealNoteRoute, siteAppealNoteHandler(deps))
      .openapi(siteAppealReplyRoute, siteAppealReplyHandler(deps))
      .openapi(adminSitesRoute, adminSitesHandler(deps))
      .openapi(adminSiteOffRoute, adminSiteOffHandler(deps))
      .openapi(adminSiteWritesRoute, adminSiteWritesHandler(deps))
      .openapi(adminSiteSlugRoute, adminSiteSlugHandler(deps))
      .openapi(adminSiteComplaintRoute, adminSiteComplaintHandler(deps))
      .openapi(adminSiteTemplateRoute, adminSiteTemplateHandler(deps))
  );
}
