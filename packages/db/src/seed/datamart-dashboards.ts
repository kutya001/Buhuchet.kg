import { dashProblem, dashSomToTyiyn, type Dash, type DashCol } from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { dmBuiltinRows } from './datamart';
import { DM_MGMT_DASHBOARDS } from './datamart-mgmt';
import type { SeedOptions, SeedReport } from './platform';

/*
 * Готовые дашборды «Витрины данных» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по
 * ссылке, блок 2, пункт 6; этап 0): у 12 готовых шаблонов организаций и 6 шаблонов администратора дашборд
 * по умолчанию есть сразу — из `refDB.dmTemplates[].dash` (прототип v207), опубликованной версией 1.
 * Пороги денег прототипа — в сомах, данные продукта — в тыйынах (`dashSomToTyiyn`). Дашборд проверяется по
 * столбцам шаблона (`dashProblem`): поле не из шаблона — ошибка наполнения. `--update` (каждый выпуск)
 * обновляет готовый дашборд, только пока его не публиковал администратор платформы (`published_by` пусто):
 * новая версия — номер +1, у сотрудника со своим представлением появится плашка «Администратор обновил
 * дашборд».
 */

const DashSpec = z.object({
  pages: z
    .array(
      z.object({
        id: z.string(),
        n: z.string(),
        items: z.array(z.record(z.string(), z.unknown())),
      }),
    )
    .min(1),
  flt: z.array(z.record(z.string(), z.unknown())).default([]),
});

const Entry = z.object({ code: z.string(), dash: DashSpec.optional() });

/** Дашборды готовых шаблонов по коду шаблона: проверены и в тыйынах. */
export function dmBuiltinDashboards(section: unknown): Map<string, Dash> {
  const columns = new Map(
    dmBuiltinRows(section).map((r) => [
      r.template.code,
      r.template.columns
        .filter((c) => !c.contractor && c.type !== 'cp')
        .map((c): DashCol => ({ code: c.code, name: c.name, type: c.type })),
    ]),
  );
  const out = new Map<string, Dash>();
  const spec = z.array(Entry).parse(section ?? []);
  const own = new Set(spec.map((e) => e.code));
  // Дашборды шаблонов продукта — как сами шаблоны: появится код в refDB.json — берётся он.
  for (const e of [...spec, ...DM_MGMT_DASHBOARDS.filter((d) => !own.has(d.code))]) {
    if (!e.dash) continue;
    const cols = columns.get(e.code);
    if (!cols) throw new Error(`dmTemplates: дашборд у «${e.code}» без готового шаблона`);
    const dash = dashSomToTyiyn(e.dash as unknown as Dash, cols);
    const problem = dashProblem(dash, cols, true);
    if (problem) throw new Error(`dmTemplates: дашборд «${e.code}» — ${problem}`);
    out.set(e.code, dash);
  }
  return out;
}

/** Дашборды готовых шаблонов: недостающие, с `update` — изменившиеся, пока их не публиковал администратор. */
export async function seedDmDashboards(
  db: Db,
  section: unknown,
  options: SeedOptions,
): Promise<SeedReport> {
  const dashes = dmBuiltinDashboards(section);
  if (!dashes.size) return { inserted: 0, updated: 0, unchanged: 0 };
  const rows = [...dashes].map(([code, body]) => ({ code, body: JSON.stringify(body) }));
  const list = sql.join(
    rows.map((r) => sql`(${r.code}, ${r.body}::jsonb)`),
    sql`, `,
  );
  const inserted = await db.execute<{ template_id: string }>(sql`
    insert into public.dm_dashboards (template_id, body)
    select t.id, v.body from (values ${list}) as v(code, body)
    join public.dm_templates t on t.code = v.code and t.builtin
    on conflict (template_id) do nothing
    returning template_id`);
  const updated = options.update
    ? await db.execute<{ template_id: string }>(sql`
        update public.dm_dashboards d
        set body = v.body, number = d.number + 1, published_at = now(), updated_at = now(),
          version = d.version + 1
        from (values ${list}) as v(code, body)
        join public.dm_templates t on t.code = v.code and t.builtin
        where d.template_id = t.id and d.published_by is null and d.body <> v.body
        returning d.template_id`)
    : [];
  return {
    inserted: inserted.length,
    updated: updated.length,
    unchanged: rows.length - inserted.length - updated.length,
  };
}
