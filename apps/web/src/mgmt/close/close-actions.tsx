'use client';

import { formatSomWithUnit, monthLabel } from '@buhuchet/domain';
import { ClosingCreated, type ClosingMoveForm, type ClosingRow } from '@buhuchet/shared';
import { ConfirmDialog, useToast, type ActionEntry } from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { useErrorText, useFailText, useT } from '../../l10n/provider';
import { useListExport } from '../../lists/export';
import { useShell } from '../../shell/context';
import { ClosingCardDialog } from './close-card';
import {
  acceptClosing,
  closeMonth,
  closingCardQuery,
  closingMoveQuery,
  createClosing,
  deleteClosing,
  useClosingRefresh,
} from './close-data';
import { HistoryDialog, MoveDialog, ReasonDialog } from './close-dialogs';
import { conditionTitle, low, monthCap } from './close-texts';

type Doc = Pick<
  ClosingRow,
  'id' | 'month' | 'version' | 'status' | 'later' | 'progress' | 'figures'
>;
type Section = ClosingRow['open'][number];
type ReasonFor = { doc: Doc; section: Section | null };
type Ask = { kind: 'close' | 'accept' | 'delete'; d: Doc; warn: string };

/** Действия с документом закрытия (прототип v229 `mcActs`, `mcNew`, `mcCloseAsk`, `mcAccept`): меню строки и документа. */
export function useClosingActions(): {
  actions: (d: Doc) => ActionEntry[];
  openDoc: (id: string) => void;
  create: () => void;
  dialogs: ReactNode;
} {
  const t = useT();
  const toast = useToast();
  const failText = useFailText();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useClosingRefresh();
  const { access, editor } = useShell();
  const canClose = access.can('maClose');
  const isOwner = editor?.isOwner ?? false;
  const [doc, setDoc] = useState<DialogSlot<string> | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [reason, setReason] = useState<DialogSlot<ReasonFor> | null>(null);
  const [move, setMove] = useState<DialogSlot<{ id: string; form: ClosingMoveForm }> | null>(null);
  const [history, setHistory] = useState<DialogSlot<Doc> | null>(null);
  const fileId = useRef('');
  const exporter = useListExport(
    useCallback(
      () => api.api.mgmt.closings[':id'].export.$get({ param: { id: fileId.current } }),
      [],
    ),
  );
  const pending = useRef(false);

  const openDoc = (id: string) => setDoc(openSlot(id));

  const create = async () => {
    if (pending.current) return;
    pending.current = true;
    const res = await createClosing();
    pending.current = false;
    if (!res.ok) return void toast(errorText(res.error), { bad: true });
    refresh();
    openDoc(ClosingCreated.parse(res.data).id);
  };

  /** Вопрос «Закрыть декабрь 2026?» — по свежему документу: прибыль и предупреждения. */
  const askClose = async (d: Doc) => {
    try {
      const fresh = await client.fetchQuery(closingCardQuery(d.id));
      const warn = fresh.conditions
        .filter((c) => c.warning && !c.ok)
        .map((c) => low(conditionTitle(t, c)))
        .join('; ');
      setAsk({ kind: 'close', d: fresh, warn });
    } catch (e) {
      toast(failText(e), { bad: true });
    }
  };

  const startMove = async ({ id }: { id: string }) => {
    try {
      const form = await client.fetchQuery(closingMoveQuery(id));
      if (!form.tasks.length) return void toast(t('mac.move.empty'), { icon: 'ok' });
      setMove(openSlot({ id, form }));
    } catch (e) {
      toast(failText(e), { bad: true });
    }
  };

  const confirm = async ({ kind, d }: Ask) => {
    const send = { close: closeMonth, accept: acceptClosing, delete: deleteClosing }[kind];
    const res = await send(d.id, d.version);
    if (res.ok && kind === 'delete') setDoc(closeSlot);
    refresh();
    if (!res.ok) return void toast(errorText(res.error), { icon: 'lock', bad: true });
    if (kind === 'close') toast(t('mac.closed', { month: monthCap(d.month) }), { icon: 'lock' });
    else toast(t(kind === 'accept' ? 'mac.accepted' : 'mac.deleted'), { icon: 'ok' });
  };

  const entries = (d: Doc, inDoc: boolean): ActionEntry[] => {
    const closed = d.status === 'closed';
    const list: (ActionEntry | false)[] = [
      !inDoc && {
        id: 'open',
        label: t('mac.open_doc'),
        icon: 'file',
        run: () => openDoc(d.id),
      },
      !inDoc &&
        !closed &&
        canClose && {
          id: 'close',
          label: t('mac.close'),
          icon: 'lock',
          disabled: !d.progress.ready,
          reason: d.progress.ready ? undefined : t('mac.close_off_list'),
          run: () => void askClose(d),
        },
      !closed &&
        canClose &&
        d.figures.tasksLeft > 0 && {
          id: 'move',
          label: t('mac.move'),
          icon: 'calendar',
          run: () => void startMove(d),
        },
      access.can('export') && {
        id: 'excel',
        label: t('mac.excel'),
        icon: 'download',
        run: () => {
          fileId.current = d.id;
          void exporter.run();
        },
      },
      {
        id: 'history',
        label: t('mac.history'),
        icon: 'history',
        run: () => setHistory(openSlot(d)),
      },
      closed && {
        id: 'reopen',
        label: t('mac.reopen'),
        icon: 'edit',
        disabled: !isOwner || !!d.later,
        reason: !isOwner
          ? t('mac.reopen_owner')
          : d.later
            ? t('mac.reopen_later', { month: monthLabel(d.later) })
            : undefined,
        run: () => setReason(openSlot<ReasonFor>({ doc: d, section: null })),
      },
      d.status === 'draft' &&
        canClose && {
          id: 'delete',
          label: t('mac.delete'),
          icon: 'trash',
          danger: true,
          run: () => setAsk({ kind: 'delete', d, warn: '' }),
        },
    ];
    return list.filter((x): x is ActionEntry => !!x);
  };

  const month = ask ? monthLabel(ask.d.month) : '';
  const question =
    ask &&
    {
      close: {
        title: t('mac.ask_title', { month }),
        text: [
          t('mac.ask_text', { net: formatSomWithUnit(ask.d.figures.net) }),
          ask.warn ? t('mac.ask_warn', { text: ask.warn }) : '',
        ]
          .filter(Boolean)
          .join(' '),
        ok: t('mac.close'),
      },
      accept: {
        title: t('mac.accept_title'),
        text: t('mac.accept_text', { month }),
        ok: t('mac.accept_ok'),
      },
      delete: {
        title: t('mac.delete_title', { month }),
        text: t('mac.delete_text'),
        ok: t('mac.delete_ok'),
      },
    }[ask.kind];

  const dialogs = (
    <>
      {doc ? (
        <ClosingCardDialog
          key={`closing-${doc.n}`}
          id={doc.data}
          open={doc.open}
          onClose={() => setDoc(closeSlot)}
          actions={{
            menu: entries,
            close: (d) => void askClose(d),
            reopen: (d) => setReason(openSlot<ReasonFor>({ doc: d, section: null })),
            access: (d, section) => setReason(openSlot<ReasonFor>({ doc: d, section })),
            accept: (d) => setAsk({ kind: 'accept', d, warn: '' }),
            move: (d) => void startMove(d),
            openDoc,
          }}
        />
      ) : null}
      <ConfirmDialog
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={question?.title ?? ''}
        text={question?.text ?? ''}
        ok={question?.ok}
        danger={ask?.kind === 'delete'}
        onConfirm={() => ask && void confirm(ask)}
      />
      {reason ? (
        <ReasonDialog
          key={`reason-${reason.n}`}
          open={reason.open}
          onClose={() => setReason(closeSlot)}
          onDone={refresh}
          doc={reason.data.doc}
          section={reason.data.section}
        />
      ) : null}
      {move ? (
        <MoveDialog
          key={`move-${move.n}`}
          open={move.open}
          onClose={() => setMove(closeSlot)}
          onDone={refresh}
          id={move.data.id}
          form={move.data.form}
        />
      ) : null}
      {history ? (
        <HistoryDialog
          key={`history-${history.n}`}
          open={history.open}
          onClose={() => setHistory(closeSlot)}
          doc={history.data}
        />
      ) : null}
    </>
  );

  return { actions: (d) => entries(d, false), openDoc, create: () => void create(), dialogs };
}
