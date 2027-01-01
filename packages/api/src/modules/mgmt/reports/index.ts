import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';

/** «Учёт», платёжный календарь, долги, отчёты (поток 4): адреса `/mgmt/…`. */
export function mgmtReportsModule(_deps: ApiDeps) {
  return createModuleApp();
}
