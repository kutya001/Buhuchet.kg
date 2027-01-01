import type { ApiDeps } from '../../../deps';
import { createModuleApp } from '../../../module';
import { exportMethods } from './exports';
import { gridMethods } from './grids';
import { readMethods } from './read';
import { slipMethods } from './slips';
import { soloMethods } from './solo';
import { writeMethods } from './write';

/** «Учёт», зарплата: условия, документы, ведомости, табель, листок (поток 2): адреса `/mgmt/pay/…`. */
export function mgmtPayrollModule(deps: ApiDeps) {
  const app = createModuleApp();
  for (const m of [
    ...gridMethods,
    ...readMethods,
    ...exportMethods,
    ...writeMethods,
    ...slipMethods,
    ...soloMethods,
  ])
    app.openapi(m.route, m.handler(deps) as never);
  return app;
}
