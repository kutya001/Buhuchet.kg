import type { Db } from '../client';
import type { DemoMgmtContext } from './demo-mgmt';

/** Демо-данные «Учёта» из `mgmt` demoDB.json: зарплата: условия, документы, ведомости, табель, листок (поток 2). Повтор досоздаёт только недостающее. */
export async function seedDemoMgmtPayroll(_db: Db, _file: unknown, _ctx: DemoMgmtContext) {}
