import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';

/** «Учёт», деньги фирмы: операции, расходы, поставщики, настройка (поток 1): адреса `/mgmt/…`. */
export function mgmtMoneyModule(_deps: ApiDeps) {
  return createModuleApp();
}
