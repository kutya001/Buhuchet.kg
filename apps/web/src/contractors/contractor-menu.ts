import { formatSomWithUnit } from '@buhuchet/domain';
import type { ContractorRow, ContractorService } from '@buhuchet/shared';
import type { ActionEntry } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';

/** Контрагент глазами меню: архивный, разовый, есть ли отчёты (тогда «Удалить» недоступно). */
export interface MenuContractor {
  id: string;
  archived: boolean;
  oneoff: boolean;
  hasReports: boolean;
  /** Уже есть новая карточка с новым ИНН. */
  reregistered: boolean;
}

/** Права сотрудника, от которых зависят пункты меню контрагента. */
export interface ContractorRights {
  createCp: boolean;
  assign: boolean;
  cpArchive: boolean;
}

export interface ContractorMenuRun {
  open: () => void;
  edit: () => void;
  responsible: () => void;
  pick: () => void;
  remove: () => void;
  /** «Перерегистрация (новый ИНН)». */
  rereg: () => void;
}

/**
 * Пункты меню «…» контрагента (прототип modules/contractors.js, `cpActions`): «Открыть карточку»; у
 * не архивного — «Изменить» (право «Создавать и изменять контрагентов»), «Сменить ответственного» и
 * «Подобрать отчёты» (у постоянного; «Назначать отчёты» или «Создавать…»), пункты платы за обслуживание
 * (`fee`, их правила — `feeMenuEntries`); после черты — пункты обслуживания (`service`, их правила —
 * `serviceMenuEntries`); после черты — «Удалить» красным (право «Отправлять в архив и удалять»),
 * бледным с причиной, если по контрагенту есть отчёты. «Разовая услуга» и «Новый проект» — `projects`.
 * `card` — кнопка «Действия» карточки: без «Открыть карточку» и «Подобрать отчёты» (в карточке это
 * вкладка).
 * У архивного (версия 223, П1): «Поступление денег» (`taxIn`), пункты платы — пока есть долг — и «Вернуть из
 * архива»; «Вернуть аванс» (`refund`) — у любого, у кого есть аванс.
 */
export function contractorMenuEntries({
  c,
  rights,
  t,
  run,
  service,
  fee = [],
  projects = [],
  taxIn = [],
  refund = [],
  card = false,
}: {
  c: MenuContractor;
  rights: ContractorRights;
  t: Translate;
  run: ContractorMenuRun;
  /** Пункты обслуживания (`useServiceActions().actions`). */
  service: readonly ActionEntry[];
  /** «Принять оплату за обслуживание», «Напомнить о долге в WhatsApp» (`feeMenuEntries`). */
  fee?: readonly ActionEntry[];
  /**
   * «Разовая услуга» (`oneOffMenuEntries`) и «Новый проект» (`newProjectMenuEntries`): после «Принять
   * оплату…», перед «Напомнить о долге…».
   */
  projects?: readonly ActionEntry[];
  /** «Поступление денег» архивного с неоплаченными налогами (`archivedReceiptEntries`). */
  taxIn?: readonly ActionEntry[];
  /** «Вернуть аванс» (`feeRefundEntries`). */
  refund?: readonly ActionEntry[];
  card?: boolean;
}): ActionEntry[] {
  const items: ActionEntry[] = card
    ? []
    : [{ id: 'open', label: t('cp.menu.open'), icon: 'building', run: run.open }];
  const people = rights.assign || rights.createCp;
  if (!c.archived) {
    if (rights.createCp)
      items.push({ id: 'edit', label: t('cp.menu.edit'), icon: 'edit', run: run.edit });
    if (people) {
      items.push({
        id: 'responsible',
        label: t('cp.menu.responsible'),
        icon: 'user',
        run: run.responsible,
      });
    }
    if (people && !c.oneoff && !card) {
      items.push({ id: 'pick', label: t('cp.menu.pick'), icon: 'matrix', run: run.pick });
    }
    // Порядок прототипа: «Принять оплату за обслуживание», «Разовая услуга», «Напомнить о долге…».
    const remind = fee.filter((e) => !('separator' in e) && e.id === 'fee-remind');
    items.push(...fee.filter((e) => !remind.includes(e)), ...projects, ...remind);
  } else items.push(...taxIn, ...fee);
  // «Перерегистрация (новый ИНН)» — перед «В архив» (доработки 26.12.2026, П6).
  const around: ActionEntry[] = [...service];
  if (!c.archived && !c.reregistered && rights.createCp && rights.cpArchive) {
    const at = around.findIndex((e) => !('separator' in e) && e.id === 'archive');
    around.splice(at < 0 ? around.length : at, 0, {
      id: 'rereg',
      label: t('cp.menu.rereg'),
      sub: t('cp.menu.rereg_sub'),
      icon: 'repeat',
      run: run.rereg,
    });
  }
  if (around.length) items.push({ id: 'sep-service', separator: true }, ...around);
  items.push(...refund);
  if (!c.archived && rights.cpArchive) {
    items.push(
      { id: 'sep-delete', separator: true },
      {
        id: 'delete',
        label: t('cp.menu.delete'),
        icon: 'trash',
        danger: true,
        run: run.remove,
        ...(c.reregistered
          ? { disabled: true, reason: t('err.contractor_in_use.linked') }
          : c.hasReports
            ? { disabled: true, reason: t('cp.menu.delete_has_reports') }
            : {}),
      },
    );
  }
  return items;
}

/** «Поступление денег» архивного: «Неоплаченные налоги N» (версия 223, П1; прототип `cpInOk`). */
export function archivedReceiptEntries(
  t: Translate,
  owed: number | null | undefined,
  run: () => void,
): ActionEntry[] {
  return owed
    ? [
        {
          id: 'tax-in',
          label: t('cp.menu.tax_in'),
          icon: 'wallet',
          sub: t('cp.menu.tax_owed', { amount: formatSomWithUnit(owed) }),
          run,
        },
      ]
    : [];
}

/** Строка списка как контрагент меню. */
export const menuContractorOf = (r: ContractorRow): MenuContractor => ({
  id: r.id,
  archived: r.serviceStatus === 'archived',
  oneoff: r.kind === 'oneoff',
  hasReports: r.hasReports,
  reregistered: r.reregistered,
});

/**
 * Обслуживание строки списка для правил меню (`serviceMenuEntries`): статус, периоды и запланированное
 * — с сервера; «Историю статусов» и пропущенные месяцы окна откроют по свежему обслуживанию.
 */
export function rowService(r: ContractorRow): ContractorService {
  return {
    id: r.id,
    kind: r.kind,
    status: r.serviceStatus,
    periods: r.service.periods,
    periodsText: '',
    offMonths: [],
    month: r.service.month,
    plannedPause: r.service.plannedPause,
    plannedResume: r.service.plannedResume,
    skipped: [],
    statusHistory: [],
    version: r.version,
  };
}

/**
 * Шаги шкалы обслуживания в карточке (прототип scaleFull('svc')): следующий шаг нажимается, только если
 * в меню есть его пункт — «Приостановить», «В архив», «Вернуть из архива»; шаг назад — «Откатить
 * приостановку» (без права «Откат статусов» его нет).
 */
export function serviceScaleSteps(entries: readonly ActionEntry[]): {
  next: Record<string, string>;
  back: string | null;
} {
  const has = (id: string) =>
    entries.some((e) => !('separator' in e) && e.id === id && !e.disabled);
  const next: Record<string, string> = {};
  if (has('pause')) next.paused = 'pause';
  if (has('archive')) next.archived = 'archive';
  if (has('unarchive')) next.active = 'unarchive';
  else if (has('resume')) next.active = 'resume';
  return { next, back: has('rollback') ? 'active' : null };
}

/**
 * «Разовая услуга» в меню контрагента (прототип cpActions: право «Вести проекты» и включены
 * «Финансовые операции по контрагентам»; у архивного меню без него). Контрагент вне области группы
 * «Проекты» — без пункта: сервер такую услугу не запишет.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#В-31
export function oneOffMenuEntries({
  on,
  inScope,
  t,
  run,
}: {
  on: boolean;
  inScope: boolean;
  t: Translate;
  run: () => void;
}): ActionEntry[] {
  return on && inScope ? [{ id: 'one-off', label: t('cp.menu.one_off'), icon: 'coins', run }] : [];
}

/**
 * «Новый проект» в меню контрагента (прототип cpActions: право «Вести проекты» и включены «Проекты
 * контрагентов», после «Разовой услуги»; у архивного меню без него). Контрагент вне области группы
 * «Проекты» — без пункта: сервер такой проект не создаст (задача 2.26).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#Г-10
export function newProjectMenuEntries({
  on,
  inScope,
  t,
  run,
}: {
  on: boolean;
  inScope: boolean;
  t: Translate;
  run: () => void;
}): ActionEntry[] {
  return on && inScope
    ? [{ id: 'new-project', label: t('proj.cp.new'), icon: 'briefcase', run }]
    : [];
}
