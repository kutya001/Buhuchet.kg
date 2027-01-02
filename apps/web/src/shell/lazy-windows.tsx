'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState, type ComponentProps } from 'react';
import { useAiProposalSlot } from '../ai/proposal-store';
import { useContractorCardRequest } from '../contractors/card-store';
import { useProjectCardRequest } from '../projects/project-card-store';
import { useRequestsState } from '../requests/requests-store';
import { useAppealsState } from '../site/appeals/appeals-store';
import { useShell } from './context';

/*
 * Окна оболочки, которые открываются поверх любого экрана, — отдельной частью скрипта (docs/decisions.md
 * п. О-129): с ними каждый экран скачивал формы контрагента, проекта, задачи, отчёта и оплат, даже если их
 * не откроют. Окно появляется в разметке при первом открытии, а его код браузер подгружает заранее, в паузе
 * после показа экрана (`useWindowsAhead`), — поэтому нажатие обычно ничего не ждёт. Открыть окно можно и до
 * загрузки: просьба лежит в хранилище окна (`card-store` и другие), окно появится, как только придёт код.
 * Новое окно оболочки — сюда и в `windows.ts`, а не прямым импортом в shell.tsx (следит предел `check-bundle-size.mjs`).
 */
const load = () => import('./windows');

const ContractorCard = dynamic(() => load().then((m) => m.ContractorCardHost), { ssr: false });
const ProjectCard = dynamic(() => load().then((m) => m.ProjectCardHost), { ssr: false });
const Proposal = dynamic(() => load().then((m) => m.ProposalWindow), { ssr: false });
const Requests = dynamic(() => load().then((m) => m.RequestsWindows), { ssr: false });
const Appeals = dynamic(() => load().then((m) => m.SiteAppealsWindows), { ssr: false });
const Profile = dynamic(() => load().then((m) => m.ProfileWindow), { ssr: false });
const AiMine = dynamic(() => load().then((m) => m.AiMineDialog), { ssr: false });
const OrgProfile = dynamic(() => load().then((m) => m.OrgProfileWindow), { ssr: false });

/** Сколько ждать паузы браузера, прежде чем подгрузить окна всё равно. */
const IDLE_TIMEOUT = 5_000;

/** Код окон — в паузе после показа экрана. Не загрузился (нет связи) — загрузится при открытии окна. */
export function useWindowsAhead(): void {
  useEffect(() => {
    const fetchAll = () => void load().catch(() => {});
    // Safari не знает `requestIdleCallback`.
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(fetchAll, 2_000);
      return () => window.clearTimeout(timer);
    }
    const id = window.requestIdleCallback(fetchAll, { timeout: IDLE_TIMEOUT });
    return () => window.cancelIdleCallback(id);
  }, []);
}

/** Окно уже открывали: остаётся в разметке, чтобы закрыться с анимацией и помнить своё состояние. */
function useOpened(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

/** Карточка контрагента и окна её действий. */
export function ContractorCardHost() {
  return useContractorCardRequest() ? <ContractorCard /> : null;
}

/** Карточка проекта и окна её действий. */
export function ProjectCardHost() {
  return useProjectCardRequest() ? <ProjectCard /> : null;
}

export function ProposalWindowHost() {
  const slot = useAiProposalSlot();
  return slot ? <Proposal key={slot.n} id={slot.id} open={slot.open} /> : null;
}

export function RequestsWindowsHost() {
  const s = useRequestsState();
  const { access } = useShell();
  return s.mine || s.pick || s.form || s.card ? <Requests s={s} admin={access.admin} /> : null;
}

export function SiteAppealsWindowsHost() {
  const s = useAppealsState();
  return s.card || s.close || s.create ? <Appeals s={s} /> : null;
}

export function ProfileWindow(props: ComponentProps<typeof Profile>) {
  return useOpened(props.open) ? <Profile {...props} /> : null;
}

export function OrgProfileWindow(props: ComponentProps<typeof OrgProfile>) {
  return useOpened(props.open) ? <OrgProfile {...props} /> : null;
}

export function AiMineDialog(props: ComponentProps<typeof AiMine>) {
  return useOpened(props.open) ? <AiMine {...props} /> : null;
}
