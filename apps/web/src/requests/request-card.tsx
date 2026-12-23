'use client';

import {
  REQUEST_FORM_FIELDS,
  REQUEST_LIMITS,
  formatDateRu,
  isIsoDate,
  requestAdds,
  requestScale,
  type AdminValueDict,
  type RequestDictForm,
  type RequestStatus,
  type UiTextKey,
} from '@buhuchet/domain';
import { AdminRequestCard, RequestCard, type RequestFeedItem } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  ConfirmDialog,
  Field,
  Icon,
  inputClass,
  KeyValues,
  Modal,
  Note,
  StatusPill,
  useToast,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ApiResult } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { BenefitDialog } from '../platform-dicts/benefit-dialog';
import { GkedDialog } from '../platform-dicts/gked-dialog';
import { usePdictsRefresh } from '../platform-dicts/pdicts-data';
import { TypeDialog } from '../platform-dicts/type-dialog';
import { ValueDialog } from '../platform-dicts/value-dialog';
import {
  REQUEST_KIND_ICON,
  RequestStatusPill,
  requestDate,
  requestDictText,
  requestMoment,
} from './request-look';
import { DayEditDialog } from '../prod-cal/prod-cal-edit';
import { prodCalStateQuery } from '../prod-cal/prod-cal-data';
import {
  adminRequestCardQuery,
  markRequestRead,
  putRequestCard,
  refreshRequests,
  requestCalls,
  requestCardQuery,
} from './requests-data';
import {
  ShotsField,
  ShotsView,
  useShotDrafts,
  useShotUpload,
  type ShotDrafts,
} from './request-shots';

/*
 * Карточка запроса (доработки 28.11.2026: запросы пользователей, блок 4, п. 2; блок 5, п. 3; блок 6,
 * п. 4; прототип v169 `reqCard`): шаги статуса, «Что отправлено», «Переписка и история» и поле ответа.
 * Организация пишет администратору и отзывает «Новый»; Админка берёт в работу, отвечает, спрашивает
 * автора, пишет заметки, закрывает и добавляет значение в справочник платформы.
 */

type AnyCard = RequestCard | AdminRequestCard;

const OPEN: readonly RequestStatus[] = ['new', 'in_work'];

/** Шаги «Новый → В работе → Решён (Добавлено)»; отклонённый и отозванный — только метка (прототип `reqSteps`). */
export function RequestSteps({ t, card }: { t: Translate; card: AnyCard }) {
  if (card.status === 'rejected' || card.status === 'withdrawn') {
    return (
      <div data-rq-steps="" className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <RequestStatusPill t={t} shown={card.shown} />
      </div>
    );
  }
  const steps: readonly RequestStatus[] = requestScale(card.kind, card.formId);
  const at = card.status === 'new' ? 0 : card.status === 'in_work' ? 1 : 2;
  return (
    <div
      data-rq-steps=""
      aria-label={t('rq.card.steps', { status: t(`rq.st.${card.shown}`) })}
      className="flex flex-wrap items-center gap-x-2 gap-y-1.5"
    >
      {steps.map((s, j) => (
        <span key={s} className="inline-flex items-center gap-2">
          {j > 0 ? (
            <span aria-hidden="true" className="text-faint">
              →
            </span>
          ) : null}
          <span
            data-rq-step={s}
            data-cur={j === at ? '' : undefined}
            className={`inline-flex items-center gap-1.5 text-[13px] ${j < at ? 'font-[550] text-ok' : j === at ? 'font-bold text-ink' : 'font-[550] text-muted'}`}
          >
            <b
              className={`inline-grid h-[22px] w-[22px] place-items-center rounded-full border-[1.5px] text-[11.5px] ${j === at ? 'border-accent bg-accent text-on-accent' : 'border-current'}`}
            >
              {j < at ? <Icon name="check" size="sm" /> : j + 1}
            </b>
            {t(`rq.st.${s}`)}
          </span>
        </span>
      ))}
      {card.wait && card.status === 'in_work' ? (
        <StatusPill tone="orange" icon="msg" label={t(`rq.st.${card.shown}`)} size="sm" />
      ) : null}
    </div>
  );
}

/** Подпись поля формы: поле справочника формы, иначе общее («Вопрос», «Что случилось», «Справочник»). */
function sentLabel(t: Translate, formId: RequestDictForm | null, key: string): string {
  if (formId && REQUEST_FORM_FIELDS[formId].some((f) => f.key === key)) {
    const k = `rq.f.${formId}.${key}` as UiTextKey;
    const text = t(k);
    if (text !== k) return text;
  }
  const k = `rq.fl.${key}` as UiTextKey;
  const text = t(k);
  return text === k ? key : text;
}

const pre = (text: string) => (
  <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</span>
);

/** «Что отправлено» (прототип `reqSentHtml`): поля формы, справочник, «Где» и «Запись» у «Добавлено». */
export function RequestSentBox({
  t,
  card,
  admin,
}: {
  t: Translate;
  card: AnyCard;
  admin: boolean;
}) {
  const items: KeyValueItem[] = Object.entries(card.form)
    .filter(([, v]) => v)
    .map(([k, v]) => ({
      id: k,
      label: sentLabel(t, card.formId, k),
      value: pre(isIsoDate(v) ? formatDateRu(v) : v),
      wide: true,
    }));
  if (card.kind === 'dict' && card.formId && !card.form.dict) {
    items.unshift({
      id: 'dict-title',
      label: t('rq.fl.dict'),
      value: requestDictText(t, { formId: card.formId, dict: '' }),
    });
  }
  if (card.where) {
    const w = card.where;
    items.push({
      id: 'where',
      label: t('rq.col.where'),
      wide: true,
      value: (
        <span data-rq-where="">
          {w.path}
          {admin || card.kind === 'bug' ? (
            <span className="mt-0.5 block text-[12px] text-faint">
              {[w.hash, w.ver, w.br, w.scr, w.at].join(' · ')}
            </span>
          ) : null}
        </span>
      ),
    });
  }
  if (card.addedLink) {
    items.push({
      id: 'link',
      label: t('rq.card.link'),
      wide: true,
      value: (
        <span data-rq-link="" className="inline-flex items-center gap-1.5">
          <Icon name="check" size="sm" className="text-ok" />
          {`${card.addedLink.dict}: ${card.addedLink.name}`}
        </span>
      ),
    });
  }
  return (
    <Box title={t('rq.card.sent')}>
      {items.length ? <KeyValues items={items} columns={2} /> : null}
      <ShotsView
        side={admin ? 'admin' : 'org'}
        requestId={card.id}
        shots={card.shots.filter((x) => x.n === null)}
      />
    </Box>
  );
}

type FeedEntry =
  | { k: 'item'; at: string; item: RequestFeedItem }
  | { k: 'note'; at: string; id: string; author: string | null; text: string };

/** Лента: «Запрос отправлен», сообщения и смены статуса; у Админки — и заметки по времени (`reqFeedHtml`). */
export function RequestFeed({
  t,
  card,
  notes = [],
  admin = false,
}: {
  t: Translate;
  card: AnyCard;
  notes?: AdminRequestCard['notes'];
  admin?: boolean;
}) {
  const ref = useRef<HTMLOListElement>(null);
  const entries: FeedEntry[] = [
    ...card.feed.map((item) => ({ k: 'item' as const, at: item.at, item })),
    ...notes.map((n) => ({ k: 'note' as const, ...n })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const size = entries.length;
  // Новое сообщение — лента прокручивается к нему (прототип: `fd.scrollTop = fd.scrollHeight`).
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [size]);
  const who = (byAdmin: boolean, author: string | null) =>
    byAdmin ? t('rq.admin') : (author ?? '');
  const event = (icon: 'send' | 'history', text: string, key: string) => (
    <li key={key} data-rq-ev="" className="px-1 py-0.5 text-[12.5px] text-muted">
      <span className="inline-flex flex-wrap items-baseline gap-1.5">
        <Icon name={icon} size="sm" />
        {text}
      </span>
    </li>
  );
  const bubble = (
    key: string,
    o: {
      mine: boolean;
      note: boolean;
      author: string;
      at: string;
      pill: ReactNode;
      text: string;
      kind: string;
      n?: number;
    },
  ) => (
    <li
      key={key}
      data-rq-msg={o.kind}
      className={`max-w-[88%] rounded-[10px] border border-line px-[11px] py-2 max-md:max-w-full ${o.note ? 'self-start border-dashed bg-transparent' : o.mine ? 'self-end bg-info-bg' : 'self-start bg-raised'}`}
    >
      <div className="mb-[3px] flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
        <b>{o.author}</b>
        {o.pill}
        <span className="ml-auto text-faint">{requestMoment(o.at)}</span>
      </div>
      {o.text ? <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{o.text}</div> : null}
      {o.n ? (
        <ShotsView
          side={admin ? 'admin' : 'org'}
          requestId={card.id}
          shots={card.shots.filter((x) => x.n === o.n)}
        />
      ) : null}
    </li>
  );
  return (
    <ol
      ref={ref}
      data-rq-feed=""
      className="m-0 flex max-h-[46vh] list-none flex-col gap-2 overflow-auto p-0 max-md:max-h-none"
    >
      {event(
        'send',
        t('rq.card.first', { who: card.createdByName ?? '', at: requestMoment(card.createdAt) }),
        'first',
      )}
      {entries.map((e) => {
        if (e.k === 'note') {
          return bubble(`note-${e.id}`, {
            mine: false,
            note: true,
            kind: 'note',
            author: e.author ?? t('rq.admin'),
            at: e.at,
            text: e.text,
            pill: <StatusPill tone="purple" icon="lock" label={t('rq.card.note')} size="sm" />,
          });
        }
        const x = e.item;
        if (x.kind === 'st') {
          const parts = [
            `${t('rq.card.status', { from: x.from ? t(`rq.st.${x.from}`) : '', to: x.to ? t(`rq.st.${x.to}`) : '' })}${x.why ? ` ${t('rq.card.why', { why: x.why })}` : ''}`,
            who(x.byAdmin, x.author),
            requestMoment(x.at),
          ].filter(Boolean);
          return event('history', parts.join(' · '), `st-${x.n}`);
        }
        return bubble(`m-${x.n}`, {
          mine: !x.byAdmin,
          note: false,
          kind: x.kind,
          n: x.n,
          author: who(x.byAdmin, x.author),
          at: x.at,
          text: x.text,
          pill:
            x.kind === 'ask' ? (
              <StatusPill tone="orange" icon="msg" label={t('rq.card.ask')} size="sm" />
            ) : null,
        });
      })}
    </ol>
  );
}

/** Поле ответа с кнопками; ошибка — под полем (прототип `.rq-comp`). */
function Compose({
  title,
  placeholder,
  draft,
  setDraft,
  error,
  buttons,
  shots,
}: {
  title: string;
  placeholder: string;
  draft: string;
  setDraft: (v: string) => void;
  error: string;
  buttons: ReactNode;
  shots: ShotDrafts;
}) {
  const id = useId();
  return (
    <Box title={title}>
      <div data-rq-compose="" onPaste={shots.onPaste}>
        <Field id={`${id}-m`} label={title} error={error || undefined} full>
          {(p) => (
            <textarea
              {...p}
              aria-label={title}
              className={`${inputClass({ multiline: true })} min-h-[72px]`}
              maxLength={REQUEST_LIMITS.text}
              placeholder={placeholder}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          )}
        </Field>
        <div className="mt-2">
          <ShotsField shots={shots} id={`${id}-shots`} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">{buttons}</div>
      </div>
    </Box>
  );
}

function useCardAct<C extends AnyCard>(parse: (v: unknown) => C) {
  const client = useQueryClient();
  const errorText = useErrorText();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  /** Ошибка — текстом (для поля) или уведомлением; удача — карточка в кэш. */
  return {
    busy,
    run: async (
      send: () => Promise<ApiResult<unknown>>,
      done: (card: C) => void | Promise<void>,
      onError?: (text: string) => void,
    ) => {
      if (busy) return;
      setBusy(true);
      try {
        const res = await send();
        if (!res.ok) {
          const text = errorText(res.error);
          if (onError) onError(text);
          else toast(text, { icon: 'alert', bad: true });
          if (res.status === 404 || res.status === 409) refreshRequests(client);
          return;
        }
        const card = parse(res.data);
        putRequestCard(client, card);
        // Снимки сообщения уходят в `done`: пока они идут, кнопки заняты.
        await done(card);
      } finally {
        setBusy(false);
      }
    },
  };
}

/** Номер последнего своего сообщения в ленте — к нему прикладываются снимки, отправленные следом. */
const lastOwnMessage = (card: AnyCard, byAdmin: boolean) =>
  Math.max(0, ...card.feed.filter((x) => x.kind !== 'st' && x.byAdmin === byAdmin).map((x) => x.n));

/** Окно карточки: загрузка, отказ («Не удалось открыть запрос») и само окно. */
function CardShell<C extends AnyCard>({
  query,
  open,
  onClose,
  render,
}: {
  query: { data: C | undefined; isError: boolean };
  open: boolean;
  onClose: () => void;
  render: (card: C) => { sub: ReactNode; body: ReactNode; footer: ReactNode; dirty: boolean };
}) {
  const t = useT();
  const toast = useToast();
  const failed = query.isError && !query.data;
  useEffect(() => {
    if (!failed) return;
    toast(t('rq.card.load_error'), { icon: 'alert', bad: true });
    onClose();
  }, [failed, onClose, t, toast]);
  const card = query.data;
  if (!card) return null;
  const view = render(card);
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="mid"
      dirty={view.dirty}
      title={t('rq.card.title', { no: card.no, topic: card.topic || t(`rq.kind.${card.kind}`) })}
      sub={view.sub}
      footer={
        <>
          {view.footer}
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('rq.card.close')}
          </button>
        </>
      }
    >
      <div data-rq-card={card.no} className="flex flex-col gap-3">
        <RequestSteps t={t} card={card} />
        {view.body}
      </div>
    </Modal>
  );
}

function subLine(t: Translate, card: AnyCard, extra: string[]): ReactNode {
  const dict =
    card.kind === 'dict'
      ? requestDictText(t, { formId: card.formId, dict: card.form.dict ?? '' })
      : '';
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Icon name={REQUEST_KIND_ICON[card.kind]} size="sm" />
      {[
        t(`rq.kind.${card.kind}`),
        dict,
        ...extra,
        card.createdByName ?? '',
        requestDate(card.createdAt),
      ]
        .filter(Boolean)
        .join(' · ')}
    </span>
  );
}

/** Карточка глазами организации: «Написать», «Отозвать запрос» у своего «Нового». */
export function OrgRequestCard({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const query = useQuery(requestCardQuery(id));
  const act = useCardAct((v) => RequestCard.parse(v));
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const shots = useShotDrafts();
  const upload = useShotUpload();
  const mine = query.data?.mine ?? false;
  // Автор открыл карточку — ответы прочитаны, число у кнопки гаснет (прототип `seen`).
  const feedSize = query.data?.feed.length ?? 0;
  // Отметка не прошла (нет связи) — число у кнопки остаётся, как на сервере: отметится при следующем
  // открытии; ошибка не уходит необработанной (аудит 06.12.2026, Н-33).
  useEffect(() => {
    if (!mine) return;
    markRequestRead(id).then(
      () => refreshRequests(client),
      () => undefined,
    );
  }, [mine, id, feedSize, client]);

  const send = (card: RequestCard) => {
    const text = draft.trim();
    const list = shots.list;
    // Сообщение может быть из одних снимков (прототип `reqSay`).
    if (!text && !list.length) return setError(t('rq.err.text'));
    void act.run(
      () => requestCalls.message(card.id, text, list.length),
      async (fresh) => {
        setDraft('');
        setError('');
        const sent = list.length
          ? await upload('org', card.id, lastOwnMessage(fresh, false), list)
          : null;
        shots.clear();
        if (sent?.card) putRequestCard(client, RequestCard.parse(sent.card));
        toast(t('rq.msg_sent'), { icon: 'send' });
        for (const f of sent?.failed ?? []) toast(f, { icon: 'alert', bad: true });
      },
      setError,
    );
  };

  return (
    <>
      <CardShell
        query={query}
        open={open}
        onClose={onClose}
        render={(card) => ({
          dirty: draft.trim() !== '' || shots.list.length > 0,
          sub: subLine(t, card, []),
          body: (
            <>
              <RequestSentBox t={t} card={card} admin={false} />
              <Box title={t('rq.card.feed')}>
                <RequestFeed t={t} card={card} />
              </Box>
              {card.reply === 'closed' ? (
                <Note icon="lock">
                  {t(
                    card.status === 'withdrawn'
                      ? 'rq.card.closed_withdrawn'
                      : 'rq.card.closed_late',
                  )}
                </Note>
              ) : (
                <Compose
                  title={t('rq.card.write')}
                  placeholder={t(card.reply === 'reopen' ? 'rq.card.ph.closed' : 'rq.card.ph.open')}
                  shots={shots}
                  draft={draft}
                  setDraft={(v) => {
                    setDraft(v);
                    if (error) setError('');
                  }}
                  error={error}
                  buttons={
                    <>
                      <div className="flex-1" />
                      <button
                        type="button"
                        data-rq-send=""
                        className={buttonClass('cta')}
                        disabled={act.busy}
                        onClick={() => send(card)}
                      >
                        <Icon name="send" size="sm" />
                        {t('rq.card.send')}
                      </button>
                    </>
                  }
                />
              )}
            </>
          ),
          footer: card.canWithdraw ? (
            <button
              type="button"
              data-rq-withdraw=""
              className={buttonClass('dangerOutline')}
              onClick={() => setConfirm(true)}
            >
              <Icon name="x" size="sm" />
              {t('rq.card.withdraw')}
            </button>
          ) : null,
        })}
      />
      {query.data ? (
        <ConfirmDialog
          open={confirm}
          onClose={() => setConfirm(false)}
          title={t('rq.wd.title')}
          text={t('rq.wd.text', { no: query.data.no })}
          ok={t('rq.wd.ok')}
          danger
          onConfirm={() => {
            setConfirm(false);
            const no = query.data?.no ?? 0;
            void act.run(
              () => requestCalls.withdraw(id),
              () => toast(t('rq.withdrawn', { no }), { icon: 'check' }),
            );
          }}
        />
      ) : null}
    </>
  );
}

/** Окно «Добавить в справочник» по форме запроса (прототип `REQ_ADD`); налогов, отчётов витрины и «Другое» нет. */
const ADD_VALUE_DICT: Partial<Record<RequestDictForm, AdminValueDict>> = {
  base: 'bases',
  ugns: 'ugns',
  organ: 'organs',
  bank: 'banks',
  cat: 'cats',
  reason: 'reasons',
};
const ADD_FORMS: readonly RequestDictForm[] = [
  'type',
  'ben',
  'gked',
  ...(Object.keys(ADD_VALUE_DICT) as RequestDictForm[]),
];

export type CloseTo = 'solved' | 'added' | 'rejected';

/** «Решён», «Добавлено», «Отклонить» (прототип `reqCloseDlg`): ответ по желанию, причина — обязательна. */
export function CloseDialog({
  card,
  to,
  open,
  onClose,
}: {
  card: AdminRequestCard;
  to: CloseTo;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const id = useId();
  const act = useCardAct((v) => AdminRequestCard.parse(v));
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const reject = to === 'rejected';
  const submit = () => {
    const value = text.trim();
    if (reject && !value) return setError(t('rq.err.reason'));
    void act.run(
      () => requestCalls.close(card.id, { to, text: value, link: null }),
      () => {
        onClose();
        toast(
          reject
            ? t('rq.rejected', { no: card.no })
            : t('rq.closed_as', { no: card.no, status: t(`rq.st.${to}`) }),
          { icon: 'check' },
        );
      },
      setError,
    );
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="narrow"
      dirty={text.trim() !== ''}
      title={t(`rq.close.title.${to}`)}
      sub={t('rq.close.sub', { no: card.no, org: card.orgName, topic: card.topic })}
      footer={
        <>
          <div className="flex-1" />
          <button
            type="button"
            data-window-cancel=""
            className={buttonClass('ghost')}
            onClick={onClose}
          >
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-rq-close-ok={to}
            className={buttonClass(reject ? 'danger' : 'cta')}
            disabled={act.busy}
            onClick={submit}
          >
            {t(`rq.close.ok.${to}`)}
          </button>
        </>
      }
    >
      <Field
        id={`${id}-t`}
        label={t(reject ? 'rq.close.reason' : 'rq.close.answer')}
        required={reject}
        hint={t(reject ? 'rq.close.reason_hint' : 'rq.close.answer_hint')}
        error={error || undefined}
        full
      >
        {(p) => (
          <textarea
            {...p}
            className={`${inputClass({ multiline: true })} min-h-20`}
            maxLength={REQUEST_LIMITS.text}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError('');
            }}
          />
        )}
      </Field>
    </Modal>
  );
}

/** Окно справочника платформы, заполненное из формы; сохранили — запрос «Добавлено» со ссылкой. */
function AddToDict({
  card,
  open,
  onClose,
}: {
  card: AdminRequestCard;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const refresh = usePdictsRefresh();
  const act = useCardAct((v) => AdminRequestCard.parse(v));
  const fid = card.formId;
  if (!fid) return null;
  const dict = t(`rq.form.${fid}.dict` as UiTextKey);
  const prefill =
    fid === 'gked' ? { code: card.form.code, name: card.form.name } : { name: card.form.name };
  const onSaved = (saved: { code: string; name: string }) => {
    const name = saved.name || saved.code;
    void act.run(
      () =>
        requestCalls.close(card.id, {
          to: 'added',
          text: t('rq.added_text', { dict, name }),
          link: {
            dict: dict.slice(0, 40),
            code: saved.code.slice(0, 100),
            name: name.slice(0, 300),
          },
        }),
      () => toast(t('rq.closed_as', { no: card.no, status: t('rq.st.added') }), { icon: 'check' }),
    );
  };
  const common = { open, onClose, item: null, prefill, onSaved };
  if (fid === 'type') return <TypeDialog {...common} onDone={() => refresh('types')} />;
  if (fid === 'ben') return <BenefitDialog {...common} onDone={() => refresh('benefits')} />;
  if (fid === 'gked')
    return <GkedDialog {...common} names={new Map()} onDone={() => refresh('gked')} />;
  const value = ADD_VALUE_DICT[fid];
  return value ? <ValueDialog {...common} dict={value} onDone={() => refresh(value)} /> : null;
}

/** Неточность в календаре (прототип v215 `reqFixCal`): день сохранён — запрос «Решён» со ссылкой. */
function FixCalendarDay({
  card,
  open,
  onClose,
}: {
  card: AdminRequestCard;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const state = useQuery(prodCalStateQuery).data;
  const act = useCardAct((v) => AdminRequestCard.parse(v));
  if (!state) return null;
  const asked = card.form.day ?? '';
  return (
    <DayEditDialog
      state={state}
      date={isIsoDate(asked) ? asked : state.today}
      open={open}
      onClose={onClose}
      onSaved={(d, day) => {
        const date = formatDateRu(d);
        void act.run(
          () =>
            requestCalls.close(card.id, {
              to: 'solved',
              text: t('rq.cal_fixed_text', { date, day }),
              link: {
                dict: t('rq.form.cal.dict').slice(0, 40),
                code: d,
                name: `${date}, ${day}`.slice(0, 300),
              },
            }),
          () =>
            toast(t('rq.closed_as', { no: card.no, status: t('rq.st.solved') }), { icon: 'check' }),
        );
      }}
    />
  );
}

/** Карточка Админки: «Взять в работу», ответ, «Спросить у автора», «Заметка», закрытие. */
export function AdminRequestCardWindow({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const query = useQuery(adminRequestCardQuery(id));
  const act = useCardAct((v) => AdminRequestCard.parse(v));
  const client = useQueryClient();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const shots = useShotDrafts();
  const upload = useShotUpload();
  const [closing, setClosing] = useState<{ to: CloseTo; open: boolean; n: number } | null>(null);
  const [adding, setAdding] = useState<{ open: boolean; n: number } | null>(null);

  const say = (card: AdminRequestCard, kind: 'msg' | 'ask' | 'note') => {
    const text = draft.trim();
    // Снимки — у ответа и вопроса автору; «Заметка» — только текстом (снимки ждут в поле).
    const list = kind === 'note' ? [] : shots.list;
    if (!text && !list.length) return setError(t('rq.err.text'));
    void act.run(
      () =>
        kind === 'note'
          ? requestCalls.note(card.id, text)
          : requestCalls.say(card.id, kind, text, list.length),
      async (fresh) => {
        setDraft('');
        setError('');
        const sent = list.length
          ? await upload('admin', card.id, lastOwnMessage(fresh, true), list)
          : null;
        if (list.length) shots.clear();
        if (sent?.card) putRequestCard(client, AdminRequestCard.parse(sent.card));
        for (const f of sent?.failed ?? []) toast(f, { icon: 'alert', bad: true });
        toast(
          t(kind === 'note' ? 'rq.note_saved' : kind === 'ask' ? 'rq.ask_sent' : 'rq.msg_sent'),
          {
            icon: 'send',
          },
        );
      },
      setError,
    );
  };
  const closeAs = (to: CloseTo) => setClosing((p) => ({ to, open: true, n: (p?.n ?? 0) + 1 }));

  return (
    <>
      <CardShell
        query={query}
        open={open}
        onClose={onClose}
        render={(card) => {
          const opened = OPEN.includes(card.status);
          return {
            dirty: draft.trim() !== '' || shots.list.length > 0,
            sub: subLine(t, card, [card.orgName]),
            body: (
              <>
                {/* ОТКЛОНЕНИЕ: docs/deviations.md#О-112 */}
                <div className="-mt-1 text-[12.5px] text-muted" data-rq-lead="">
                  {t('rq.card.lead', { who: card.leadLogin ?? t('rq.card.lead_none') })}
                </div>
                <RequestSentBox t={t} card={card} admin />
                <Box title={t('rq.card.feed')}>
                  <RequestFeed t={t} card={card} notes={card.notes} admin />
                </Box>
                {card.can.say ? (
                  <Compose
                    title={t('rq.card.answer')}
                    placeholder={t('rq.card.ph.admin')}
                    shots={shots}
                    draft={draft}
                    setDraft={(v) => {
                      setDraft(v);
                      if (error) setError('');
                    }}
                    error={error}
                    buttons={
                      <>
                        <button
                          type="button"
                          data-rq-note=""
                          className={buttonClass('default', 'sm')}
                          title={t('rq.card.note_hint')}
                          disabled={act.busy}
                          onClick={() => say(card, 'note')}
                        >
                          <Icon name="lock" size="sm" />
                          {t('rq.card.note_btn')}
                        </button>
                        {/* ОТКЛОНЕНИЕ: docs/deviations.md#О-113 */}
                        {opened ? (
                          <button
                            type="button"
                            data-rq-ask=""
                            className={buttonClass('default', 'sm')}
                            disabled={act.busy}
                            onClick={() => say(card, 'ask')}
                          >
                            <Icon name="msg" size="sm" />
                            {t('rq.card.ask_btn')}
                          </button>
                        ) : null}
                        <div className="flex-1" />
                        <button
                          type="button"
                          data-rq-send=""
                          className={buttonClass('cta')}
                          disabled={act.busy}
                          onClick={() => say(card, 'msg')}
                        >
                          <Icon name="send" size="sm" />
                          {t('rq.card.reply')}
                        </button>
                      </>
                    }
                  />
                ) : card.status === 'withdrawn' ? (
                  <Note icon="lock">{t('rq.card.closed_withdrawn')}</Note>
                ) : null}
              </>
            ),
            footer: (
              <>
                {card.can.take ? (
                  <button
                    type="button"
                    data-rq-take=""
                    className={buttonClass('default')}
                    disabled={act.busy}
                    onClick={() =>
                      void act.run(
                        () => requestCalls.take(card.id),
                        () => toast(t('rq.taken', { no: card.no }), { icon: 'clock' }),
                      )
                    }
                  >
                    <Icon name="clock" size="sm" />
                    {t('rq.card.take')}
                  </button>
                ) : null}
                {card.can.add && card.formId && ADD_FORMS.includes(card.formId) ? (
                  <button
                    type="button"
                    data-rq-add=""
                    className={buttonClass('default')}
                    onClick={() => setAdding((p) => ({ open: true, n: (p?.n ?? 0) + 1 }))}
                  >
                    <Icon name="plus" size="sm" />
                    {t('rq.card.add')}
                  </button>
                ) : null}
                {card.can.solve && card.formId === 'cal' ? (
                  <button
                    type="button"
                    data-rq-fix-day=""
                    className={buttonClass('default')}
                    onClick={() => setAdding((p) => ({ open: true, n: (p?.n ?? 0) + 1 }))}
                  >
                    <Icon name="edit" size="sm" />
                    {t('rq.card.fix_day')}
                  </button>
                ) : null}
                {card.can.solve ? (
                  <button
                    type="button"
                    data-rq-done=""
                    className={buttonClass('ok')}
                    onClick={() =>
                      closeAs(requestAdds(card.kind, card.formId) ? 'added' : 'solved')
                    }
                  >
                    <Icon name="check" size="sm" />
                    {t(requestAdds(card.kind, card.formId) ? 'rq.card.added' : 'rq.card.solve')}
                  </button>
                ) : null}
                {card.can.reject ? (
                  <button
                    type="button"
                    data-rq-reject=""
                    className={buttonClass('dangerOutline')}
                    onClick={() => closeAs('rejected')}
                  >
                    <Icon name="ban" size="sm" />
                    {t('rq.card.reject')}
                  </button>
                ) : null}
              </>
            ),
          };
        }}
      />
      {query.data && closing ? (
        <CloseDialog
          key={`rq-close-${closing.n}`}
          card={query.data}
          to={closing.to}
          open={closing.open}
          onClose={() => setClosing((p) => p && { ...p, open: false })}
        />
      ) : null}
      {query.data && adding && query.data.formId === 'cal' ? (
        <FixCalendarDay
          key={`rq-cal-${adding.n}`}
          card={query.data}
          open={adding.open}
          onClose={() => setAdding((p) => p && { ...p, open: false })}
        />
      ) : null}
      {query.data && adding && query.data.formId !== 'cal' ? (
        <AddToDict
          key={`rq-add-${adding.n}`}
          card={query.data}
          open={adding.open}
          onClose={() => setAdding((p) => p && { ...p, open: false })}
        />
      ) : null}
    </>
  );
}
