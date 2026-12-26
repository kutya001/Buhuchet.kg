import { OP_REASON_MAX, SUBSTITUTION_NOTE_MAX, SUBSTITUTION_STATUSES } from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { recordVersion, timestamps } from './columns';
import { organizations } from './organizations';
import { appRole, currentOrgId, orgIsolation } from './rls';
import { roles } from './roles';
import { users } from './users';

/**
 * Сотрудники организации: членство пользователя с ФИО, телефоном и ролью. Владелец тоже сотрудник —
 * с ролью владельца. Ссылки на пары (user_id, org_id) и (role_id, org_id) не дают связать сотрудника
 * с учётной записью или ролью другой организации.
 */
export const employees = pgTable(
  'employees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /** Учётная запись для входа; один пользователь — одна организация. */
    userId: uuid('user_id').notNull().unique(),
    fullName: text('full_name').notNull(),
    /** Как показывать в списках: «Алишер Т.». */
    shortName: text('short_name').notNull(),
    /** В формате +996…; пусто — не указан. */
    phone: text('phone'),
    roleId: uuid('role_id').notNull(),
    /**
     * Фото профиля (доработки 20.12.2026, мини П6; прототип v214 `e.photo`): ключ квадрата 512 × 512 в хранилище
     * `org/<org_id>/employee-photo/<id>` (нужный файл для «Проверки хранилища» — 0206); пусто — инициалы. Загружает только сам сотрудник, убирает он же или сотрудник с
     * правом «Сотрудники и роли»; память организации не занимает.
     */
    photoKey: text('photo_key'),
    /** «Мой ИИ» → режим «Делать сразу» (доработки 25.12.2026, П6): действует, пока его разрешает владелец. */
    aiFast: boolean('ai_fast').notNull().default(false),
    /** Нет — сотрудник заблокирован владельцем: не входит, его контрагентов передают другому. */
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('employees_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'employees_user_fk',
      columns: [t.userId, t.orgId],
      foreignColumns: [users.id, users.orgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'employees_role_fk',
      columns: [t.roleId, t.orgId],
      foreignColumns: [roles.id, roles.orgId],
    }).onDelete('restrict'),
    index('employees_org_idx').on(t.orgId),
    index('employees_role_idx').on(t.roleId),
    // Поиск сотрудника по ключу фото (`app.storage_key_in_use`, проверка хранилища): ключи есть у немногих.
    index('employees_photo_key_idx')
      .on(t.photoKey)
      .where(sql`${t.photoKey} is not null`),
    orgIsolation('employees_isolation', t.orgId),
  ],
).enableRLS();

/**
 * Замещение на время отпуска (доработки 26.12.2026, П4; миграция 0217): с `from_date` по `to_date` включительно
 * заместитель видит и ведёт дела отсутствующего. Доступ даёт только `active` и только в эти дни — их сверяет сам
 * запрос. Два назначенных замещения одного отсутствующего на одни дни не пускает триггер
 * `employee_substitutions_overlap` (под блокировкой строки отсутствующего). Строки не удаляются.
 */
export const employeeSubstitutions = pgTable(
  'employee_substitutions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .default(currentOrgId)
      .references(() => organizations.id, { onDelete: 'restrict' }),
    absentEmployeeId: uuid('absent_employee_id').notNull(),
    substituteEmployeeId: uuid('substitute_employee_id').notNull(),
    fromDate: date('from_date', { mode: 'string' }).notNull(),
    toDate: date('to_date', { mode: 'string' }).notNull(),
    status: text('status', { enum: SUBSTITUTION_STATUSES }).notNull(),
    note: text('note').notNull().default(''),
    /** Кто назначил или подтвердил; у предложенного и отклонённого без подтверждения — пусто. */
    assignedBy: uuid('assigned_by').references(() => users.id),
    /** Отклонено или завершено раньше срока: когда, кем (пусто — платформа) и почему. */
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endedBy: uuid('ended_by').references(() => users.id),
    endReason: text('end_reason').notNull().default(''),
    createdBy: uuid('created_by')
      .notNull()
      .default(sql`app.current_user_id()`)
      .references(() => users.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    ...timestamps(),
    version: recordVersion(),
  },
  (t) => [
    unique('employee_substitutions_id_org_unique').on(t.id, t.orgId),
    foreignKey({
      name: 'employee_substitutions_absent_fk',
      columns: [t.absentEmployeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'employee_substitutions_substitute_fk',
      columns: [t.substituteEmployeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete('restrict'),
    index('employee_substitutions_absent_idx').on(t.orgId, t.absentEmployeeId, t.fromDate),
    // Область видимости заместителя — в каждом списке.
    index('employee_substitutions_active_idx')
      .on(t.orgId, t.substituteEmployeeId, t.toDate)
      .where(sql`${t.status} = 'active'`),
    check(
      'employee_substitutions_people_check',
      sql`${t.absentEmployeeId} <> ${t.substituteEmployeeId}`,
    ),
    check('employee_substitutions_dates_check', sql`${t.toDate} >= ${t.fromDate}`),
    check(
      'employee_substitutions_status_check',
      sql`${t.status} in (${sql.raw(SUBSTITUTION_STATUSES.map((s) => `'${s}'`).join(', '))}) and (${t.status} in ('declined', 'ended')) = (${t.endedAt} is not null) and (${t.status} <> 'active' or ${t.assignedBy} is not null)`,
    ),
    check(
      'employee_substitutions_text_check',
      sql`char_length(${t.note}) <= ${sql.raw(String(SUBSTITUTION_NOTE_MAX))} and char_length(${t.endReason}) <= ${sql.raw(String(OP_REASON_MAX))}`,
    ),
    orgIsolation('employee_substitutions_isolation', t.orgId),
    // Предлагают и назначают только от своего имени.
    pgPolicy('employee_substitutions_insert_guard', {
      as: 'restrictive',
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.createdBy} = app.current_user_id() and (${t.assignedBy} is null or ${t.assignedBy} = app.current_user_id())`,
    }),
  ],
).enableRLS();
