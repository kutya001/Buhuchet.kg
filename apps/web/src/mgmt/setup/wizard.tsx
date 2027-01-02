'use client';

import { FIRM_SETUP_STEPS, type FirmSetupStep } from '@buhuchet/domain';
import { FirmSettingsView, type Role } from '@buhuchet/shared';
import { buttonClass, Icon, Modal, useToast } from '@buhuchet/ui';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { permissionCatalogQuery, roleQuery } from '../../roles/role-data';
import { tabHref } from '../../shell/modules';
import { allRolesQuery, useStaffRefresh } from '../../staff/staff-data';
import { SetupRecurring } from '../cal/setup-recurring';
import { firmSettingsQuery, saveFirmSettings, useMgmtRefresh } from '../money-data';
import { useFirmFail, WindowState } from '../ops/parts';
import { SetupPeople, SetupTry } from '../pay/setup-steps';
import {
  AccountsPart,
  MethodsPart,
  MGMT_PERMISSIONS,
  SincePart,
  WhoPart,
  type RoleRights,
} from './setup-parts';
import { StepGuide } from './step-guide';
import { useSetup, type SetupPart } from './use-setup';

/**
 * Семь шагов настройки (доработки 01.01.2027, П15; прототип v229 maWizard): каждый сохраняется сразу,
 * выйти можно на любом. Настройку проходит владелец — другим метод API отвечает отказом.
 */
export function SetupWizard({
  open,
  start,
  onClose,
}: {
  open: boolean;
  /** Открыть на этом шаге; без него — на первом непройденном. */
  start?: FirmSetupStep | null;
  onClose: () => void;
}) {
  const t = useT();
  const settings = useQuery({ ...firmSettingsQuery, enabled: open });
  const roles = useQuery({ ...allRolesQuery, enabled: open });
  const own = (roles.data ?? []).filter((r) => !r.isOwner);
  const full = useQueries({ queries: own.map((r) => ({ ...roleQuery(r.id), enabled: open })) });
  const ready = roles.data && full.every((q) => q.data);
  const error = settings.error ?? roles.error ?? full.find((q) => q.error)?.error;
  if (!open) return null;
  if (!settings.data || !ready)
    return (
      <Modal open onClose={onClose} kind="form" size="wide" title={t('ma.pol.title')}>
        <WindowState error={error} />
      </Modal>
    );
  return (
    <Steps
      view={settings.data}
      roles={full.map((q) => q.data!)}
      start={start ?? null}
      onClose={onClose}
    />
  );
}

const PART: Partial<Record<FirmSetupStep, SetupPart>> = { since: 'since', acc: 'acc', met: 'met' };

const rightsOf = (roles: readonly Role[]): RoleRights =>
  Object.fromEntries(
    roles.map((r) => [r.id, MGMT_PERMISSIONS.filter((p) => r.permissions.includes(p))]),
  );

function Steps({
  view,
  roles,
  start,
  onClose,
}: {
  view: FirmSettingsView;
  roles: readonly Role[];
  start: FirmSetupStep | null;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const client = useQueryClient();
  const errorText = useErrorText();
  const refresh = useMgmtRefresh();
  const refreshStaff = useStaffRefresh();
  const catalog = useQuery(permissionCatalogQuery).data ?? [];
  const setup = useSetup(view);
  // Открылись на первом непройденном шаге; все пройдены — с начала.
  const [at, setAt] = useState(() =>
    Math.max(
      0,
      FIRM_SETUP_STEPS.findIndex((s) => (start ? s === start : !view.steps.includes(s))),
    ),
  );
  const [rights, setRights] = useState<RoleRights>(() => rightsOf(roles));
  const [busy, setBusy] = useState(false);
  const fail = useFirmFail(
    // Отказ по дате начала — у поля месяца, по остаткам — сообщением (поля счетов при закрытом месяце закрыты).
    { month: 'month' } as const,
    (e) => setup.setErrors(e as Record<string, string>),
  );
  const step = FIRM_SETUP_STEPS[at]!;
  const last = at === FIRM_SETUP_STEPS.length - 1;

  /** Галочки ролей: одна роль — одно сохранение, как в форме роли. */
  const saveRoles = async (): Promise<boolean> => {
    for (const r of roles) {
      const had = MGMT_PERMISSIONS.filter((p) => r.permissions.includes(p));
      const has = rights[r.id] ?? [];
      if (MGMT_PERMISSIONS.every((p) => had.includes(p) === has.includes(p))) continue;
      const others = r.permissions.filter(
        (p) => !(MGMT_PERMISSIONS as readonly string[]).includes(p),
      );
      const res = await callApi(() =>
        api.api.roles[':id'].$patch({
          param: { id: r.id },
          json: { version: r.version, permissions: [...others, ...has] },
        }),
      );
      if (!res.ok) {
        toast(errorText(res.error), { bad: true, icon: 'alert' });
        await client.invalidateQueries({ queryKey: ['role'] });
        return false;
      }
      await client.refetchQueries({ queryKey: roleQuery(r.id).queryKey });
      refreshStaff();
    }
    return true;
  };

  /** Сохранить шаг; `pass` — ещё и отметить его пройденным. */
  const save = async (pass: boolean): Promise<boolean> => {
    const part = PART[step];
    const patch = part ? setup.collect([part]) : {};
    if (!patch) return false;
    const body = {
      ...patch,
      ...(pass && !view.steps.includes(step) ? { step } : {}),
    };
    setBusy(true);
    try {
      if (step === 'who' && !(await saveRoles())) return false;
      if (!Object.keys(body).length) return true;
      const res = await saveFirmSettings({ version: view.version, ...body });
      if (!res.ok) {
        fail(res.error);
        return false;
      }
      client.setQueryData(firmSettingsQuery.queryKey, FirmSettingsView.parse(res.data));
      refresh();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const go = async (next: number) => {
    if (await save(false)) setAt(next);
  };
  const later = async () => {
    if (!(await save(false))) return;
    onClose();
    toast(t('ma.wiz.later_done'));
  };
  const forward = async () => {
    if (!(await save(true))) return;
    if (!last) return setAt(at + 1);
    // Закрытие окна шагает в истории браузера назад и отменило бы переход: с другой страницы окно
    // уходит вместе с ней.
    if (pathname === tabHref('ma', 'main')) onClose();
    else router.push(tabHref('ma', 'main'));
    toast(t('ma.wiz.finished'), { icon: 'check' });
  };

  return (
    <Modal
      open
      onClose={onClose}
      kind="form"
      size="wide"
      title={t(`ma.wiz.${step}`)}
      sub={t('ma.wiz.sub', { n: at + 1, total: FIRM_SETUP_STEPS.length })}
      footer={
        <>
          <button
            type="button"
            data-ma-wiz-later=""
            className={buttonClass('ghost')}
            disabled={busy}
            onClick={() => void later()}
          >
            {t('ma.wiz.later')}
          </button>
          <div className="grow" />
          {at ? (
            <button
              type="button"
              data-ma-wiz-back=""
              className={buttonClass()}
              disabled={busy}
              onClick={() => void go(at - 1)}
            >
              {t('ma.wiz.back')}
            </button>
          ) : null}
          <button
            type="button"
            data-ma-wiz-next=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void forward()}
          >
            {t(last ? 'ma.wiz.finish' : 'ma.wiz.next')}
          </button>
        </>
      }
    >
      <div data-ma-wiz={step} className="flex min-w-0 flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 max-md:gap-x-1.5">
          {FIRM_SETUP_STEPS.map((s, i) => {
            const done = view.steps.includes(s);
            const name = t('ma.wiz.step', { n: i + 1, title: t(`ma.wiz.${s}`) });
            return (
              <button
                key={s}
                type="button"
                data-ma-wiz-step={s}
                aria-label={name}
                aria-current={i === at ? 'step' : undefined}
                title={name}
                disabled={busy}
                onClick={() => void go(i)}
                className={`inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-[13px] max-md:min-h-11 ${i === at ? 'font-[650] text-ink' : 'text-muted'}`}
              >
                <span
                  className={`inline-grid h-7 w-7 flex-none place-items-center rounded-full border text-[12px] font-semibold ${
                    i === at
                      ? 'border-accent bg-accent text-on-accent'
                      : done
                        ? 'border-transparent bg-ok-bg text-ok'
                        : 'border-line-strong bg-raised text-muted'
                  }`}
                >
                  {done ? <Icon name="check" size="sm" /> : i + 1}
                </span>
                <span className={i === at ? '' : 'max-md:hidden'}>{t(`ma.guide.${s}.name`)}</span>
              </button>
            );
          })}
        </div>
        <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-3">
            {step === 'since' ? <SincePart setup={setup} /> : null}
            {step === 'acc' ? <AccountsPart setup={setup} /> : null}
            {step === 'met' ? <MethodsPart setup={setup} /> : null}
            {step === 'ppl' ? <SetupPeople /> : null}
            {step === 'who' ? (
              <WhoPart
                roles={roles}
                names={Object.fromEntries(catalog.map((p) => [p.id, p.name]))}
                rights={rights}
                onChange={setRights}
              />
            ) : null}
            {step === 'rec' ? <SetupRecurring /> : null}
            {step === 'try' ? <SetupTry /> : null}
          </div>
          <div className="min-w-0 max-md:order-first">
            <StepGuide
              key={step}
              step={step}
              month={view.month}
              passed={view.steps.includes(step)}
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}
