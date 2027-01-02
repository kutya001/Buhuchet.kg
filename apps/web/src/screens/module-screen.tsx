'use client';

import type { MenuModuleId } from '@buhuchet/domain';
import dynamic from 'next/dynamic';
import { REPORT_LIST_TABS, type ReportListTab } from '../reports/reports-data';
import { ModuleStub } from '../shell/module-stub';
import type { ProjectTab } from '../projects/projects-list';
import type { TaskTab } from '../tasks/tasks-list';

/*
 * Экраны модулей — отдельными частями скрипта (аудит 06.12.2026, Н-59): страница скачивает код только
 * открытого экрана, а не всей программы; экраны Админки и «Витрины данных» не попадают в скрипт
 * сотрудника организации. Часть экрана браузер берёт из своего кеша, пока не вышла новая версия сайта.
 */
/**
 * Пока часть скрипта экрана грузится — пустая область с `aria-busy`: показ «Базы знаний» и туры ждут
 * этот признак (`SCREEN_BUSY`, src/kb/kb-go.ts) и не ищут элементы на ещё пустом экране
 * (docs/typical-mistakes.md № 81). Next.js принимает настройки `dynamic` только литералом объекта.
 */
function ScreenLoading() {
  return <div aria-busy="true" data-screen-loading="" className="min-h-40" />;
}

const AccountsList = dynamic(() => import('../admin/accounts-list').then((m) => m.AccountsList), {
  loading: ScreenLoading,
});
const ContractorsList = dynamic(
  () => import('../contractors/contractors-list').then((m) => m.ContractorsList),
  { loading: ScreenLoading },
);
const L10nList = dynamic(() => import('../admin/l10n-list').then((m) => m.L10nList), {
  loading: ScreenLoading,
});
const LeadsList = dynamic(() => import('../admin/leads-list').then((m) => m.LeadsList), {
  loading: ScreenLoading,
});
const OrgsActivity = dynamic(() => import('../admin/orgs-activity').then((m) => m.OrgsActivity), {
  loading: ScreenLoading,
});
const OrgsSubsTab = dynamic(() => import('../admin/subs-tab').then((m) => m.OrgsSubsTab), {
  loading: ScreenLoading,
});
const OrgsList = dynamic(() => import('../admin/orgs-list').then((m) => m.OrgsList), {
  loading: ScreenLoading,
});
const AdminSitesTab = dynamic(
  () => import('../site/admin/admin-sites').then((m) => m.AdminSitesTab),
  {
    loading: ScreenLoading,
  },
);
const TechDocsScreen = dynamic(
  () => import('../admin/techdocs-screen').then((m) => m.TechDocsScreen),
  { loading: ScreenLoading },
);
const PlatformDicts = dynamic(() => import('../dicts/platform-tab').then((m) => m.PlatformDicts), {
  loading: ScreenLoading,
});
const DictsCalendar = dynamic(() =>
  import('../prod-cal/dicts-calendar').then((m) => m.DictsCalendar),
);
const ReportTypesList = dynamic(
  () => import('../dicts/report-types-list').then((m) => m.ReportTypesList),
  { loading: ScreenLoading },
);
const DmScreen = dynamic(() => import('../dm/dm-screen').then((m) => m.DmScreen), {
  loading: ScreenLoading,
});
const MgmtScreen = dynamic(() => import('../mgmt/mgmt-screen').then((m) => m.MgmtScreen), {
  loading: ScreenLoading,
});
const FilesScreen = dynamic(() => import('../files/files-manager').then((m) => m.FilesScreen), {
  loading: ScreenLoading,
});
const StaffBonusTab = dynamic(
  () => import('../finance/staff-bonuses').then((m) => m.StaffBonusTab),
  { loading: ScreenLoading },
);
const FinanceScreen = dynamic(
  () => import('../finance/finance-screen').then((m) => m.FinanceScreen),
  { loading: ScreenLoading },
);
const KbArticlesTab = dynamic(() => import('../kb/kb-articles').then((m) => m.KbArticlesTab), {
  loading: ScreenLoading,
});
const KbLessonsTab = dynamic(() => import('../kb/kb-lessons').then((m) => m.KbLessonsTab), {
  loading: ScreenLoading,
});
const KbLevelTab = dynamic(() => import('../kb/kb-level').then((m) => m.KbLevelTab), {
  loading: ScreenLoading,
});
const KbTeamTab = dynamic(() => import('../kb/kb-team').then((m) => m.KbTeamTab), {
  loading: ScreenLoading,
});
const KbVideoTab = dynamic(() => import('../kb/video/kb-video-tab').then((m) => m.KbVideoTab), {
  loading: ScreenLoading,
});
const VideoViewsTab = dynamic(
  () => import('../kb/video/video-views').then((m) => m.VideoViewsTab),
  { loading: ScreenLoading },
);
const KpiScreen = dynamic(() => import('../kpi/kpi-screen').then((m) => m.KpiScreen), {
  loading: ScreenLoading,
});
const KbAdmScreen = dynamic(() => import('../kbadm/kbadm-screen').then((m) => m.KbAdmScreen), {
  loading: ScreenLoading,
});
const HomeActivityTab = dynamic(
  () => import('../home/home-activity').then((m) => m.HomeActivityTab),
  { loading: ScreenLoading },
);
const HomeAnalyticsTab = dynamic(
  () => import('../home/home-analytics').then((m) => m.HomeAnalyticsTab),
  { loading: ScreenLoading },
);
const HomeSummaryTab = dynamic(() => import('../home/home-summary').then((m) => m.HomeSummaryTab), {
  loading: ScreenLoading,
});
const KbNewsTab = dynamic(() => import('../news/news-tab').then((m) => m.KbNewsTab), {
  loading: ScreenLoading,
});
const OrgMain = dynamic(() => import('../org/org-main').then((m) => m.OrgMain), {
  loading: ScreenLoading,
});
const OrgPolicyTab = dynamic(() => import('../org/org-policy').then((m) => m.OrgPolicyTab), {
  loading: ScreenLoading,
});
const OrgSettingsTab = dynamic(() => import('../org/org-settings').then((m) => m.OrgSettingsTab), {
  loading: ScreenLoading,
});
const OrgSubTab = dynamic(() => import('../org/sub-screen').then((m) => m.OrgSubTab), {
  loading: ScreenLoading,
});
// «Сайт» организации: конструктор — отдельной частью сборки, грузится только во вкладке.
const SiteEditorTab = dynamic(
  () => import('../site/editor/site-editor').then((m) => m.SiteEditorTab),
  {
    loading: ScreenLoading,
  },
);
const PlatformDictsAdmin = dynamic(
  () => import('../platform-dicts/pdicts-screen').then((m) => m.PlatformDictsAdmin),
  { loading: ScreenLoading },
);
const ProjectsList = dynamic(
  () => import('../projects/projects-list').then((m) => m.ProjectsList),
  { loading: ScreenLoading },
);
const ReportCalendarTab = dynamic(
  () => import('../reports/report-calendar').then((m) => m.ReportCalendarTab),
  { loading: ScreenLoading },
);
const ReportMatrixTab = dynamic(
  () => import('../reports/report-matrix').then((m) => m.ReportMatrixTab),
  { loading: ScreenLoading },
);
const ReportMonthsTab = dynamic(
  () => import('../reports/report-months').then((m) => m.ReportMonthsTab),
  { loading: ScreenLoading },
);
const ReportsList = dynamic(() => import('../reports/reports-list').then((m) => m.ReportsList), {
  loading: ScreenLoading,
});
const RolesList = dynamic(() => import('../roles/roles-list').then((m) => m.RolesList), {
  loading: ScreenLoading,
});
const StaffList = dynamic(() => import('../staff/staff-list').then((m) => m.StaffList), {
  loading: ScreenLoading,
});
const SeriesList = dynamic(() => import('../tasks/series-list').then((m) => m.SeriesList), {
  loading: ScreenLoading,
});
const TasksCalendarTab = dynamic(
  () => import('../tasks/tasks-calendar').then((m) => m.TasksCalendarTab),
  { loading: ScreenLoading },
);
const TasksList = dynamic(() => import('../tasks/tasks-list').then((m) => m.TasksList), {
  loading: ScreenLoading,
});
const AdminRequestsScreen = dynamic(
  () => import('../requests/admin-requests').then((m) => m.AdminRequestsScreen),
  { loading: ScreenLoading },
);
const RunsScreen = dynamic(() => import('../runs/runs-screen').then((m) => m.RunsScreen), {
  loading: ScreenLoading,
});
const OrgAiLogTab = dynamic(() => import('../ai/ai-log-grid').then((m) => m.OrgAiLogTab), {
  loading: ScreenLoading,
});
const AiAdminScreen = dynamic(
  () => import('../admin/ai/ai-admin-screen').then((m) => m.AiAdminScreen),
  { loading: ScreenLoading },
);
const AdminFilesScreen = dynamic(
  () => import('../afiles/afiles-screen').then((m) => m.AdminFilesScreen),
  { loading: ScreenLoading },
);
const TgAdmScreen = dynamic(() => import('../tgadm/tgadm-screen').then((m) => m.TgAdmScreen), {
  loading: ScreenLoading,
});

const AppealsScreen = dynamic(
  () => import('../site/appeals/appeals-screen').then((m) => m.AppealsScreen),
  { loading: ScreenLoading },
);

/**
 * Экран модуля на вкладке. Экраны — клиентские компоненты (данные — из API через TanStack Query),
 * поэтому оболочка показывает и соседнюю вкладку, пока палец листает вкладки свайпом. Экран модуля
 * подключается здесь по `moduleId` и вкладке; модуль без экрана — заглушка. Соседнюю вкладку оболочка рисует
 * без проверки адреса на сервере (вкладки — только видимые по правам), поэтому право на данные
 * вкладки по-прежнему проверяет API, а не скрытая вкладка.
 */
export function ModuleScreen({
  moduleId,
  tabId,
}: {
  moduleId: MenuModuleId;
  tabId: string | null;
}) {
  // «Главная»: «Сводка» и «Аналитика» (задача 2.34), «Активность» (прототип v84).
  if (moduleId === 'home') {
    if (tabId === 'analytics') return <HomeAnalyticsTab />;
    if (tabId === 'act') return <HomeActivityTab />;
    return <HomeSummaryTab />;
  }
  if (moduleId === 'kpi') return <KpiScreen tab={tabId ?? 'month'} />;
  if (moduleId === 'files') return <FilesScreen tab={tabId} />;
  if (moduleId === 'staff') {
    const tab = tabId ?? 'list';
    if (tab === 'list') return <StaffList />;
    if (tab === 'roles') return <RolesList />;
    if (tab === 'bonus') return <StaffBonusTab />;
    return <StaffList />;
  }
  if (moduleId === 'fin') return <FinanceScreen tab={tabId ?? 'all'} />;
  // «Контрагенты»: «Все», «Мои контрагенты» и «Должники».
  if (moduleId === 'cps') {
    const tab = tabId ?? 'all';
    if (tab === 'all' || tab === 'mine' || tab === 'debtors')
      return <ContractorsList key={tab} tab={tab} />;
    if (tab === 'appeals') return <AppealsScreen />;
    return <ModuleStub moduleId={moduleId} />;
  }
  if (moduleId === 'org') {
    const tab = tabId ?? 'main';
    if (tab === 'policy') return <OrgPolicyTab />;
    if (tab === 'settings') return <OrgSettingsTab />;
    if (tab === 'sub') return <OrgSubTab />;
    if (tab === 'site') return <SiteEditorTab />;
    if (tab === 'ailog') return <OrgAiLogTab />;
    return <OrgMain />;
  }
  if (moduleId === 'reports') {
    const tab = (tabId ?? 'week') as ReportListTab;
    if (REPORT_LIST_TABS.includes(tab)) return <ReportsList key={tab} tab={tab} />;
    if (tabId === 'months') return <ReportMonthsTab />;
    if (tabId === 'matrix') return <ReportMatrixTab />;
    if (tabId === 'calendar') return <ReportCalendarTab />;
    return <ModuleStub moduleId={moduleId} />;
  }
  if (moduleId === 'tasks') {
    if (tabId === 'series') return <SeriesList />;
    if (tabId === 'cal') return <TasksCalendarTab />;
    const tab = (tabId ?? 'mine') as TaskTab;
    return <TasksList key={tab} tab={TASK_TABS.includes(tab) ? tab : 'mine'} />;
  }
  // «Проекты контрагентов»: «Активные», «Все», «Мои» (задача 2.26).
  if (moduleId === 'projects') {
    const tab = (tabId ?? 'active') as ProjectTab;
    return <ProjectsList key={tab} tab={PROJECT_TABS.includes(tab) ? tab : 'active'} />;
  }
  if (moduleId === 'dicts') {
    const tab = tabId ?? 'types';
    if (tab === 'types') return <ReportTypesList />;
    if (tab === 'cal') return <DictsCalendar />;
    return <PlatformDicts />;
  }
  if (moduleId === 'kb') {
    const tab = tabId ?? 'level';
    if (tab === 'level') return <KbLevelTab />;
    if (tab === 'lessons') return <KbLessonsTab />;
    if (tab === 'arts') return <KbArticlesTab />;
    if (tab === 'team') return <KbTeamTab />;
    if (tab === 'news') return <KbNewsTab />;
    if (tab === 'video') return <KbVideoTab />;
    if (tab === 'vviews') return <VideoViewsTab admin={false} />;
    return <ModuleStub moduleId={moduleId} />;
  }
  // Админка → «Материалы для пользователей» (доработки 29.11.2026, блок 6): разделы вкладок — внутри.
  if (moduleId === 'kbadm') return <KbAdmScreen tab={tabId ?? 'steps'} />;
  if (moduleId === 'accounts') return <AccountsList />;
  if (moduleId === 'orgs') {
    if (tabId === 'act') return <OrgsActivity />;
    if (tabId === 'subs') return <OrgsSubsTab />;
    if (tabId === 'sites') return <AdminSitesTab />;
    return tabId === 'leads' ? <LeadsList /> : <OrgsList />;
  }
  if (moduleId === 'reqs') return <AdminRequestsScreen tab={tabId ?? 'new'} />;
  if (moduleId === 'afiles') return <AdminFilesScreen tab={tabId ?? 'store'} />;
  // «Витрина данных»: «Вывод», «Шаблоны», «API Токены», у Админки ещё «Журнал запросов» (по входу).
  if (moduleId === 'dm') return <DmScreen tab={tabId ?? 'out'} />;
  // «Управленческий учёт» (доработки 01.01.2027): вкладки — `src/mgmt/<вкладка>`.
  if (moduleId === 'ma') return <MgmtScreen tab={tabId ?? 'main'} />;
  if (moduleId === 'pdicts') return <PlatformDictsAdmin tabId={tabId ?? 'types'} />;
  if (moduleId === 'l10n') return <L10nList />;
  if (moduleId === 'tdocs') return <TechDocsScreen tab={tabId ?? 'about'} />;
  if (moduleId === 'runs') return <RunsScreen tab={tabId ?? 'jobs'} />;
  if (moduleId === 'ai') return <AiAdminScreen tab={tabId ?? 'conn'} />;
  if (moduleId === 'tg') return <TgAdmScreen tab={tabId ?? 'log'} />;
  return <ModuleStub moduleId={moduleId} />;
}

/**
 * Вкладки модулей, у экрана которых есть статистика — плашки-итоги над списком (ТЗ «Статистика
 * модуля»): только у них в ряду вкладок кнопка «Статистика». Экран с плашками добавляет сюда свою
 * вкладку («модуль/вкладка») и показывает плашки по `useModuleStats`.
 */
const SCREENS_WITH_PLATES: ReadonlySet<string> = new Set<string>([
  'home/',
  'home/today',
  'home/analytics',
  'home/act',
  'cps/',
  'cps/all',
  'cps/mine',
  'reports/',
  'reports/week',
  'reports/overdue',
  'reports/waiting',
  'reports/all',
  'tasks/',
  'tasks/mine',
  'tasks/byme',
  'tasks/all',
  'tasks/overdue',
  'kpi/',
  'kpi/month',
  'kpi/period',
  'kpi/missing',
  'fin/',
  'fin/all',
  'fin/tax',
  'fin/fee',
  'fin/wo',
  'projects/',
  'projects/active',
  'projects/all',
  'projects/mine',
  // «Файловый менеджер» — без плашек: вместо них панель папок (доработки 19.12.2026, П9; прототип v211).
  // «Бонусы» сотрудников (прототип v84): плашки раздела «Остатки».
  'staff/bonus',
  // Видео платформы (прототип v79: «Не просмотренные», «Не смотрел / Начал / Просмотрено»).
  'kb/video',
  'kb/vviews',
  'kbadm/vviews',
  'orgs/',
  'orgs/list',
  'orgs/act',
  'orgs/subs',
  'l10n/',
  'runs/',
  'runs/jobs',
  'ai/',
  'ai/conn',
  'tg/',
  'tg/log',
  // «Журнал запросов» Витрины данных (прототип v155 `renderDmLog`).
  'dm/log',
  // «Учёт»: списки «Операций», «Зарплаты», «Долги» и «Закрытие месяца» (прототип v229, правило Х5).
  'ma/ops',
  'ma/ops-in',
  'ma/ops-out',
  'ma/ops-tr',
  'ma/pay-docs',
  'ma/pay-pays',
  'ma/pay-time',
  'ma/pay-ppl',
  'ma/debt',
  'ma/close',
]);

const TASK_TABS: readonly TaskTab[] = ['mine', 'byme', 'all', 'overdue'];
const PROJECT_TABS: readonly ProjectTab[] = ['active', 'all', 'mine'];

export function screenHasPlates(moduleId: MenuModuleId, tabId: string | null): boolean {
  return SCREENS_WITH_PLATES.has(`${moduleId}/${tabId ?? ''}`);
}
