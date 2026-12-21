import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import {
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
  siteComplaintHandler,
  siteComplaintRoute,
  siteMapHandler,
  siteMapRoute,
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
} from './public';

export { SITE_PHOTO_UPLOAD_PATH } from './photos';

/**
 * Модуль «Сайт организации» (доработки 20.12.2026, сайт П1–П7): вкладка «Сайт» в «Моя организация»
 * (право `siteEdit` и функция `site`), сайт без входа по адресу www.buhuchet.kg/<адрес>, жалобы,
 * Админка → «Сайты организаций». Обращения с сайта и «Кабинет клиента» — этап 2.
 */
export function siteModule(deps: ApiDeps) {
  return createModuleApp()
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
    .openapi(adminSitesRoute, adminSitesHandler(deps))
    .openapi(adminSiteOffRoute, adminSiteOffHandler(deps))
    .openapi(adminSiteComplaintRoute, adminSiteComplaintHandler(deps))
    .openapi(adminSiteTemplateRoute, adminSiteTemplateHandler(deps));
}
