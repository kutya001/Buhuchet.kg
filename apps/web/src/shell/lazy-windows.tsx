'use client';

import { useToast } from '@buhuchet/ui';
import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { useAiProposalSlot } from '../ai/proposal-store';
import { useContractorCardRequest } from '../contractors/card-store';
import { useModuleVideosRequest } from '../kb/video/module-videos-store';
import { usePastReportsRequest } from '../reports/past-store';
import { useProjectCardRequest } from '../projects/project-card-store';
import { useT } from '../l10n/provider';
import { useRequestsState } from '../requests/requests-store';
import { useAppealsState } from '../site/appeals/appeals-store';
import { useShell } from './context';
import type * as WindowsCode from './windows';

/*
 * Окна оболочки, которые открываются поверх любого экрана, — отдельной частью скрипта (docs/decisions.md
 * п. О-129): с ними каждый экран скачивал формы контрагента, проекта, задачи, отчёта и оплат, даже если их
 * не откроют. Окно появляется в разметке при первом открытии, а его код браузер подгружает заранее, в паузе
 * после показа экрана (`useWindowsAhead`), — поэтому нажатие обычно ничего не ждёт. Открыть окно можно и до
 * загрузки: просьба лежит в хранилище окна (`card-store` и другие), окно появится, как только придёт код.
 * Новое окно оболочки — сюда и в `windows.ts`, а не прямым импортом в shell.tsx (следит предел `check-bundle-size.mjs`).
 */
type Windows = typeof WindowsCode;
let loaded: Windows | null = null;
const listeners = new Set<() => void>();
const load = async (): Promise<void> => {
  if (loaded) return;
  loaded = await import('./windows');
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Сколько ждать паузы браузера, прежде чем подгрузить окна всё равно. */
const IDLE_TIMEOUT = 5_000;
/** Окно просят, а его код не загрузился (нет связи): через сколько попробовать снова. */
const RETRY_MS = 3_000;

/** Код окон — в паузе после показа экрана. Не загрузился (нет связи) — загрузится при открытии окна. */
export function useWindowsAhead(): void {
  useEffect(() => {
    const ahead = () => void load().catch(() => {});
    // Safari не знает `requestIdleCallback`.
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(ahead, 2_000);
      return () => window.clearTimeout(timer);
    }
    const id = window.requestIdleCallback(ahead, { timeout: IDLE_TIMEOUT });
    return () => window.cancelIdleCallback(id);
  }, []);
}

/**
 * Код окон для открытого окна (`wanted`) или null, пока его нет. Не загрузился — экран остаётся на месте:
 * сообщение «Нет связи с сервером…» и повтор, пока окно просят; `next/dynamic` запомнил бы отказ и уронил
 * весь экран.
 */
function useWindowsCode(wanted: boolean): Windows | null {
  const t = useT();
  const toast = useToast();
  const code = useSyncExternalStore(
    subscribe,
    () => loaded,
    () => null,
  );
  const failed = useEffectEvent(() => toast(t('err.network'), { bad: true }));
  useEffect(() => {
    if (!wanted || code) return;
    let timer = 0;
    let stop = false;
    const attempt = (first: boolean) => {
      load().catch(() => {
        if (stop) return;
        if (first) failed();
        timer = window.setTimeout(() => attempt(false), RETRY_MS);
      });
    };
    attempt(true);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [wanted, code]);
  return wanted ? code : null;
}

/** Окно уже открывали: остаётся в разметке, чтобы закрыться с анимацией и помнить своё состояние. */
function useOpened(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

/** Карточка контрагента и окна её действий. */
export function ContractorCardHost() {
  const W = useWindowsCode(useContractorCardRequest() !== null);
  return W ? <W.ContractorCardHost /> : null;
}

/** Карточка проекта и окна её действий. */
export function ProjectCardHost() {
  const W = useWindowsCode(useProjectCardRequest() !== null);
  return W ? <W.ProjectCardHost /> : null;
}

/** «Видео: <модуль>» — ролики по вкладкам. */
export function ModuleVideosHost() {
  const W = useWindowsCode(useModuleVideosRequest() !== null);
  return W ? <W.ModuleVideosDialog /> : null;
}

/** «Закрыть прошлые отчёты» — только владельцу. */
export function PastReportsHost() {
  const W = useWindowsCode(usePastReportsRequest() !== null);
  return W ? <W.PastReportsHost /> : null;
}

export function ProposalWindowHost() {
  const slot = useAiProposalSlot();
  const W = useWindowsCode(slot !== null);
  return W && slot ? <W.ProposalWindow key={slot.n} id={slot.id} open={slot.open} /> : null;
}

export function RequestsWindowsHost() {
  const s = useRequestsState();
  const { access } = useShell();
  const W = useWindowsCode(!!(s.mine || s.pick || s.form || s.card));
  return W ? <W.RequestsWindows s={s} admin={access.admin} /> : null;
}

export function SiteAppealsWindowsHost() {
  const s = useAppealsState();
  const W = useWindowsCode(!!(s.card || s.close || s.create));
  return W ? <W.SiteAppealsWindows s={s} /> : null;
}

export function ProfileWindow(props: ComponentProps<Windows['ProfileWindow']>) {
  const W = useWindowsCode(useOpened(props.open));
  return W ? <W.ProfileWindow {...props} /> : null;
}

export function OrgProfileWindow(props: ComponentProps<Windows['OrgProfileWindow']>) {
  const W = useWindowsCode(useOpened(props.open));
  return W ? <W.OrgProfileWindow {...props} /> : null;
}

export function AiMineDialog(props: ComponentProps<Windows['AiMineDialog']>) {
  const W = useWindowsCode(useOpened(props.open));
  return W ? <W.AiMineDialog {...props} /> : null;
}
