'use client';

import { formatDateRu, type PermissionId } from '@buhuchet/domain';
import type { Role } from '@buhuchet/shared';
import {
  Box,
  CheckRow,
  Field,
  fieldControl,
  Fold,
  FormGrid,
  Hint,
  inputClass,
  MonthInput,
  Note,
} from '@buhuchet/ui';
import { useId } from 'react';
import { useT } from '../../l10n/provider';
import { SelectField, TextField } from '../ops/parts';
import { PaySoloNote } from '../pay/solo-note';
import { METHODS, type Setup, type SumMethod } from './use-setup';

/** «Вести учёт с» и тариф взносов фирмы. */
export function SincePart({ setup }: { setup: Setup }) {
  const t = useT();
  const id = useId();
  const { view, draft, errors, edit } = setup;
  const now = view.today.slice(0, 7);
  return (
    <FormGrid>
      <Field
        id={`${id}-month`}
        label={t('ma.set.since')}
        required
        error={errors.month}
        hint={
          view.hasClosed
            ? t('ma.set.since_closed')
            : view.maxMonth < now
              ? t('ma.set.since_max', { date: formatDateRu(`${view.maxMonth}-01`) })
              : t('ma.set.since_hint')
        }
      >
        {(control) => (
          <MonthInput
            {...control}
            data-ma-field="month"
            max={view.maxMonth}
            disabled={view.hasClosed}
            className={inputClass()}
            value={draft.month}
            onChange={(month) => edit({ month })}
          />
        )}
      </Field>
      <SelectField
        id={id}
        name="tariff"
        label={t('ma.set.tariff')}
        required
        full
        hint={t('ma.set.tariff_hint')}
        value={draft.tariff}
        options={view.tariffs.map((x) => [x.id, x.title] as const)}
        onChange={(tariff) => edit({ tariff })}
      />
    </FormGrid>
  );
}

/** Остатки на начало: счета, касса, личные деньги владельца. */
export function AccountsPart({ setup }: { setup: Setup }) {
  const t = useT();
  const id = useId();
  const { view, draft, errors, edit } = setup;
  return (
    <>
      <Hint>{t('ma.set.openings', { date: formatDateRu(`${draft.month || view.month}-01`) })}</Hint>
      {view.booksClosed ? <Note>{t('ma.set.since_closed')}</Note> : null}
      <FormGrid>
        {view.accounts.map((a) => (
          <TextField
            key={a.key}
            id={id}
            name={a.key}
            label={a.name}
            hint={a.sub}
            money
            placeholder="0"
            disabled={view.booksClosed}
            value={draft.openings[a.key] ?? ''}
            error={errors[a.key]}
            onChange={(v) => edit({ openings: { ...draft.openings, [a.key]: v } })}
          />
        ))}
      </FormGrid>
      {view.accounts.some((a) => a.kind === 'acc') ? null : (
        <Note>{t('ma.set.openings_none')}</Note>
      )}
    </>
  );
}

/** Методы начисления, обычная сумма, своя сумма для вида отчёта. */
export function MethodsPart({ setup }: { setup: Setup }) {
  const t = useT();
  const id = useId();
  const { view, draft, errors, edit } = setup;
  const field = (k: SumMethod) => (
    <div className="pl-[52px] max-md:pl-0">
      <div className="flex items-center gap-2">
        <input
          {...fieldControl({ id: `${id}-${k}`, error: errors[k] })}
          data-ma-field={`met-${k}`}
          inputMode="decimal"
          aria-label={t(`ma.met.${k}`)}
          className={`${inputClass()} max-w-40 tabular-nums`}
          value={draft.value[k]}
          onChange={(e) => edit({ value: { ...draft.value, [k]: e.target.value } })}
        />
        <Hint>{t('ma.set.usual_short', { unit: t(`ma.met.${k}_u`) })}</Hint>
      </div>
      {errors[k] ? (
        <div id={`${id}-${k}-err`} className="text-[12px] text-danger">
          {errors[k]}
        </div>
      ) : null}
    </div>
  );
  return (
    <>
      <Hint>{t('ma.set.methods')}</Hint>
      {METHODS.map((k) => {
        const used = view.methodUse[k] ?? [];
        return (
          <div key={k} data-ma-method={k} className="flex flex-col gap-1.5">
            <CheckRow
              data-ma-method-on={k}
              checked={draft.on[k]}
              disabled={draft.on[k] && used.length > 0}
              onChange={(on) => edit({ on: { ...draft.on, [k]: on } })}
              label={t(`ma.met.${k}`)}
            >
              <Hint>
                {used.length
                  ? t('ma.set.method_locked', {
                      text: t(`ma.met.${k}_x`),
                      names: used.join(', '),
                    })
                  : t(`ma.met.${k}_x`)}
              </Hint>
              <Hint>{t('ma.met.example', { text: t(`ma.met.${k}_e`) })}</Hint>
            </CheckRow>
            {k === 'prem' ? null : field(k)}
          </div>
        );
      })}
      {view.reportTypes.length ? (
        <Fold title={t('ma.set.rep_by')}>
          <FormGrid>
            {view.reportTypes.map((r) => (
              <TextField
                key={r.code}
                id={id}
                name={`by-${r.code}`}
                label={r.title}
                money
                placeholder={t('ma.set.by_ph')}
                value={draft.by[r.code] ?? ''}
                error={errors[`by-${r.code}`]}
                onChange={(v) => edit({ by: { ...draft.by, [r.code]: v } })}
              />
            ))}
          </FormGrid>
        </Fold>
      ) : null}
      {setup.noMethod ? <Note tone="bad">{t('ma.set.method_need')}</Note> : null}
    </>
  );
}

/** Права модуля по порядку прототипа `MA_PERMS`. */
export const MGMT_PERMISSIONS = [
  'maView',
  'maEdit',
  'maClose',
  'payView',
  'payRun',
] as const satisfies readonly PermissionId[];
export type MgmtPermission = (typeof MGMT_PERMISSIONS)[number];

/** Галочки ролей: роль → права модуля, которые отмечены. */
export type RoleRights = Readonly<Record<string, readonly MgmtPermission[]>>;

export function WhoPart({
  roles,
  names,
  rights,
  onChange,
}: {
  roles: readonly Role[];
  names: Readonly<Record<string, string>>;
  rights: RoleRights;
  onChange: (next: RoleRights) => void;
}) {
  const t = useT();
  return (
    <>
      <Hint>{t('ma.wiz.who_hint')}</Hint>
      {roles.map((r) => {
        const has = rights[r.id] ?? [];
        return (
          <Box key={r.id} title={r.name}>
            {MGMT_PERMISSIONS.map((p) => (
              <CheckRow
                key={p}
                kind="check"
                compact
                data-ma-role-right={`${r.name}|${p}`}
                checked={has.includes(p)}
                onChange={(on) =>
                  onChange({
                    ...rights,
                    [r.id]: on ? [...has, p] : has.filter((x) => x !== p),
                  })
                }
                label={names[p] ?? p}
              />
            ))}
            <PaySoloNote has={(p) => has.some((x) => x === p)} />
          </Box>
        );
      })}
    </>
  );
}
