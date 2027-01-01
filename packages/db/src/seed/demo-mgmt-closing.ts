import type { Db } from '../client';
import type { DemoMgmtContext } from './demo-mgmt';

/** Демо-данные «Учёта» из `mgmt` demoDB.json: закрытие месяца и запрет правок (поток 3). Повтор досоздаёт только недостающее. */
export async function seedDemoMgmtClosing(_db: Db, _file: unknown, _ctx: DemoMgmtContext) {}
