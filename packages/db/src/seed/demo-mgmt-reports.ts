import type { Db } from '../client';
import type { DemoMgmtContext } from './demo-mgmt';

/** Демо-данные «Учёта» из `mgmt` demoDB.json: платёжный календарь, долги, отчёты (поток 4). Повтор досоздаёт только недостающее. */
export async function seedDemoMgmtReports(_db: Db, _file: unknown, _ctx: DemoMgmtContext) {}
