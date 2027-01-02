/**
 * Окна, которые оболочка загружает после показа экрана (`lazy-windows.tsx`), — одной частью: у окон много
 * общих форм, и по отдельности каждая часть скрипта везла бы их копию.
 */
export { ContractorCardHost } from '../contractors/contractor-actions';
export { ModuleVideosDialog } from '../kb/video/module-videos';
export { PastReportsHost } from '../reports/past-window';
export { ProjectCardHost } from '../projects/project-actions';
export { ProposalWindow } from '../ai/proposal-window';
export { RequestsWindows } from '../requests/requests-windows';
export { SiteAppealsWindows } from '../site/appeals/appeals-windows';
export { ProfileWindow } from '../profile/profile-window';
export { AiMineDialog } from '../ai/ai-mine';
export { OrgProfileWindow } from '../org/org-profile-window';
