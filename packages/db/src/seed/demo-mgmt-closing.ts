import type { Db } from '../client';
import type { DemoMgmtContext } from './demo-mgmt';

/**
 * Закрытие месяца в демо-организации (поток 3). Документ прототипа `mgmt.closed` (ноябрь 2026 закрыт) не
 * переносится: он запер бы отчёты, задачи и показатели ноября для всех, кто пробует демо, и для сквозных тестов
 * других модулей. Закрыть месяц предлагает сама вкладка. ОТКЛОНЕНИЕ: docs/deviations.md#У3-1.
 */
export async function seedDemoMgmtClosing(_db: Db, _file: unknown, _ctx: DemoMgmtContext) {}
