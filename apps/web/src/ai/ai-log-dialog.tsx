'use client';

import { formatMomentRu, type AiLogResult } from '@buhuchet/domain';
import type { AiLogRecord, AiLogRow } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Icon,
  KeyValues,
  MiniTable,
  miniWide,
  Modal,
  Note,
  Pill,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ComponentProps } from 'react';
import { ApiFailure } from '../api-client';
import { useT } from '../l10n/provider';
import { aiLogRecordQuery } from './ai-log-data';
import { AiUndoDialog } from './undo-dialog';
import { OpenAiRecord } from './open-record';

/** Метка итога (прототип `AI_RES`). */
export const AI_RESULT_PILL = {
  answer: { tone: 'ok', icon: 'check' },
  refused: { tone: 'bad', icon: 'ban' },
  error: { tone: 'bad', icon: 'alert' },
  proposal: { tone: 'warn', icon: 'hourglass' },
  accepted: { tone: 'ok', icon: 'check' },
  accepted_chat: { tone: 'ok', icon: 'spark' },
  rejected: { tone: 'plain', icon: 'x' },
  direct: { tone: 'ok', icon: 'spark' },
  undone: { tone: 'caution', icon: 'history' },
  sent: { tone: 'info', icon: 'tg' },
  connected: { tone: 'info', icon: 'link' },
  disconnected: { tone: 'plain', icon: 'ban' },
} as const satisfies Record<AiLogResult, Pick<ComponentProps<typeof Pill>, 'tone' | 'icon'>>;

/** Ответ платформы, как его получил ИИ: текст, таблица, примечание (прототип `aiAnsHtml`). */
function Answer({ a }: { a: AiLogRecord['answer'] }) {
  const t = useT();
  if (!a || (!a.t && !a.rows?.length && !a.x)) return <span className="text-faint">—</span>;
  const head = a.head ?? [];
  return (
    <div data-ai-answer="" className="flex min-w-0 flex-col gap-2.5 text-[13.5px]">
      {a.t ? <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{a.t}</p> : null}
      {a.rows?.length ? (
        <MiniTable
          label={t('ai.log.col.ans')}
          empty=""
          columns={head.map((label, i) => ({ key: `c${i}`, label }))}
          rows={a.rows.map((r, n) => {
            const cells = Object.fromEntries(r.map((x, i) => [`c${i}`, x]));
            return { key: String(n), wide: miniWide(cells), cells };
          })}
        />
      ) : null}
      {a.x ? <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{a.x}</p> : null}
    </div>
  );
}

/**
 * «Обращение через ИИ» (доработки 25.12.2026, П7; прототип v221 `aiLogDlg`): запрос с условиями и ответ
 * платформы целиком; «Открыть запись» — у изменений и предложений, если запись доступна смотрящему.
 */
export function AiLogDialog({
  row,
  admin,
  onClose,
}: {
  row: AiLogRow | null;
  admin: boolean;
  onClose: () => void;
}) {
  // Закрытое окно ещё исчезает: показываем в нём последнюю запись.
  const [last, setLast] = useState(row);
  if (row && row !== last) setLast(row);
  return last ? <Window x={last} admin={admin} open={row !== null} onClose={onClose} /> : null;
}

function Window({
  x,
  admin,
  open,
  onClose,
}: {
  x: AiLogRow;
  admin: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const q = useQuery({ ...aiLogRecordQuery(admin, x.id), enabled: open });
  const gone = q.error instanceof ApiFailure && q.error.status === 404;
  const to = q.data?.open;
  const undo = q.data?.undo ?? null;
  const [undoing, setUndoing] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('ai.log.window')}
      sub={[formatMomentRu(new Date(x.at)), x.person, admin ? x.orgName : '']
        .filter(Boolean)
        .join(' · ')}
      footer={
        <>
          {to ? (
            <OpenAiRecord to={to} className={buttonClass('ghost')}>
              <Icon name="link" size="sm" />
              {t('ai.log.open')}
            </OpenAiRecord>
          ) : null}
          {undo ? (
            <button
              type="button"
              data-ai-undo=""
              className={buttonClass('default')}
              disabled={undo.why !== null}
              title={undo.why ?? undefined}
              onClick={() => setUndoing(true)}
            >
              <Icon name="history" size="sm" />
              {t('ai.undo.btn')}
            </button>
          ) : null}
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('btn.done')}
          </button>
        </>
      }
    >
      <div data-ai-log-record={x.id} className="flex flex-col gap-3">
        <Box title={t('ai.log.request')}>
          <KeyValues
            items={[
              { id: 'q', label: t('ai.log.col.q'), value: x.title },
              { id: 'sec', label: t('ai.log.col.sec'), value: x.section },
              { id: 'ai', label: t('ai.log.col.ai'), value: x.aiName },
              {
                id: 'res',
                label: t('ai.log.col.res'),
                value: <Pill {...AI_RESULT_PILL[x.result]}>{t(`ai.log.res.${x.result}`)}</Pill>,
              },
              { id: 'args', label: t('ai.log.args'), value: x.args || t('ai.log.args_none') },
              { id: 'rows', label: t('ai.log.rows'), value: x.rows ?? '—' },
            ]}
          />
        </Box>
        <Box title={t('ai.log.col.ans')}>
          {q.data ? (
            <Answer a={q.data.answer} />
          ) : q.isError ? (
            <Note tone="bad" icon="alert">
              {t(gone ? 'ai.log.gone' : 'ai.log.load_error')}{' '}
              {gone ? null : (
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => void q.refetch()}
                >
                  {t('grid.retry')}
                </button>
              )}
            </Note>
          ) : (
            <span aria-busy="true" className="text-faint">
              {t('ai.log.loading')}
            </span>
          )}
        </Box>
        {undo?.why ? (
          <Note icon="history">{t('ai.undo.no', { почему: undo.why.replace(/\.$/, '') })}</Note>
        ) : null}
        <Note icon="lock">{t('ai.log.forever')}</Note>
      </div>
      {undo && !undo.why ? (
        <AiUndoDialog id={x.id} undo={undo} open={undoing} onClose={() => setUndoing(false)} />
      ) : null}
    </Modal>
  );
}
