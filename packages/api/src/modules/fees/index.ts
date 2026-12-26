import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import {
  addTariffHandler,
  addTariffRoute,
  contractorFeesHandler,
  contractorFeesRoute,
  createFeePaymentHandler,
  createFeePaymentRoute,
  createFeeRefundHandler,
  createFeeRefundRoute,
  feeRefundFormHandler,
  feeRefundFormRoute,
  deleteTariffHandler,
  deleteTariffRoute,
  editTariffHandler,
  editTariffRoute,
  feeImpactHandler,
  feeImpactRoute,
  feeOffHandler,
  feeOffRoute,
  feeOwnHandler,
  feeOwnRoute,
  feePaymentFormHandler,
  feePaymentFormRoute,
  feeReminderHandler,
  feeReminderRoute,
  feeReminderSentHandler,
  feeReminderSentRoute,
} from './fees';

/**
 * Модуль «Плата за обслуживание» (поток В, задача 2.21): вкладка «Обслуживание» карточки контрагента,
 * журнал тарифов, «Принять оплату за обслуживание», напоминание о долге в WhatsApp. Долг и «Должники» в
 * списке контрагентов — модуль «Контрагенты», часть за обслуживание в поступлении — модуль «Деньги».
 */
export function feesModule(deps: ApiDeps) {
  return createModuleApp()
    .openapi(contractorFeesRoute, contractorFeesHandler(deps))
    .openapi(addTariffRoute, addTariffHandler(deps))
    .openapi(editTariffRoute, editTariffHandler(deps))
    .openapi(deleteTariffRoute, deleteTariffHandler(deps))
    .openapi(feeImpactRoute, feeImpactHandler(deps))
    .openapi(feeOffRoute, feeOffHandler(deps))
    .openapi(feeOwnRoute, feeOwnHandler(deps))
    .openapi(feePaymentFormRoute, feePaymentFormHandler(deps))
    .openapi(createFeePaymentRoute, createFeePaymentHandler(deps))
    .openapi(feeRefundFormRoute, feeRefundFormHandler(deps))
    .openapi(createFeeRefundRoute, createFeeRefundHandler(deps))
    .openapi(feeReminderRoute, feeReminderHandler(deps))
    .openapi(feeReminderSentRoute, feeReminderSentHandler(deps));
}
