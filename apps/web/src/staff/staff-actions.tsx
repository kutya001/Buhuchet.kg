'use client';

import { pluralForm, roleScopeLock } from '@buhuchet/domain';
import {
  TemporaryPasswordResponse,
  TransferContractorsPreview,
  type Employee,
  type PhoneCodes,
  type RoleListItem,
} from '@buhuchet/shared';
import {
  buttonClass,
  ConfirmDialog,
  Modal,
  PasswordText,
  useToast,
  type ActionEntry,
  type BoardValue,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { responsibleCountsQuery } from '../contractors/contractor-data';
import { TransferDialog } from '../contractors/responsible-dialogs';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { usePasswordEye } from '../auth/fields';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { policyQuery } from '../org/org-data';
import { useShell } from '../shell/context';
import { EmployeeCard } from './employee-card';
import { ChangeRoleDialog, EditEmployeeDialog, NewEmployeeDialog } from './employee-forms';
import { allRolesQuery, phoneCodesQuery, useStaffRefresh } from './staff-data';
import { staffMove } from './staff-board';
import { canEditEmployee, staffMenu } from './staff-menu';

/** «Передать контрагентов»; `block` — после передачи заблокировать («Передать и заблокировать»). */
interface TransferSlot {
  employee: Employee;
  block: boolean;
}

interface NewEmployeeData {
  roles: RoleListItem[];
  defaultRoleId: string | null;
  codes: PhoneCodes['items'];
}

/**
 * Действия над сотрудником (прототип modules/staff.js, empActions, empCard, empAddDlg, blockDlg;
 * пункты — `staffMenu`): в списке — кнопкой «⋯», долгим нажатием и правым кликом; в карточке —
 * кнопкой «Действия». «Открыть карточку»; «Изменить» — ФИО и телефон (docs/deviations.md, п. 16; в
 * карточке — отдельной кнопкой, `canEditEmployee`);
 * «Сменить роль»; «Сбросить пароль» — окно с временным
 * паролем; «Заблокировать» — после подтверждения; «Разблокировать» — сразу; «Новый сотрудник».
 * Отказ сервера (роль с правами, которые выдаёт только владелец, или шире ваших) — уведомлением с
 * текстом из словаря. «Передать контрагентов» — окно передачи (модуль «Контрагенты»); «Заблокировать»
 * сотрудника с контрагентами сначала предлагает их передать (ТЗ «Сотрудники»: «система предлагает это
 * при блокировке»; прототип blockDlg — «Передать и заблокировать»). Перенос карточки на доске
 * (прототип v85 `staffKanban.drop`) — `drop`: в столбец роли — «Сменить роль?» и смена роли.
 */
export function useStaffActions(): {
  actions: (e: Employee) => ActionEntry[];
  openCard: (e: Employee) => void;
  /** Перенос карточки сотрудника в столбец доски. */
  drop: (e: Employee, key: string, to: BoardValue) => void;
  newEmployee: () => void;
  dialogs: ReactNode;
} {
  const t = useT();
  const eye = usePasswordEye();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useStaffRefresh();
  const { access, employeeId, editor } = useShell();
  const router = useRouter();
  const canManage = access.can('staff');
  const [card, setCard] = useState<DialogSlot<Employee> | null>(null);
  const [role, setRole] = useState<DialogSlot<{
    employee: Employee;
    roles: RoleListItem[];
  }> | null>(null);
  const [hire, setHire] = useState<DialogSlot<NewEmployeeData> | null>(null);
  const [edit, setEdit] = useState<DialogSlot<{
    employee: Employee;
    codes: PhoneCodes['items'];
  }> | null>(null);
  const [askBlock, setAskBlock] = useState<Employee | null>(null);
  const [askRole, setAskRole] = useState<{ employee: Employee; to: BoardValue } | null>(null);
  const [askTransfer, setAskTransfer] = useState<{ employee: Employee; n: number } | null>(null);
  const [transfer, setTransfer] = useState<DialogSlot<TransferSlot> | null>(null);
  // Число закреплённых — только когда видны все контрагенты организации: иначе неизвестно.
  const countsOn =
    canManage && access.can('cpView') && editor !== null && roleScopeLock(editor, 'cps') === null;
  const counts = useQuery({ ...responsibleCountsQuery, enabled: countsOn }).data;
  const cps = (e: Employee) =>
    counts ? (counts.counts.get(e.id) ?? (counts.complete ? 0 : null)) : null;
  const [reset, setReset] = useState<{ employee: Employee; password: string } | null>(null);
  // Сотрудники, по которым запрос ещё идёт: повторное действие над ними не шлёт второй запрос
  // (иначе окно могло бы показать уже недействительный временный пароль).
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const once = async <T,>(key: string, send: () => Promise<T>): Promise<T | null> => {
    if (pending.has(key)) return null;
    setPending((p) => new Set(p).add(key));
    try {
      return await send();
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(key);
        return next;
      });
    }
  };
  /** Данные окна загружаются до открытия: поля сразу на месте и фокус — в первом. */
  const load = async <T,>(key: string, fetch: () => Promise<T>): Promise<T | null> => {
    try {
      return await once(key, fetch);
    } catch (e) {
      toast(failText(e), { bad: true });
      return null;
    }
  };

  const resetPassword = async (e: Employee) => {
    const res = await once(e.id, () =>
      callApi(() => api.api.staff[':id']['password-reset'].$post({ param: { id: e.id } })),
    );
    if (!res) return;
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    const body = TemporaryPasswordResponse.safeParse(res.data);
    if (!body.success) return toast(t('err.unknown'), { bad: true });
    setReset({ employee: e, password: body.data.temporaryPassword });
  };

  const setActive = async (e: Employee, active: boolean) => {
    const res = await once(e.id, () =>
      callApi(() =>
        api.api.staff[':id'][active ? 'unblock' : 'block'].$post({
          param: { id: e.id },
          json: { version: e.version },
        }),
      ),
    );
    if (!res) return;
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    toast(t(active ? 'staff.unblock.done' : 'staff.block.done'), {
      icon: active ? 'check' : 'lock',
    });
  };

  /** Перенос на доске: роль меняется после вопроса, остальное — отказ с причиной. */
  const drop = (e: Employee, key: string, to: BoardValue) => {
    // Роли известны, если их уже запросили доска или окно «Сменить роль»; иначе проверит сервер.
    const m = staffMove(e, canManage, key, to.key, client.getQueryData(allRolesQuery.queryKey));
    if (m.kind === 'refusal') return void toast(t(m.key), { bad: true });
    if (m.kind === 'role') setAskRole({ employee: e, to });
  };
  const setRoleNow = async (e: Employee, roleId: string) => {
    const res = await once(e.id, () =>
      callApi(() =>
        api.api.staff[':id'].$patch({ param: { id: e.id }, json: { version: e.version, roleId } }),
      ),
    );
    if (!res) return;
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    toast(t('staff.role.done'), { icon: 'shield' });
  };

  const changeRole = async (e: Employee) => {
    const roles = await load('roles', () => client.fetchQuery(allRolesQuery));
    if (roles) setRole(openSlot({ employee: e, roles }));
  };

  const editEmployee = async (e: Employee) => {
    const codes = await load('codes', () => client.fetchQuery(phoneCodesQuery));
    if (codes) setEdit(openSlot({ employee: e, codes }));
  };

  const newEmployee = async () => {
    const data = await load('new', () =>
      Promise.all([
        client.fetchQuery(allRolesQuery),
        client.fetchQuery(policyQuery),
        client.fetchQuery(phoneCodesQuery),
      ]),
    );
    if (data)
      setHire(openSlot({ roles: data[0], defaultRoleId: data[1].defaultRoleId, codes: data[2] }));
  };

  /** «Заблокировать»: у кого есть контрагенты — сначала «Передать и заблокировать». */
  const block = async (e: Employee) => {
    const preview = await load(e.id, async () => {
      const res = await api.api.contractors.transfer.$get({ query: { from: e.id } });
      if (!res.ok) throw await apiFailure(res);
      return TransferContractorsPreview.parse(await res.json());
    });
    if (!preview) return;
    if (preview.contractors > 0) setAskTransfer({ employee: e, n: preview.contractors });
    else setAskBlock(e);
  };

  // В карточке — свежая запись (версия для «Заблокировать»); в списке — строка списка.
  const run = {
    open: (e: Employee) => setCard(openSlot(e)),
    edit: (e: Employee) => void editEmployee(e),
    changeRole: (e: Employee) => void changeRole(e),
    resetPassword: (e: Employee) => void resetPassword(e),
    block: (e: Employee) => void block(e),
    unblock: (e: Employee) => void setActive(e, true),
    transfer: (e: Employee) => setTransfer(openSlot<TransferSlot>({ employee: e, block: false })),
  };
  const isOwner = editor?.isOwner ?? false;
  const actions = staffMenu({ canManage, isOwner, employeeId, t, run, cps });
  const cardActions = staffMenu({ canManage, isOwner, employeeId, t, run, cps, card: true });

  const dialogs = (
    <>
      {card ? (
        <EmployeeCard
          key={`card-${card.n}`}
          id={card.data.id}
          initial={card.data}
          open={card.open}
          onClose={() => setCard(closeSlot)}
          actions={cardActions}
          onEdit={(e) => (canEditEmployee(canManage, employeeId, e) ? () => run.edit(e) : null)}
          onTransfer={(e) => (canManage && !e.role.isOwner ? () => run.transfer(e) : null)}
        />
      ) : null}
      {transfer ? (
        <TransferDialog
          key={`transfer-${transfer.n}`}
          from={{ id: transfer.data.employee.id, name: transfer.data.employee.shortName }}
          open={transfer.open}
          onClose={() => setTransfer(closeSlot)}
          onDone={() => {
            refresh();
            if (transfer.data.block) void setActive(transfer.data.employee, false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={askTransfer !== null}
        onClose={() => setAskTransfer(null)}
        title={
          askTransfer
            ? t(`staff.block.transfer.${pluralForm(askTransfer.n)}`, { n: askTransfer.n })
            : ''
        }
        text={t('staff.block.transfer_text')}
        ok={t('staff.block.transfer_ok')}
        danger
        onConfirm={() =>
          askTransfer &&
          setTransfer(openSlot<TransferSlot>({ employee: askTransfer.employee, block: true }))
        }
      />
      {role ? (
        <ChangeRoleDialog
          key={`role-${role.n}`}
          employee={role.data.employee}
          roles={role.data.roles}
          open={role.open}
          onClose={() => setRole(closeSlot)}
          onDone={refresh}
        />
      ) : null}
      {edit ? (
        <EditEmployeeDialog
          key={`edit-${edit.n}`}
          employee={edit.data.employee}
          codes={edit.data.codes}
          open={edit.open}
          onClose={() => setEdit(closeSlot)}
          onDone={(e) => {
            refresh();
            // Свои ФИО и телефон видны и в оболочке («Меню», «Мой профиль»): их отдаёт сервер.
            if (e.id === employeeId) router.refresh();
          }}
        />
      ) : null}
      {hire ? (
        <NewEmployeeDialog
          key={`hire-${hire.n}`}
          roles={hire.data.roles}
          defaultRoleId={hire.data.defaultRoleId}
          codes={hire.data.codes}
          open={hire.open}
          onClose={() => setHire(closeSlot)}
          onDone={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={askRole !== null}
        onClose={() => setAskRole(null)}
        title={t('staff.board.confirm.title')}
        text={
          askRole
            ? t('staff.board.confirm.text', {
                name: askRole.employee.fullName,
                from: askRole.employee.role.name,
                to: askRole.to.label,
              })
            : ''
        }
        ok={t('staff.board.confirm.ok')}
        onConfirm={() => askRole && void setRoleNow(askRole.employee, askRole.to.key)}
      />
      <ConfirmDialog
        open={askBlock !== null}
        onClose={() => setAskBlock(null)}
        title={t('staff.block.title', { name: askBlock?.shortName ?? '' })}
        text={t('staff.block.text')}
        ok={t('staff.action.block')}
        danger
        onConfirm={() => askBlock && void setActive(askBlock, false)}
      />
      <Modal
        open={reset !== null}
        onClose={() => setReset(null)}
        kind="message"
        title={t('staff.reset.title')}
        sub={reset?.employee.fullName}
        footer={
          <button type="button" className={buttonClass('cta')} onClick={() => setReset(null)}>
            {t('btn.done')}
          </button>
        }
      >
        <p className="m-0">
          {t('staff.reset.password')}{' '}
          <PasswordText value={reset?.password ?? ''} labels={eye} id="rp-v" />
        </p>
        <p className="m-0 text-muted">{t('staff.reset.text')}</p>
      </Modal>
    </>
  );

  return {
    actions,
    openCard: run.open,
    drop,
    newEmployee: () => void newEmployee(),
    dialogs,
  };
}
