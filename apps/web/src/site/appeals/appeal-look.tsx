'use client';

import {
  formatMomentRu,
  SITE_APPEAL_RESULTS,
  type SiteAppealKind,
  type SiteAppealResult,
  type SiteAppealStatus,
  type StatusTone,
  type UiTextKey,
} from '@buhuchet/domain';
import type { SiteAppealCard, SiteAppealItem } from '@buhuchet/shared';
import { StatusPill, type GridColumn, type IconName } from '@buhuchet/ui';
import type { Translate } from '../../l10n/translate';

/* Метки, столбцы и тексты истории обращений (прототип `SAP_KIND`, `SAP_STC`, `renderAppeals`, `sapH`). */

const KIND_LOOK: Record<SiteAppealKind, { tone: StatusTone; icon: IconName }> = {
  lead: { tone: 'blue', icon: 'file' },
  q: { tone: 'gray', icon: 'help' },
  cp: { tone: 'purple', icon: 'building' },
};
const STATUS_LOOK: Record<SiteAppealStatus, { tone: StatusTone; icon: IconName }> = {
  new: { tone: 'blue', icon: 'circle' },
  work: { tone: 'yellow', icon: 'clock' },
  done: { tone: 'gray', icon: 'check' },
};

export const appealMoment = (iso: string) => formatMomentRu(new Date(iso));

export function AppealKindPill({ t, kind }: { t: Translate; kind: SiteAppealKind }) {
  return <StatusPill {...KIND_LOOK[kind]} label={t(`site.ap.kind.${kind}`)} size="sm" />;
}

export function AppealStatusPill({
  t,
  status,
  result = null,
  size = 'sm',
}: {
  t: Translate;
  status: SiteAppealStatus;
  /** Итог закрытого — рядом со статусом (шапка карточки: «Закрыто: Ответили»). */
  result?: SiteAppealResult | null;
  size?: 'sm' | 'md';
}) {
  const label = t(`site.ap.st.${status}`);
  return (
    <StatusPill
      {...STATUS_LOOK[status]}
      label={result ? `${label}: ${t(`site.ap.res.${result}`)}` : label}
      size={size}
    />
  );
}

const Sub = ({ children }: { children: string }) => (
  <span className="block text-[12px] leading-[1.4] font-normal text-muted">{children}</span>
);
const Dash = () => <span className="text-faint">—</span>;

export const APPEAL_VISIBLE = ['at', 'kind', 'name', 'phone', 'text', 'st', 'resp'];
export const APPEAL_SORT = { key: 'at', dir: 'desc' } as const;

/** Новое — жирным (прототип `rowClass`: strong), закрытое — приглушённо. */
const weight = (r: SiteAppealItem) => (r.status === 'new' ? 'font-semibold' : undefined);

export function appealColumns(t: Translate): GridColumn<SiteAppealItem>[] {
  return [
    {
      key: 'at',
      label: t('site.ap.col.at'),
      type: 'datetime',
      width: 130,
      text: (r) => appealMoment(r.createdAt),
      cell: (r) => <span className={weight(r)}>{appealMoment(r.createdAt)}</span>,
    },
    {
      key: 'kind',
      label: t('site.ap.col.kind'),
      type: 'enum',
      width: 120,
      text: (r) => t(`site.ap.kind.${r.kind}`),
      cell: (r) => <AppealKindPill t={t} kind={r.kind} />,
    },
    {
      key: 'name',
      label: t('site.ap.col.name'),
      type: 'text',
      width: 200,
      text: (r) => r.name,
      cell: (r) => (
        <>
          <span className="font-semibold">{r.name}</span>
          {r.firm ? <Sub>{r.firm}</Sub> : null}
        </>
      ),
    },
    {
      key: 'phone',
      label: t('site.ap.col.phone'),
      type: 'text',
      width: 150,
      text: (r) => r.phoneText,
      cell: (r) => (r.phoneText ? <span className={weight(r)}>{r.phoneText}</span> : <Dash />),
    },
    {
      key: 'text',
      label: t('site.ap.col.text'),
      type: 'text',
      width: 300,
      text: (r) => r.text,
      cell: (r) => (
        <>
          <span className={`line-clamp-2 whitespace-normal ${weight(r) ?? ''}`}>{r.text}</span>
          {r.repeats ? (
            <span
              data-ap-repeats={r.repeats}
              className="inline-block rounded-full bg-row-hover px-1.5 text-[11.5px] font-semibold text-muted"
            >
              +{r.repeats}
            </span>
          ) : null}
        </>
      ),
    },
    {
      key: 'st',
      label: t('site.ap.col.st'),
      type: 'enum',
      width: 150,
      text: (r) => t(`site.ap.st.${r.status}`),
      cell: (r) => (
        <>
          <AppealStatusPill t={t} status={r.status} />
          {r.result ? <Sub>{t(`site.ap.res.${r.result}`)}</Sub> : null}
        </>
      ),
    },
    {
      key: 'resp',
      label: t('site.ap.col.resp'),
      type: 'enum',
      width: 150,
      text: (r) => r.responsible ?? '',
      cell: (r) => (r.responsible ? <span className={weight(r)}>{r.responsible}</span> : <Dash />),
    },
  ];
}

const HISTORY_TEXT: Partial<Record<string, UiTextKey>> = {
  ap_repeat: 'site.ap.h.ap_repeat',
  ap_message: 'site.ap.h.ap_message',
  ap_take: 'site.ap.h.ap_take',
  ap_assign: 'site.ap.h.ap_assign',
  ap_close: 'site.ap.h.ap_close',
  ap_reopen: 'site.ap.h.ap_reopen',
  ap_note: 'site.ap.h.ap_note',
  ap_reply: 'site.ap.h.ap_reply',
};

/** Строка истории обращения: «Закрыто: Ответили», «Ответственный: Асанова А.» (прототип `sapH`). */
export function appealHistoryText(
  t: Translate,
  kind: SiteAppealKind,
  h: SiteAppealCard['history'][number],
): string {
  if (h.action === 'create') {
    return t(kind === 'cp' ? 'site.ap.h.create_cp' : 'site.ap.h.create');
  }
  const result = SITE_APPEAL_RESULTS.find((r) => h.action === 'ap_close' && r === h.value);
  const value = result ? t(`site.ap.res.${result}`) : (h.value ?? '');
  const key = HISTORY_TEXT[h.action];
  return key ? t(key, { value }) : h.action;
}
