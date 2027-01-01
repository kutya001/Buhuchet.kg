import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';
import {
  opsHandler,
  opsRoute,
  opsValuesHandler,
  opsValuesRoute,
  opsExportHandler,
  opsExportRoute,
  suppliersHandler,
  suppliersRoute,
  supplierValuesHandler,
  supplierValuesRoute,
  supplierExportHandler,
  supplierExportRoute,
  categoriesHandler,
  categoriesRoute,
  categoryValuesHandler,
  categoryValuesRoute,
  categoryExportHandler,
  categoryExportRoute,
  accountsHandler,
  accountsRoute,
  accountValuesHandler,
  accountValuesRoute,
  accountExportHandler,
  accountExportRoute,
} from './lists';
import {
  mainHandler,
  mainRoute,
  accountHandler,
  accountRoute,
  reconcileInfoHandler,
  reconcileInfoRoute,
  reconcileHandler,
  reconcileRoute,
  formHandler,
  formRoute,
  expenseCreateHandler,
  expenseCreateRoute,
  expenseHandler,
  expenseRoute,
  expenseEditHandler,
  expenseEditRoute,
  expensePayHandler,
  expensePayRoute,
  expenseDeleteHandler,
  expenseDeleteRoute,
  moveCreateHandler,
  moveCreateRoute,
  moveHandler,
  moveRoute,
  moveDeleteHandler,
  moveDeleteRoute,
  noAccountHandler,
  noAccountRoute,
  assignHandler,
  assignRoute,
  supplierCreateHandler,
  supplierCreateRoute,
  supplierHandler,
  supplierRoute,
  supplierEditHandler,
  supplierEditRoute,
  supplierDeleteHandler,
  supplierDeleteRoute,
  categoryCreateHandler,
  categoryCreateRoute,
  categoryEditHandler,
  categoryEditRoute,
  categoryDeleteHandler,
  categoryDeleteRoute,
  settingsHandler,
  settingsRoute,
  settingsSaveHandler,
  settingsSaveRoute,
} from './records';
import { payAccountsHandler, payAccountsRoute, pickHandler, pickRoute } from './picks';

/** «Учёт»: деньги фирмы — операции, расходы и счета поставщиков, переводы, сверка, справочники, настройка. */
export function mgmtMoneyModule(deps: ApiDeps) {
  return createModuleApp()
    .openapi(opsRoute, opsHandler(deps))
    .openapi(opsValuesRoute, opsValuesHandler(deps))
    .openapi(opsExportRoute, opsExportHandler(deps))
    .openapi(suppliersRoute, suppliersHandler(deps))
    .openapi(supplierValuesRoute, supplierValuesHandler(deps))
    .openapi(supplierExportRoute, supplierExportHandler(deps))
    .openapi(categoriesRoute, categoriesHandler(deps))
    .openapi(categoryValuesRoute, categoryValuesHandler(deps))
    .openapi(categoryExportRoute, categoryExportHandler(deps))
    .openapi(accountsRoute, accountsHandler(deps))
    .openapi(accountValuesRoute, accountValuesHandler(deps))
    .openapi(accountExportRoute, accountExportHandler(deps))
    .openapi(mainRoute, mainHandler(deps))
    .openapi(accountRoute, accountHandler(deps))
    .openapi(reconcileInfoRoute, reconcileInfoHandler(deps))
    .openapi(reconcileRoute, reconcileHandler(deps))
    .openapi(formRoute, formHandler(deps))
    .openapi(expenseCreateRoute, expenseCreateHandler(deps))
    .openapi(expenseRoute, expenseHandler(deps))
    .openapi(expenseEditRoute, expenseEditHandler(deps))
    .openapi(expensePayRoute, expensePayHandler(deps))
    .openapi(expenseDeleteRoute, expenseDeleteHandler(deps))
    .openapi(moveCreateRoute, moveCreateHandler(deps))
    .openapi(moveRoute, moveHandler(deps))
    .openapi(moveDeleteRoute, moveDeleteHandler(deps))
    .openapi(noAccountRoute, noAccountHandler(deps))
    .openapi(assignRoute, assignHandler(deps))
    .openapi(supplierCreateRoute, supplierCreateHandler(deps))
    .openapi(supplierRoute, supplierHandler(deps))
    .openapi(supplierEditRoute, supplierEditHandler(deps))
    .openapi(supplierDeleteRoute, supplierDeleteHandler(deps))
    .openapi(categoryCreateRoute, categoryCreateHandler(deps))
    .openapi(categoryEditRoute, categoryEditHandler(deps))
    .openapi(categoryDeleteRoute, categoryDeleteHandler(deps))
    .openapi(pickRoute, pickHandler(deps))
    .openapi(payAccountsRoute, payAccountsHandler(deps))
    .openapi(settingsRoute, settingsHandler(deps))
    .openapi(settingsSaveRoute, settingsSaveHandler(deps));
}
