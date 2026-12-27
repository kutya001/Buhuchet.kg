import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import { createEmployeeHandler, createEmployeeRoute } from './create';
import { displayNameHandler, displayNameRoute } from './display-name';
import {
  employeeValuesHandler,
  employeeValuesRoute,
  exportEmployeesHandler,
  exportEmployeesRoute,
  getEmployeeHandler,
  getEmployeeRoute,
  listEmployeesHandler,
  listEmployeesRoute,
  staffTabCountsHandler,
  staffTabCountsRoute,
} from './employees';
import { resetEmployeePasswordHandler, resetEmployeePasswordRoute } from './password-reset';
import {
  deleteEmployeePhotoHandler,
  deleteEmployeePhotoRoute,
  deleteOwnPhotoHandler,
  deleteOwnPhotoRoute,
  employeePhotoHandler,
  employeePhotoRoute,
  photoAskHandler,
  photoAskInfoHandler,
  photoAskInfoRoute,
  photoAskRoute,
  uploadOwnPhotoHandler,
  uploadOwnPhotoRoute,
} from './photo';
import {
  handoverHandler,
  handoverPreviewHandler,
  handoverPreviewRoute,
  handoverRoute,
} from './handover';
import {
  changeSubstitutionHandler,
  changeSubstitutionRoute,
  confirmSubstitutionHandler,
  confirmSubstitutionRoute,
  createSubstitutionHandler,
  createSubstitutionRoute,
  declineSubstitutionHandler,
  declineSubstitutionRoute,
  endSubstitutionHandler,
  endSubstitutionRoute,
  substitutionsHandler,
  substitutionsRoute,
} from './substitutions';
import {
  blockEmployeeHandler,
  blockEmployeeRoute,
  unblockEmployeeHandler,
  unblockEmployeeRoute,
  updateEmployeeHandler,
  updateEmployeeRoute,
} from './update';

/**
 * Модуль «Сотрудники»: список (значения для фильтра, выгрузка в Excel, счётчики вкладок), карточка, создание, правка и смена роли, блокировка, «Передать дела», заместитель на время отпуска, сброс пароля; своё отображаемое имя и фото в «Мой профиль»; «Попросить дополнить профиль».
 * Роли — модуль `roles`; счёт и уровень знаний — их модули.
 */
export function staffModule(deps: ApiDeps) {
  return (
    createModuleApp()
      .openapi(listEmployeesRoute, listEmployeesHandler(deps))
      // Раньше `/staff/{id}`: иначе «values», «export», «tab-counts» и «photo-ask» разбирались бы как номер сотрудника.
      .openapi(employeeValuesRoute, employeeValuesHandler(deps))
      .openapi(staffTabCountsRoute, staffTabCountsHandler(deps))
      .openapi(exportEmployeesRoute, exportEmployeesHandler(deps))
      .openapi(photoAskInfoRoute, photoAskInfoHandler(deps))
      .openapi(photoAskRoute, photoAskHandler(deps))
      .openapi(changeSubstitutionRoute, changeSubstitutionHandler(deps))
      .openapi(confirmSubstitutionRoute, confirmSubstitutionHandler(deps))
      .openapi(declineSubstitutionRoute, declineSubstitutionHandler(deps))
      .openapi(endSubstitutionRoute, endSubstitutionHandler(deps))
      .openapi(substitutionsRoute, substitutionsHandler(deps))
      .openapi(createSubstitutionRoute, createSubstitutionHandler(deps))
      .openapi(getEmployeeRoute, getEmployeeHandler(deps))
      .openapi(createEmployeeRoute, createEmployeeHandler(deps))
      .openapi(updateEmployeeRoute, updateEmployeeHandler(deps))
      .openapi(blockEmployeeRoute, blockEmployeeHandler(deps))
      .openapi(unblockEmployeeRoute, unblockEmployeeHandler(deps))
      .openapi(handoverPreviewRoute, handoverPreviewHandler(deps))
      .openapi(handoverRoute, handoverHandler(deps))
      .openapi(resetEmployeePasswordRoute, resetEmployeePasswordHandler(deps))
      .openapi(displayNameRoute, displayNameHandler(deps))
      .openapi(uploadOwnPhotoRoute, uploadOwnPhotoHandler(deps))
      .openapi(deleteOwnPhotoRoute, deleteOwnPhotoHandler(deps))
      .openapi(employeePhotoRoute, employeePhotoHandler(deps))
      .openapi(deleteEmployeePhotoRoute, deleteEmployeePhotoHandler(deps))
  );
}
