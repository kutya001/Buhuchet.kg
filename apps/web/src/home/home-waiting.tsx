'use client';

import { formatDateRu, type UiTextKey } from '@buhuchet/domain';
import type { HomeWaitingItem } from '@buhuchet/shared';
import { Box, Icon, linkButtonClass, Pill, type IconName } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type KeyboardEvent } from 'react';
import { homeWaitingQuery } from '../calendar/calendar-data';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';

/** Значок и цвет строки (прототип `homeActList`): вернули — красный, подтвердить — фиолетовый и синий, от ИИ — жёлтый. */
const LOOK: Readonly<Record<HomeWaitingItem['kind'], { icon: IconName; cls: string }>> = {
  ai_prop: { icon: 'spark', cls: 'bg-caution-bg text-caution' },
  ai_send: { icon: 'tg', cls: 'bg-caution-bg text-caution' },
  report_fix: { icon: 'refresh', cls: 'bg-danger-bg text-danger' },
  task_rework: { icon: 'refresh', cls: 'bg-danger-bg text-danger' },
  task_confirm: { icon: 'hourglass', cls: 'bg-violet-bg text-violet' },
  series_stopped: { icon: 'repeat', cls: 'bg-caution-bg text-caution' },
  report_confirm: { icon: 'hourglass', cls: 'bg-info-bg text-info' },
};

/** Виды предложений словами; незнакомый вид — без подписи. */
const AI_KIND_TEXT: Readonly<Record<string, UiTextKey>> = {
  sums: 'ai.prop.kind.sums',
  kpi: 'ai.prop.kind.kpi',
  tasks: 'ai.prop.kind.tasks',
  comments: 'ai.prop.kind.comments',
  message: 'ai.prop.kind.message',
};

/** Значок вида предложения (прототип `AI_KIND`); у незнакомого — общий. */
const AI_KIND_ICON: Readonly<Record<string, IconName>> = {
  sums: 'coins',
  kpi: 'gauge',
  tasks: 'task',
  comments: 'chat',
  message: 'tg',
};
const iconOf = (x: HomeWaitingItem) => AI_KIND_ICON[x.ai?.kind ?? ''] ?? LOOK[x.kind].icon;

/** Вторая строка (прототип `t2`): что случилось, причина, кто выполнил или сдал. */
export function waitingText(t: Translate, x: HomeWaitingItem): string {
  const who = x.who || '—';
  if (x.kind === 'ai_send') return t('ai.prop.wait_send');
  if (x.kind === 'ai_prop') {
    const kind = AI_KIND_TEXT[x.ai?.kind ?? ''];
    return kind && x.ai
      ? t('ai.prop.wait', { вид: t(kind), дата: formatDateRu(x.ai.till) })
      : t('ai.prop.window');
  }
  if (x.kind === 'task_rework')
    return x.reason
      ? t('home.wait.task_rework_why', { reason: x.reason })
      : t('home.wait.task_rework');
  if (x.kind === 'series_stopped')
    return x.reason
      ? t('home.wait.series_stopped_why', { reason: x.reason })
      : t('home.wait.series_stopped');
  if (x.kind === 'task_confirm') return t('home.wait.task_confirm', { who });
  if (x.kind === 'report_confirm') return t('home.wait.report_confirm', { who });
  return t('home.wait.report_fix');
}

const SHORT = 5;

/**
 * «Ждут моих действий» «Главной» (доработки 29.11.2026; прототип `homeActHtml`): предложения моего ИИ, что вернули мне, что
 * ждёт моего подтверждения, остановленные повторы моих задач; первые 5 и «Показать все». Пусто — строка
 * «Сейчас ничего не ждёт ваших действий». Нажатие открывает отчёт, задачу или окно повтора.
 */
export function HomeWaitingBox({ open }: { open: (x: HomeWaitingItem) => void }) {
  const t = useT();
  const q = useQuery(homeWaitingQuery);
  const [all, setAll] = useState(false);
  const items = q.data?.items ?? [];
  const shown = all ? items : items.slice(0, SHORT);
  const onKey = (x: HomeWaitingItem) => (e: KeyboardEvent) => {
    if (e.key === 'Enter') open(x);
  };
  return (
    <div data-home-wait={items.length} className="min-w-0">
      <Box
        title={
          <span className="inline-flex items-center gap-2">
            {t('home.wait.title')}
            {items.length ? <Pill size="sm">{items.length}</Pill> : null}
          </span>
        }
        actions={
          items.length > SHORT ? (
            <button
              type="button"
              data-home-wait-more=""
              className={`${linkButtonClass()} text-[12.5px] normal-case`}
              onClick={() => setAll((v) => !v)}
            >
              {t(all ? 'home.wait.less' : 'home.wait.more')}
            </button>
          ) : null
        }
      >
        {q.isError ? (
          <div className="text-[12.5px] text-danger">{t('home.wait.load_error')}</div>
        ) : q.data && !items.length ? (
          <div data-home-wait-empty="" className="flex items-center gap-2 px-0.5 py-2 text-muted">
            <Icon name="ok" />
            <span>{t('home.wait.empty')}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {shown.map((x) => (
              <div
                key={`${x.kind}-${x.id}`}
                data-home-wait-row={x.kind}
                data-id={x.id}
                role="button"
                tabIndex={0}
                className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-line px-2.5 py-2 hover:bg-row-hover max-md:py-1.5"
                onClick={() => open(x)}
                onKeyDown={onKey(x)}
              >
                <span
                  className={`grid h-[26px] w-[26px] flex-none place-items-center rounded-[7px] max-md:h-6 max-md:w-6 ${LOOK[x.kind].cls}`}
                >
                  <Icon name={iconOf(x)} />
                </span>
                <div className="min-w-0 grow">
                  <div className="truncate text-[13.5px] font-semibold">{x.title}</div>
                  <div className="text-[12.5px] text-muted">{waitingText(t, x)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Box>
    </div>
  );
}
