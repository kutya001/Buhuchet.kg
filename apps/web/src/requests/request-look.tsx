'use client';

import {
  bishkekDate,
  formatDateRu,
  formatMomentRu,
  type RequestDictForm,
  type RequestKind,
  type RequestShownStatusCode,
  type StatusTone,
} from '@buhuchet/domain';
import type { RequestWhereSchema } from '@buhuchet/shared';
import { StatusPill, type IconName } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import { LANDING_VERSION } from '../landing/landing-data';
import { MODULES, visibleTabs, type ShellAccess } from '../shell/modules';

/*
 * Общее для окон запросов организации и Админки (прототип v169 modules/requests.js): метки статусов
 * `REQ_ST`, значки видов `REQ_KIC`, подписи справочника формы и «Где».
 */

/** Метка статуса (прототип `REQ_ST`). */
export const REQUEST_STATUS_LOOK: Record<
  RequestShownStatusCode,
  { tone: StatusTone; icon: IconName }
> = {
  new: { tone: 'yellow', icon: 'circle' },
  in_work: { tone: 'blue', icon: 'clock' },
  wait_you: { tone: 'orange', icon: 'msg' },
  wait_author: { tone: 'orange', icon: 'msg' },
  solved: { tone: 'green', icon: 'check' },
  added: { tone: 'green', icon: 'check' },
  rejected: { tone: 'faint', icon: 'ban' },
  withdrawn: { tone: 'faint', icon: 'x' },
};

/** Значок вида запроса (прототип `REQ_KIC`: help, alert, edit, plus). */
export const REQUEST_KIND_ICON: Record<RequestKind, IconName> = {
  q: 'help',
  bug: 'alert',
  typo: 'edit',
  dict: 'plus',
};

export function RequestStatusPill({
  t,
  shown,
  size = 'sm',
}: {
  t: Translate;
  shown: RequestShownStatusCode;
  size?: 'sm' | 'md';
}) {
  return <StatusPill {...REQUEST_STATUS_LOOK[shown]} label={t(`rq.st.${shown}`)} size={size} />;
}

/** Справочник запроса: у «Другое» — из формы, иначе название справочника формы. */
export function requestDictText(
  t: Translate,
  r: { formId: RequestDictForm | null; dict: string },
): string {
  if (!r.formId) return '';
  return r.formId === 'other' ? r.dict : t(`rq.form.${r.formId}.dict`);
}

export const requestDate = (iso: string) => formatDateRu(bishkekDate(new Date(iso)));
export const requestMoment = (iso: string) => formatMomentRu(new Date(iso));

/** Браузер и его версия по строке агента (прототип `reqWhere`): без лишних подробностей. */
export function browserOf(ua: string, fallback: string): string {
  const v = (re: RegExp, name: string) => {
    const x = re.exec(ua);
    return x ? `${name} ${x[1]}` : '';
  };
  return (
    v(/Edg\/(\d+)/, 'Edge') ||
    v(/OPR\/(\d+)/, 'Opera') ||
    v(/YaBrowser\/(\d+)/, 'Yandex') ||
    v(/Firefox\/(\d+)/, 'Firefox') ||
    v(/Chrome\/(\d+)/, 'Chrome') ||
    v(/Version\/(\d+).*Safari/, 'Safari') ||
    fallback
  );
}

/** «ГГГГ-ММ-ДД ЧЧ:ММ» по Бишкеку. */
function bishkekStamp(now: Date): string {
  const shifted = new Date(now.getTime() + 6 * 3_600_000);
  return shifted.toISOString().slice(0, 16).replace('T', ' ');
}

/**
 * «Где» (блок 2, пункт 2; прототип `reqWhere`): модуль → вкладка → открытое окно, адрес экрана без
 * параметров, версия, браузер, размер экрана и время. Значений полей, сумм, файлов и паролей здесь нет:
 * берутся только названия экрана и окна.
 */
export function requestWhereOf(
  t: Translate,
  ctx: {
    pathname: string;
    access: ShellAccess;
    windowTitle: string | null;
    userAgent: string;
    width: number;
    height: number;
    now: Date;
  },
): RequestWhereSchema {
  const [, , moduleId = '', tabId = ''] = ctx.pathname.split('/');
  const def = moduleId in MODULES ? MODULES[moduleId as keyof typeof MODULES] : null;
  const title = def ? t(def.title) : '';
  const tab = def
    ? visibleTabs(moduleId as keyof typeof MODULES, ctx.access).find((x) => x.id === tabId)
    : undefined;
  const tabLabel = tab ? t(tab.label) : '';
  const path = [
    title,
    tabLabel && tabLabel !== title ? tabLabel : '',
    ctx.windowTitle ? t('rq.where.window', { title: ctx.windowTitle }) : '',
  ]
    .filter(Boolean)
    .join(' → ');
  return {
    path: path.slice(0, 400),
    hash: `#${[moduleId, tabId].filter(Boolean).join('.')}`,
    ver: `v${LANDING_VERSION}`,
    br: browserOf(ctx.userAgent, '-').slice(0, 80),
    scr: `${ctx.width}×${ctx.height}`,
    at: bishkekStamp(ctx.now),
  };
}

/** Название верхнего открытого окна — для «Где» (только заголовок, без содержимого). */
export function topWindowTitle(): string | null {
  const heads = document.querySelectorAll<HTMLElement>('[data-window] [data-window-head] h2');
  const last = heads[heads.length - 1];
  const text = last?.textContent?.trim();
  return text ? text.slice(0, 120) : null;
}
