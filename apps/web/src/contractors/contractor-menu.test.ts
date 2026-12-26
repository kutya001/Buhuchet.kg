import { defaultUiTexts } from '@buhuchet/domain';
import type { ActionEntry, ActionItem } from '@buhuchet/ui';
import { describe, expect, it, vi } from 'vitest';
import { makeTranslate } from '../l10n/translate';
import {
  contractorMenuEntries,
  newProjectMenuEntries,
  oneOffMenuEntries,
  serviceScaleSteps,
  type ContractorRights,
  type MenuContractor,
} from './contractor-menu';

// Меню «…» контрагента и кнопка «Действия» карточки (прототип modules/contractors.js, cpActions),
// шаги шкалы обслуживания в карточке (прототип scaleFull('svc')).

const t = makeTranslate(defaultUiTexts());
const ALL: ContractorRights = { createCp: true, assign: true, cpArchive: true };
const NONE: ContractorRights = { createCp: false, assign: false, cpArchive: false };

const cp = (over: Partial<MenuContractor> = {}): MenuContractor => ({
  id: '00000000-0000-4000-8000-000000000100',
  archived: false,
  oneoff: false,
  hasReports: false,
  reregistered: false,
  ...over,
});

const run = () => ({
  open: vi.fn(),
  edit: vi.fn(),
  responsible: vi.fn(),
  pick: vi.fn(),
  remove: vi.fn(),
  rereg: vi.fn(),
});

const SERVICE: ActionEntry[] = [
  { id: 'pause', label: 'Приостановить обслуживание', icon: 'pause', run: () => {} },
  { id: 'archive', label: 'В архив', icon: 'archive', danger: true, run: () => {} },
];

const labels = (list: readonly ActionEntry[]) =>
  list.map((i) => ('separator' in i ? '—' : i.label));
const item = (list: readonly ActionEntry[], id: string) =>
  list.find((i): i is ActionItem => !('separator' in i) && i.id === id);

describe('меню контрагента', () => {
  it('со всеми правами: открыть, изменить, ответственный, подбор, обслуживание, «Удалить» красным', () => {
    const r = run();
    const list = contractorMenuEntries({ c: cp(), rights: ALL, t, run: r, service: SERVICE });
    expect(labels(list)).toEqual([
      'Открыть карточку',
      'Изменить',
      'Сменить ответственного',
      'Подобрать отчёты',
      '—',
      'Приостановить обслуживание',
      'Перерегистрация (новый ИНН)',
      'В архив',
      '—',
      'Удалить',
    ]);
    const remove = item(list, 'delete')!;
    expect(remove).toMatchObject({ danger: true, icon: 'trash' });
    expect(remove.disabled).toBeFalsy();
    remove.run();
    item(list, 'pick')!.run();
    expect(r.remove).toHaveBeenCalled();
    expect(r.pick).toHaveBeenCalled();
  });

  it('есть отчёты — «Удалить» бледным с причиной: только в архив', () => {
    const list = contractorMenuEntries({
      c: cp({ hasReports: true }),
      rights: ALL,
      t,
      run: run(),
      service: [],
    });
    expect(item(list, 'delete')).toMatchObject({
      disabled: true,
      reason: 'По контрагенту есть отчёты — его можно только отправить в архив',
    });
  });

  it('без прав — только «Открыть карточку»; «Назначать отчёты» даёт ответственного и подбор', () => {
    expect(
      labels(contractorMenuEntries({ c: cp(), rights: NONE, t, run: run(), service: [] })),
    ).toEqual(['Открыть карточку']);
    expect(
      labels(
        contractorMenuEntries({
          c: cp(),
          rights: { ...NONE, assign: true },
          t,
          run: run(),
          service: [],
        }),
      ),
    ).toEqual(['Открыть карточку', 'Сменить ответственного', 'Подобрать отчёты']);
  });

  it('у разового нет «Подобрать отчёты»; у архивного — только карточка и пункты обслуживания', () => {
    expect(
      labels(
        contractorMenuEntries({ c: cp({ oneoff: true }), rights: ALL, t, run: run(), service: [] }),
      ),
    ).toEqual([
      'Открыть карточку',
      'Изменить',
      'Сменить ответственного',
      '—',
      'Перерегистрация (новый ИНН)',
      '—',
      'Удалить',
    ]);
    const back: ActionEntry[] = [
      { id: 'unarchive', label: 'Вернуть из архива', icon: 'refresh', run: () => {} },
    ];
    expect(
      labels(
        contractorMenuEntries({
          c: cp({ archived: true }),
          rights: ALL,
          t,
          run: run(),
          service: back,
        }),
      ),
    ).toEqual(['Открыть карточку', '—', 'Вернуть из архива']);
  });

  it('«Действия» карточки — без «Открыть карточку» и «Подобрать отчёты» (в карточке это вкладка)', () => {
    expect(
      labels(
        contractorMenuEntries({ c: cp(), rights: ALL, t, run: run(), service: [], card: true }),
      ),
    ).toEqual([
      'Изменить',
      'Сменить ответственного',
      '—',
      'Перерегистрация (новый ИНН)',
      '—',
      'Удалить',
    ]);
  });

  it('«Перерегистрация» — с обоими правами, пока у карточки нет новой; связанную не удалить', () => {
    const list = (over: Partial<ContractorRights>, c = cp()) =>
      contractorMenuEntries({
        c,
        rights: { ...ALL, ...over },
        t,
        run: run(),
        service: SERVICE,
      });
    expect(item(list({}), 'rereg')).toMatchObject({ sub: 'Новая карточка вместо старой' });
    expect(item(list({ createCp: false }), 'rereg')).toBeUndefined();
    expect(item(list({ cpArchive: false }), 'rereg')).toBeUndefined();
    const linked = list({}, cp({ reregistered: true }));
    expect(item(linked, 'rereg')).toBeUndefined();
    expect(item(linked, 'delete')).toMatchObject({
      disabled: true,
      reason: 'Карточка связана перерегистрацией — её можно только отправить в архив',
    });
    expect(item(list({}, cp({ archived: true })), 'rereg')).toBeUndefined();
  });
});

describe('шкала обслуживания в карточке', () => {
  it('шаг нажимается, только если в меню есть его пункт; назад — «Откатить приостановку»', () => {
    expect(serviceScaleSteps(SERVICE)).toEqual({
      next: { paused: 'pause', archived: 'archive' },
      back: null,
    });
    const paused: ActionEntry[] = [
      { id: 'resume', label: 'Возобновить обслуживание', icon: 'play', run: () => {} },
      { id: 'rollback', label: 'Откатить приостановку', icon: 'history', run: () => {} },
    ];
    expect(serviceScaleSteps(paused)).toEqual({ next: { active: 'resume' }, back: 'active' });
  });

  it('недоступный пункт (нет права «Откат статусов») шага не даёт', () => {
    const locked: ActionEntry[] = [
      {
        id: 'rollback',
        label: 'Откатить приостановку',
        icon: 'history',
        disabled: true,
        reason: 'Нужно право «Откат статусов»',
        run: () => {},
      },
    ];
    expect(serviceScaleSteps(locked)).toEqual({ next: {}, back: null });
    expect(serviceScaleSteps([])).toEqual({ next: {}, back: null });
  });

  it('у архивного вперёд — «Вернуть из архива»', () => {
    const back: ActionEntry[] = [
      { id: 'unarchive', label: 'Вернуть из архива', icon: 'refresh', run: () => {} },
    ];
    expect(serviceScaleSteps(back).next).toEqual({ active: 'unarchive' });
  });
});

describe('«Разовая услуга» в меню контрагента', () => {
  const FEE: ActionEntry[] = [
    { id: 'fee-accept', label: 'Принять оплату за обслуживание', icon: 'coins', run: () => {} },
    { id: 'fee-remind', label: 'Напомнить о долге в WhatsApp', icon: 'chat', run: () => {} },
  ];

  it('как в прототипе: после «Принять оплату…», перед «Напомнить о долге…»', () => {
    const add = vi.fn();
    const projects = oneOffMenuEntries({ on: true, inScope: true, t, run: add });
    const list = contractorMenuEntries({
      c: cp(),
      rights: NONE,
      t,
      run: run(),
      service: [],
      fee: FEE,
      projects,
    });
    expect(labels(list)).toEqual([
      'Открыть карточку',
      'Принять оплату за обслуживание',
      'Разовая услуга',
      'Напомнить о долге в WhatsApp',
    ]);
    item(list, 'one-off')!.run?.();
    expect(add).toHaveBeenCalledOnce();
  });

  it('без права «Вести проекты», без «Финансовых операций» или вне своей области — пункта нет', () => {
    expect(oneOffMenuEntries({ on: false, inScope: true, t, run: () => {} })).toEqual([]);
    expect(oneOffMenuEntries({ on: true, inScope: false, t, run: () => {} })).toEqual([]);
  });

  it('у архивного контрагента пункта нет', () => {
    const projects = oneOffMenuEntries({ on: true, inScope: true, t, run: () => {} });
    const list = contractorMenuEntries({
      c: cp({ archived: true }),
      rights: NONE,
      t,
      run: run(),
      service: [],
      projects,
    });
    expect(item(list, 'one-off')).toBeUndefined();
  });
});

describe('«Новый проект» в меню контрагента (задача 2.26)', () => {
  const FEE: ActionEntry[] = [
    { id: 'fee-accept', label: 'Принять оплату за обслуживание', icon: 'coins', run: () => {} },
    { id: 'fee-remind', label: 'Напомнить о долге в WhatsApp', icon: 'chat', run: () => {} },
  ];

  it('после «Разовой услуги», перед «Напомнить о долге…»; открывает окно проекта', () => {
    const add = vi.fn();
    const projects = [
      ...oneOffMenuEntries({ on: true, inScope: true, t, run: () => {} }),
      ...newProjectMenuEntries({ on: true, inScope: true, t, run: add }),
    ];
    const list = contractorMenuEntries({
      c: cp(),
      rights: NONE,
      t,
      run: run(),
      service: [],
      fee: FEE,
      projects,
    });
    expect(labels(list)).toEqual([
      'Открыть карточку',
      'Принять оплату за обслуживание',
      'Разовая услуга',
      'Новый проект',
      'Напомнить о долге в WhatsApp',
    ]);
    item(list, 'new-project')!.run?.();
    expect(add).toHaveBeenCalledOnce();
  });

  it('без права «Вести проекты», без «Проектов контрагентов» или вне своей области — пункта нет', () => {
    expect(newProjectMenuEntries({ on: false, inScope: true, t, run: () => {} })).toEqual([]);
    expect(newProjectMenuEntries({ on: true, inScope: false, t, run: () => {} })).toEqual([]);
  });
});
