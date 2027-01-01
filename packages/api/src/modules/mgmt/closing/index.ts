import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';

/** «Учёт», закрытие месяца и запрет правок (поток 3): адреса `/mgmt/…`. */
export function mgmtClosingModule(_deps: ApiDeps) {
  return createModuleApp();
}
