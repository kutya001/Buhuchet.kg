'use client';

import type { TaskAction, TaskActor } from '@buhuchet/domain';
import {
  Task,
  type SeriesScope,
  type TaskFormOptions,
  type TaskListRow,
  type TaskRow,
} from '@buhuchet/shared';
import {
  ConfirmDialog,
  RollbackDialog,
  useToast,
  type ActionEntry,
  type BoardValue,
} from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api, callApi } from '../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import { useMonthShut } from '../mgmt/close/month-shut';
import { useShell } from '../shell/context';
import { rollbackLabels, rollbackTitle, statusName } from '../status/status-view';
import { executorChangeBody, manualTaskMove } from './task-board';
import { SeriesScopeDialog } from './series-dialog';
import { TaskCard } from './task-card';
import {
  TaskConfirmDialog,
  TaskDoneDialog,
  TaskFailDialog,
  TaskReworkDialog,
} from './task-dialogs';
import { TaskFormDialog } from './task-form';
import type { TaskFormPreset } from './task-form-values';
import { taskFacts, taskMenuEntries } from './task-menu';
import {
  taskBoardOptionsQuery,
  taskFormOptionsQuery,
  taskQuery,
  useTasksRefresh,
} from './tasks-data';

/** Окно действия с задачей: какое и над какой (свежая карточка с сервера). */
type ActionDialog = { kind: 'done' | 'fail' | 'confirm' | 'rework'; task: Task };

interface FormData {
  task: Task | null;
  preset?: TaskFormPreset;
  options: TaskFormOptions;
}

const ROLLBACK_EFFECT = {
  on_confirm: 'task.rollback.on_confirm',
  in_progress: 'task.rollback.in_progress',
  todo: 'task.rollback.todo',
} as const;

/**
 * Действия с задачей (прототип modules/tasks.js, `taskActions`, `openTask`, `taskDlg` и окна
 * действий): в списке — кнопкой «⋯», долгим нажатием и правым кликом; в карточке — кнопкой «Действия»,
 * кнопками внизу и шагами шкалы. «Взять в работу» — сразу; «Выполнена», «Не выполнена», «Подтвердить»,
 * «На доработку», «Изменить» — окном (по свежей карточке с сервера); «Отменить задачу» — после
 * вопроса; откат — окном с причиной. Отказ сервера — уведомлением с текстом из словаря. Отчётов в
 * «Задачах» нет (решение заказчика 17.11.2026).
 */
export function useTaskActions(): {
  actions: (task: TaskListRow) => ActionEntry[];
  /** Карточка задачи (строка списка или карточка с сервера). */
  openCard: (task: TaskListRow | TaskRow) => void;
  /** Карточка задачи по номеру: ссылка «Открыть задачу» из сообщения бота (`?task=`). */
  openById: (id: string) => void;
  newTask: (preset?: TaskFormPreset) => void;
  /**
   * Перенос карточки на доске в столбец `to` столбца списка `key` (прототип `taskKanban.drop`): то же,
   * что действие в меню, — те же права и окна; нельзя — уведомление с причиной. Не сотруднику — нет.
   */
  drop: ((task: TaskListRow, key: string, to: BoardValue) => void) | undefined;
  dialogs: ReactNode;
} {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const refresh = useTasksRefresh();
  const { access, employeeId, editor } = useShell();
  const shut = useMonthShut();
  const actor: TaskActor | null = employeeId
    ? {
        employeeId,
        actingFor: editor?.subject.actingFor,
        isOwner: editor?.isOwner ?? false,
        canConfirm: access.can('tasksConfirm'),
        canRollback: access.can('rollback'),
        canCreate: access.can('tasksCreate'),
      }
    : null;
  const [card, setCard] = useState<DialogSlot<TaskRow> | null>(null);
  const [form, setForm] = useState<DialogSlot<FormData> | null>(null);
  const [dialog, setDialog] = useState<DialogSlot<ActionDialog> | null>(null);
  const [askCancel, setAskCancel] = useState<TaskRow | null>(null);
  // Отмена задачи действующей серии: «Только эту задачу» или «Эту и следующие» (прототип `taskCancelDlg`).
  const [askSeries, setAskSeries] = useState<DialogSlot<TaskRow> | null>(null);
  const [back, setBack] = useState<DialogSlot<{ task: Task; to: string }> | null>(null);
  const [backBusy, setBackBusy] = useState(false);
  const [backError, setBackError] = useState<string | undefined>();
  // Задачи, по которым запрос ещё идёт: повторное нажатие не шлёт второй запрос.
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
  /** Свежая карточка и значения формы — до открытия окна: поля сразу на месте. */
  const load = async <T,>(key: string, fetch: () => Promise<T>): Promise<T | null> => {
    try {
      return await once(key, fetch);
    } catch (e) {
      toast(failText(e), { bad: true });
      return null;
    }
  };
  const fresh = (id: string) => client.fetchQuery({ ...taskQuery(id), staleTime: 0 });

  /** После действия: новая карточка — в окно, списки и счётчики — перечитать. */
  const applied = (task: Task) => {
    client.setQueryData(taskQuery(task.id).queryKey, task);
    refresh();
  };

  const simple = async (task: TaskRow, action: 'start' | 'cancel', scope: SeriesScope = 'one') => {
    const res = await once(task.id, () =>
      callApi(() =>
        action === 'start'
          ? api.api.tasks[':id'].start.$post({ param: { id: task.id } })
          : api.api.tasks[':id'].cancel.$post({ param: { id: task.id }, query: { scope } }),
      ),
    );
    if (!res) return;
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    const next = Task.safeParse(res.data);
    if (next.success) client.setQueryData(taskQuery(task.id).queryKey, next.data);
    toast(
      t(
        action === 'start'
          ? 'task.started'
          : scope === 'next'
            ? 'task.series.toast.cancelled_all'
            : 'task.cancelled.toast',
      ),
      { icon: action === 'start' ? 'clock' : 'ban' },
    );
  };

  /** «Отменить задачу»: у задачи действующей серии — вопрос «эту / эту и следующие» по свежей карточке. */
  const askCancelOf = async (task: TaskRow) => {
    if (!task.repeat) return setAskCancel(task);
    const full = await load(task.id, () => fresh(task.id));
    if (!full) return;
    if (full.series?.state === 'active') setAskSeries(openSlot<TaskRow>(full));
    else setAskCancel(full);
  };

  const openDialog = async (task: TaskRow, kind: ActionDialog['kind']) => {
    const full = await load(task.id, () => fresh(task.id));
    if (full) setDialog(openSlot({ kind, task: full }));
  };

  const edit = async (task: TaskRow) => {
    const data = await load(task.id, () =>
      Promise.all([fresh(task.id), client.fetchQuery(taskFormOptionsQuery)]),
    );
    if (data) setForm(openSlot<FormData>({ task: data[0], options: data[1] }));
  };

  const newTask = async (preset?: TaskFormPreset) => {
    const options = await load('new', () => client.fetchQuery(taskFormOptionsQuery));
    if (options)
      setForm(openSlot<FormData>({ task: null, ...(preset ? { preset } : {}), options }));
  };

  const run: Record<'open' | TaskAction, (task: TaskRow) => void> = {
    open: (task) => setCard(openSlot(task)),
    start: (task) => void simple(task, 'start'),
    done: (task) => void openDialog(task, 'done'),
    fail: (task) => void openDialog(task, 'fail'),
    confirm: (task) => void openDialog(task, 'confirm'),
    rework: (task) => void openDialog(task, 'rework'),
    edit: (task) => void edit(task),
    cancel: (task) => void askCancelOf(task),
  };
  const manualActions = actor ? taskMenuEntries({ actor, t, run, shut }) : () => [];
  const cardActions = actor ? taskMenuEntries({ actor, t, run, card: true, shut }) : () => [];

  const actions = (task: TaskListRow) => manualActions(task);
  const openCard = (task: TaskListRow | TaskRow) => run.open(task);

  /** Смена исполнителя переносом на доске: «Изменить» по свежей карточке, меняется только исполнитель. */
  const changeExecutor = async (task: TaskRow, employeeId: string, name: string) => {
    const full = await load(task.id, () => fresh(task.id));
    if (!full) return;
    const res = await once(task.id, () =>
      callApi(() =>
        api.api.tasks[':id'].$patch({
          param: { id: task.id },
          json: executorChangeBody(full, employeeId),
        }),
      ),
    );
    if (!res) return;
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    const next = Task.safeParse(res.data);
    if (next.success) client.setQueryData(taskQuery(task.id).queryKey, next.data);
    toast(t('task.board.exec_done', { name }), { icon: 'user' });
  };

  const drop = (task: TaskListRow, key: string, to: BoardValue) => {
    const bad = (text: string) => toast(text, { bad: true });
    if (!actor) return;
    const closed = shut('task', task.dueDate);
    if (closed) return bad(closed);
    // Список действующих сотрудников доска уже запросила (тому, кто видит задачи всех); пуст — не знаем.
    const known = client.getQueryData(taskBoardOptionsQuery.queryKey)?.executors ?? [];
    const active = known.length ? known.map((e) => e.id) : undefined;
    const move = manualTaskMove(taskFacts(task), actor, key, to.key, active);
    if (move.kind === 'action') return run[move.action](task);
    if (move.kind === 'executor') return void changeExecutor(task, move.employeeId, to.label);
    if (move.kind === 'refusal') return bad(t(`err.${move.code}`));
    bad(t(move.key, { from: statusName(t, 'task', task.status), to: to.label }));
  };

  const rollback = async (reason: string) => {
    if (!back) return;
    const { task, to } = back.data;
    setBackBusy(true);
    const res = await callApi(() =>
      api.api.tasks[':id'].rollback.$post({ param: { id: task.id }, json: { to, reason } }),
    );
    setBackBusy(false);
    if (!res.ok) return setBackError(errorText(res.error));
    const next = Task.safeParse(res.data);
    if (next.success) applied(next.data);
    else refresh();
    setBack(closeSlot);
    toast(t('status.rollback_done'), { icon: 'history' });
  };

  const dialogProps = (d: DialogSlot<ActionDialog>) => ({
    key: `${d.data.kind}-${d.n}`,
    task: d.data.task,
    open: d.open,
    onClose: () => setDialog(closeSlot),
    onDone: applied,
  });

  const openById = async (id: string) => {
    const full = await load(id, () => fresh(id));
    if (full) setCard(openSlot<TaskRow>(full));
  };

  const dialogs = (
    <>
      {card ? (
        <TaskCard
          key={`card-${card.n}`}
          id={card.data.id}
          initial={card.data}
          open={card.open}
          onClose={() => setCard(closeSlot)}
          actor={actor}
          closed={shut('task', card.data.dueDate)}
          actions={cardActions}
          onAction={(action, task) => run[action](task)}
          onRollback={(task, to) => {
            setBackError(undefined);
            setBack(openSlot({ task, to }));
          }}
          onOpenTask={(id) => void openById(id)}
        />
      ) : null}
      {form && employeeId ? (
        <TaskFormDialog
          key={`form-${form.n}`}
          task={form.data.task}
          {...(form.data.preset ? { preset: form.data.preset } : {})}
          options={form.data.options}
          employeeId={employeeId}
          open={form.open}
          onClose={() => setForm(closeSlot)}
          onDone={applied}
        />
      ) : null}
      {dialog?.data.kind === 'done' ? (
        <TaskDoneDialog {...dialogProps(dialog)} filesOn={dialog.data.task.filesOn} />
      ) : null}
      {dialog?.data.kind === 'fail' ? <TaskFailDialog {...dialogProps(dialog)} /> : null}
      {dialog?.data.kind === 'rework' ? <TaskReworkDialog {...dialogProps(dialog)} /> : null}
      {dialog?.data.kind === 'confirm' ? (
        <TaskConfirmDialog
          {...dialogProps(dialog)}
          employeeId={employeeId}
          filesOn={dialog.data.task.filesOn}
        />
      ) : null}
      <ConfirmDialog
        open={askCancel !== null}
        onClose={() => setAskCancel(null)}
        title={t('task.cancel.title')}
        text={t('task.cancel.text', { title: askCancel?.title ?? '' })}
        ok={t('task.action.cancel')}
        cancel={t('task.cancel.keep')}
        danger
        onConfirm={() => askCancel && void simple(askCancel, 'cancel')}
      />
      {askSeries ? (
        <SeriesScopeDialog
          key={`series-cancel-${askSeries.n}`}
          open={askSeries.open}
          onClose={() => setAskSeries(closeSlot)}
          title={t('task.series.ask.cancel')}
          ok={t('task.action.cancel')}
          danger
          onPick={(scope) => void simple(askSeries.data, 'cancel', scope)}
        />
      ) : null}
      {back ? (
        <RollbackDialog
          key={`back-${back.n}`}
          open={back.open}
          onClose={() => setBack(closeSlot)}
          title={rollbackTitle(t, 'task', back.data.task.status, back.data.to)}
          sub={back.data.task.title}
          consequences={t(
            ROLLBACK_EFFECT[back.data.to as keyof typeof ROLLBACK_EFFECT] ??
              'status.rollback_effect.task',
          )}
          busy={backBusy}
          error={backError}
          labels={rollbackLabels(t)}
          onConfirm={(reason) => void rollback(reason)}
        />
      ) : null}
    </>
  );

  return {
    actions,
    openCard,
    openById: (id) => void openById(id),
    newTask: (preset) => void newTask(preset),
    drop: actor ? drop : undefined,
    dialogs,
  };
}
