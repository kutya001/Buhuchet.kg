import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';

/** «Учёт», зарплата: условия, документы, ведомости, табель, листок (поток 2): адреса `/mgmt/…`. */
export function mgmtPayrollModule(_deps: ApiDeps) {
  return createModuleApp();
}
