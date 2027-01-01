import type { Db } from '../client';
import type { DemoIdOf } from './demo';
import { seedDemoMgmtClosing } from './demo-mgmt-closing';
import { seedDemoMgmtMoney } from './demo-mgmt-money';
import { seedDemoMgmtPayroll } from './demo-mgmt-payroll';
import { seedDemoMgmtReports } from './demo-mgmt-reports';

/** Что передаётся наполнителям «Учёта» — как у остальных модулей демо-организации. */
export interface DemoMgmtContext {
  orgId: string;
  demoId: DemoIdOf;
  /** Коды сотрудников demoDB.json. */
  employees: readonly string[];
  update?: boolean;
}

/** «Управленческий учёт» демо-организации (доработки 01.01.2027): раздел `mgmt` demoDB.json. */
export async function seedDemoMgmt(db: Db, file: unknown, ctx: DemoMgmtContext) {
  await seedDemoMgmtMoney(db, file, ctx);
  await seedDemoMgmtPayroll(db, file, ctx);
  // Закрытие — последним из записей: закрытый месяц правок не принимает.
  await seedDemoMgmtReports(db, file, ctx);
  await seedDemoMgmtClosing(db, file, ctx);
}
