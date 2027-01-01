import { DM_COLUMN_TYPES, DM_MODULES, DM_PARAM_TYPES, PERMISSIONS } from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import {
  dmParamDefsOf,
  type DmTemplateColumn,
  type DmTemplateParam,
} from '../datamart/datamart-output';
import { dmTemplateSql, dmTemplates } from '../schema';
import { DM_MGMT_SQL, DM_MGMT_TEMPLATES } from './datamart-mgmt';
import { DM_BUILTIN_SQL } from './datamart-templates';
import type { SeedOptions, SeedReport } from './platform';

/*
 * Готовые шаблоны «Витрины данных» (доработки 20.11.2026: Витрина данных, блок 7; общий план 20.11,
 * этап 1, П11): «приходят с программой, как шаблоны сообщений; администратор может отключить любой и
 * сделать свой копированием». Название, описание, модуль, право, параметры и столбцы — из
 * `refDB.dmTemplates`, запрос — свой (`DM_BUILTIN_SQL`: прототип SQL не выполняет). Шаблон опубликован и
 * доступен всем организациям. `--update` (каждый выпуск) обновляет готовые шаблоны, кроме состояния и
 * доступа: их меняет администратор платформы; шаблон администратора с тем же кодом не трогается.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#К-26

/** Типы столбцов шаблона — из домена (`DM_COLUMN_TYPES`); здесь — для прежних вызовов. */
export { DM_COLUMN_TYPES };

const Param = z
  .object({
    k: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    label: z.string().min(1).max(100),
    type: z.enum(DM_PARAM_TYPES),
    req: z.boolean(),
    def: z.string().nullable(),
  })
  .strict();

const Column = z
  .object({
    k: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    label: z.string().min(1).max(100),
    type: z.enum(DM_COLUMN_TYPES),
    total: z.boolean(),
  })
  .strict();

/** Шаблон refDB.json; служебные поля прототипа (история, отметки проверки) не переносятся. */
const Template = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  desc: z.string(),
  kind: z.enum(['org', 'adm']),
  mod: z.enum(DM_MODULES).nullable(),
  perm: z.string().nullable(),
  params: z.array(Param),
  cols: z.array(Column).min(1),
  cpCol: z.string().nullable(),
  access: z.literal('all'),
  state: z.literal('Опубликован'),
  src: z.literal('system'),
});

// Параметр и столбец шаблона в базе и их перевод в вид `dmBind` — общие с «Выводом» (`../datamart-output`).
export { dmParamDefsOf, type DmTemplateColumn, type DmTemplateParam };

const PERMISSION_CODES = new Set<string>(PERMISSIONS.map(([id]) => id));

/**
 * Обязательное право готового шаблона поверх refDB.json. «Задачи» — модуль «Сотрудники» (право
 * «Просматривать сотрудников», области у группы нет): по прототипу (`perm: null`) сотрудник без «Видеть
 * задачи всех» видел бы через «Вывод» все задачи организации, а в модуле «Задачи» — только свои. Защита —
 * по более строгому: шаблон — только тем, кто видит вкладку «Все» модуля «Задачи».
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#К-27
export const DM_BUILTIN_PERMISSION: Readonly<Record<string, string>> = { tasks: 'tasksAll' };

/**
 * Готовые шаблоны только продукта — в refDB.json прототипа их нет; в той же форме, что записи refDB.json.
 * Появится шаблон с тем же кодом в refDB.json — берётся он.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#С-6
export const DM_PRODUCT_TEMPLATES: readonly z.input<typeof Template>[] = [
  {
    // Аудит 06.12.2026, Н-39: общий журнал платформы — кто и что менял в данных без организации
    // (справочники, словарь, подписки, администраторы, консоль Витрины, «План запроса»).
    id: 'product-platform-log',
    code: 'platform-log',
    name: 'Журнал платформы',
    desc: 'Кто и что менял в общих данных платформы за период: справочники, словарь, подписки, учётные записи администраторов, запросы консоли.',
    kind: 'adm',
    mod: null,
    perm: null,
    params: [
      { k: 'date_from', label: 'С даты', type: 'date', req: true, def: 'days_ago_30' },
      { k: 'date_to', label: 'По дату', type: 'date', req: true, def: 'today' },
    ],
    cols: [
      { k: 'at', label: 'Когда', type: 'datetime', total: false },
      { k: 'who', label: 'Кто', type: 'text', total: false },
      { k: 'entity', label: 'Что', type: 'text', total: false },
      { k: 'entity_id', label: 'Запись', type: 'text', total: false },
      { k: 'action', label: 'Действие', type: 'text', total: false },
      { k: 'fields', label: 'Поля', type: 'text', total: false },
      { k: 'reason', label: 'Пояснение', type: 'text', total: false },
    ],
    cpCol: null,
    access: 'all',
    state: 'Опубликован',
    src: 'system',
  },
  ...DM_MGMT_TEMPLATES,
];

/** Строка `dm_templates` и запрос готового шаблона из записи refDB.json. */
export function dmBuiltinRows(section: unknown) {
  const spec = z.array(Template).parse(section ?? []);
  const own = new Set(spec.map((t) => t.code));
  const list = [
    ...spec,
    ...z.array(Template).parse(DM_PRODUCT_TEMPLATES.filter((t) => !own.has(t.code))),
  ];
  const codes = new Set<string>();
  return list.map((t) => {
    if (codes.has(t.code)) throw new Error(`dmTemplates: код «${t.code}» дважды`);
    codes.add(t.code);
    const query = DM_BUILTIN_SQL[t.code] ?? DM_MGMT_SQL[t.code];
    if (!query) throw new Error(`dmTemplates: у готового шаблона «${t.code}» нет запроса продукта`);
    if ((t.kind === 'org') !== (t.mod !== null))
      throw new Error(`dmTemplates: «${t.code}» — модуль только у шаблона организаций`);
    if (t.perm !== null && !PERMISSION_CODES.has(t.perm))
      throw new Error(`dmTemplates: у «${t.code}» право «${t.perm}» не из каталога прав`);
    if (t.cpCol !== null && !t.cols.some((c) => c.k === t.cpCol && c.type === 'cp'))
      throw new Error(`dmTemplates: «${t.code}» — столбец «Контрагент» не из списка столбцов`);
    const params: DmTemplateParam[] = t.params.map((p) => ({
      code: p.k,
      name: p.label,
      type: p.type,
      required: p.req,
      default: p.def,
    }));
    const columns: DmTemplateColumn[] = t.cols.map((c) => ({
      code: c.k,
      name: c.label,
      type: c.type,
      total: c.total,
      contractor: c.k === t.cpCol,
    }));
    return {
      template: {
        code: t.code,
        name: t.name,
        description: t.desc,
        audience: t.kind === 'org' ? ('org' as const) : ('admin' as const),
        params,
        columns,
        module: t.mod,
        needPermission: DM_BUILTIN_PERMISSION[t.code] ?? t.perm,
        access: 'all' as const,
        state: 'published' as const,
        builtin: true,
      },
      query,
    };
  });
}

/** Готовые шаблоны и их запросы: недостающие, с `update` — и изменившиеся готовые. */
export async function seedDmTemplates(
  db: Db,
  section: unknown,
  options: SeedOptions,
): Promise<SeedReport> {
  const rows = dmBuiltinRows(section);
  if (!rows.length) return { inserted: 0, updated: 0, unchanged: 0 };
  const t = dmTemplates;
  const before = await db.$count(t, eq(t.builtin, true));
  const insert = db.insert(t).values(rows.map((r) => r.template));
  const touched = options.update
    ? await insert
        .onConflictDoUpdate({
          target: t.code,
          set: {
            name: sql`excluded.name`,
            description: sql`excluded.description`,
            audience: sql`excluded.audience`,
            params: sql`excluded.params`,
            columns: sql`excluded.columns`,
            module: sql`excluded.module`,
            needPermission: sql`excluded.need_permission`,
            updatedAt: sql`now()`,
            version: sql`${t.version} + 1`,
          },
          setWhere: sql`${t.builtin} and (${t.name}, ${t.description}, ${t.audience}, ${t.params}, ${t.columns}, ${t.module}, ${t.needPermission})
            is distinct from (excluded.name, excluded.description, excluded.audience, excluded.params, excluded.columns, excluded.module, excluded.need_permission)`,
        })
        .returning({ id: t.id })
    : await insert.onConflictDoNothing().returning({ id: t.id });
  const inserted = (await db.$count(t, eq(t.builtin, true))) - before;
  const ids = new Map(
    (await db.select({ id: t.id, code: t.code }).from(t).where(eq(t.builtin, true))).map((r) => [
      r.code,
      r.id,
    ]),
  );
  const s = dmTemplateSql;
  const sqlRows = rows.flatMap((r) => {
    const templateId = ids.get(r.template.code);
    return templateId ? [{ templateId, query: r.query }] : [];
  });
  const sqlInsert = db.insert(s).values(sqlRows);
  const queries = options.update
    ? await sqlInsert
        .onConflictDoUpdate({
          target: s.templateId,
          // Прежняя проверка была о прежнем запросе: её итог снимается до следующей проверки.
          set: {
            query: sql`excluded.query`,
            checkedAt: null,
            checkedOrgId: null,
            checkError: null,
            updatedAt: sql`now()`,
          },
          setWhere: sql`${s.query} <> excluded.query`,
        })
        .returning({ id: s.templateId })
    : await sqlInsert.onConflictDoNothing().returning({ id: s.templateId });
  const changed = new Set([...touched.map((r) => r.id), ...queries.map((r) => r.id)]);
  const updated = Math.max(0, changed.size - inserted);
  return { inserted, updated, unchanged: rows.length - inserted - updated };
}
