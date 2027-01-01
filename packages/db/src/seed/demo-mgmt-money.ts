import type { Db } from '../client';
import type { DemoMgmtContext } from './demo-mgmt';

/** Демо-данные «Учёта» из `mgmt` demoDB.json: деньги фирмы: операции, расходы, поставщики, настройка (поток 1). Повтор досоздаёт только недостающее. */
export async function seedDemoMgmtMoney(_db: Db, _file: unknown, _ctx: DemoMgmtContext) {}
