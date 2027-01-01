'use client';

import type { MenuModuleId } from '@buhuchet/domain';
import type { KpiMissingSummary } from '@buhuchet/shared';
import type { ShellCount, ShellModule } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { missingSummaryQuery } from '../kpi/kpi-data';
import { contractorTabCountsQuery } from '../contractors/contractor-data';
import { sentCountQuery } from '../files/sent-data';
import { finSummaryQuery } from '../finance/journal-data';
import { aiAdminSummaryQuery } from '../admin/ai/ai-admin-data';
import { leadSummaryQuery } from '../admin/leads-data';
import { subsSummaryQuery } from '../admin/subs-data';
import { adminRequestCountsQuery } from '../requests/requests-data';
import { storageSummaryQuery } from '../afiles/afiles-data';
import { mgmtLateQuery } from '../mgmt/cal/data';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { videoAdminStatusValuesQuery } from '../kb/video/video-data';
import { newsDraftsCountQuery } from '../news/news-data';
import { pdictsTabCountsQuery } from '../platform-dicts/pdicts-data';
import { projectTabCountsQuery } from '../projects/projects-data';
import { reportTabCountsQuery } from '../reports/reports-data';
import { appealCountsQuery } from '../site/appeals/appeals-data';
import { staffTabCountsQuery } from '../staff/staff-data';
import { taskTabCountsQuery } from '../tasks/tasks-data';

/** Числа у вкладок модулей: модуль → вкладка → счётчик. */
export type TabCounts = Partial<Record<MenuModuleId, Partial<Record<string, ShellCount>>>>;

/**
 * Счётчики вкладок модулей меню (прототип: `count` у вкладок, например staffTabs; их видно и в ряду
 * вкладок, и в левой панели). Счётчики есть у модулей с экранами — у «Контрагентов», «Отчетов для сдачи»,
 * «Сотрудников», «Задач», «Проектов и услуг» в «Финансовых операциях», «Проектов контрагентов», «Показателей контрагентов» («Не заполнено»), у «Запросов» «Справочников
 * платформы», черновики «Новостей» и «Видео» и новые «Заявки» в Админке; у остальных их добавят их экраны. Запрос — только для
 * модулей, доступных пользователю (`appealsOn` — видна ли вкладка «Обращения с сайта»); пока ответа нет или запрос не удался — вкладки без чисел.
 */
export function useTabCounts(
  modules: readonly MenuModuleId[],
  appealsOn = false,
  mgmtOn = false,
): TabCounts {
  const t = useT();
  const cps = useQuery({ ...contractorTabCountsQuery, enabled: modules.includes('cps') });
  // «Обращения с сайта» — новых обращений (прототип v212: `count: sapNew()`).
  const appeals = useQuery({ ...appealCountsQuery, enabled: modules.includes('cps') && appealsOn });
  const reports = useQuery({ ...reportTabCountsQuery, enabled: modules.includes('reports') });
  const staff = useQuery({ ...staffTabCountsQuery, enabled: modules.includes('staff') });
  const tasks = useQuery({ ...taskTabCountsQuery, enabled: modules.includes('tasks') });
  const fin = useQuery({ ...finSummaryQuery, enabled: modules.includes('fin') });
  const projects = useQuery({ ...projectTabCountsQuery, enabled: modules.includes('projects') });
  const kpi = useQuery({ ...missingSummaryQuery, enabled: modules.includes('kpi') });
  const pdicts = useQuery({ ...pdictsTabCountsQuery, enabled: modules.includes('pdicts') });
  const kbadm = useQuery({ ...newsDraftsCountQuery, enabled: modules.includes('kbadm') });
  const videoStatus = useQuery({
    ...videoAdminStatusValuesQuery,
    enabled: modules.includes('kbadm'),
  });
  const leads = useQuery({ ...leadSummaryQuery, enabled: modules.includes('orgs') });
  const subs = useQuery({ ...subsSummaryQuery, enabled: modules.includes('orgs') });
  // Счётчику «Проверки хранилища» хватает сводки минутной давности: экран «Хранилище» берёт свежую.
  const storage = useQuery({
    ...storageSummaryQuery,
    staleTime: 60_000,
    enabled: modules.includes('afiles'),
  });
  const sent = useQuery({ ...sentCountQuery, enabled: modules.includes('files') });
  const reqs = useQuery({
    ...adminRequestCountsQuery,
    enabled: modules.includes('reqs') || modules.includes('pdicts'),
  });
  // «Подключения» ИИ — сколько действует (прототип v221 `aiAdmTabs`).
  const ai = useQuery({ ...aiAdminSummaryQuery, enabled: modules.includes('ai') });
  // «Платёжный календарь» «Учёта» — сколько просрочено к оплате; считается, пока «Учёт» открыт.
  const mgmt = useQuery({ ...mgmtLateQuery, enabled: mgmtOn });
  return useMemo(
    () => ({
      ...(mgmt.data?.late ? { ma: { cal: { value: mgmt.data.late, tone: 'red' as const } } } : {}),
      ...(cps.data || appeals.data
        ? {
            cps: {
              ...cps.data,
              ...(appeals.data?.new ? { appeals: { value: appeals.data.new } } : {}),
            },
          }
        : {}),
      ...(reports.data ? { reports: reports.data } : {}),
      ...(staff.data ? { staff: staff.data } : {}),
      ...(tasks.data ? { tasks: tasks.data } : {}),
      // «Проекты и услуги» — неоплаченные разовые услуги (прототип finTabs: `count` вкладки `proj`).
      ...(fin.data?.proj ? { fin: { proj: { value: fin.data.proj.open } } } : {}),
      ...(projects.data ? { projects: projects.data } : {}),
      ...(kpi.data ? { kpi: { missing: kpiMissingCount(t, kpi.data) } } : {}),
      // «Запросы» «Справочников платформы» — новых запросов на добавление (прототип v169 `pdTabs`).
      ...(pdicts.data || reqs.data
        ? {
            pdicts: {
              ...pdicts.data,
              ...(reqs.data ? { requests: { value: reqs.data.dictNew } } : {}),
            },
          }
        : {}),
      ...(kbadm.data || videoStatus.data
        ? { kbadm: { ...kbadm.data, ...videoDrafts(t, videoStatus.data) } }
        : {}),
      // «Заявки» — новых заявок с сайта (прототип registry.js: `count: leadNew()`).
      // «Подписки» — чеков на проверке (прототип v154 registry.js: `count: subWaitN()`).
      ...(leads.data || subs.data
        ? {
            orgs: {
              ...(leads.data ? { leads: { value: leads.data.fresh } } : {}),
              ...(subs.data ? { subs: { value: subs.data.pending } } : {}),
            },
          }
        : {}),
      // «Запросы» Админки — у «Новые» и «В работе» (прототип v169 `reqAdmTabs`: `count` у new, work).
      ...(reqs.data
        ? {
            reqs: {
              ...(reqs.data.new ? { new: { value: reqs.data.new } } : {}),
              ...(reqs.data.work ? { work: { value: reqs.data.work } } : {}),
            },
          }
        : {}),
      // «Проверка хранилища» — расхождений последней сверки (прототип `afTabs`: `count: afDiffN() || ''`).
      ...(storage.data?.diff ? { afiles: { check: { value: storage.data.diff } } } : {}),
      ...(ai.data
        ? {
            ai: {
              conn: { value: ai.data.live },
              // Предложения моего ИИ, которые ждут «Принять» (прототип v221 `aiAdmTabs`).
              ...(ai.data.waiting.length
                ? { acc: { value: ai.data.waiting.length, tone: 'red' as const } }
                : {}),
            },
          }
        : {}),
      // «Файлы от контрагентов» — новых файлов (прототип v112 `filesTabs`: `count: sntNew() || null`).
      ...(sent.data ? { files: { sent: { value: sent.data, title: t('files.sent.badge') } } } : {}),
    }),
    [
      cps.data,
      appeals.data,
      reports.data,
      staff.data,
      tasks.data,
      fin.data,
      projects.data,
      kpi.data,
      pdicts.data,
      kbadm.data,
      videoStatus.data,
      leads.data,
      subs.data,
      storage.data,
      ai.data,
      sent.data,
      reqs.data,
      mgmt.data,
      t,
    ],
  );
}

/** Черновики «Видео» Админки (прототип kbAdmTabs: `count` вкладки `video`); нет — без числа. */
function videoDrafts(
  t: Translate,
  values: { items: readonly { value: string; count: number }[] } | undefined,
): Partial<Record<string, ShellCount>> {
  const drafts = values?.items.find((v) => v.value === t('video.st.draft'))?.count ?? 0;
  return drafts ? { video: { value: drafts } } : {};
}

/**
 * «Не заполнено» модуля «Показатели контрагентов» (прототип kMissBadge, kpiTabs): контрагентов с
 * незаполненными месяцами; красное — есть просроченные, жёлтое — срок ещё не прошёл, ноль — серый.
 */
export function kpiMissingCount(t: Translate, s: KpiMissingSummary): ShellCount {
  if (s.count === 0) return { value: 0 };
  return s.overdue
    ? { value: s.count, tone: 'red', title: t('kpi.badge.overdue') }
    : { value: s.count, tone: 'yellow', title: t('kpi.badge.soon') };
}

/**
 * Вкладка, чей цветной счётчик показывается и у самого модуля — в левой панели, в нижней панели
 * телефона и в «Других модулях» (прототип ui/shell.js: у «Отчетов для сдачи» — просроченные, у
 * «Показателей» — kMissBadge).
 */
const MODULE_COUNT_TAB: Partial<Record<MenuModuleId, string>> = {
  reports: 'overdue',
  kpi: 'missing',
  files: 'sent',
};

/**
 * Модули, у которых счётчик вкладки виден и без цвета (прототип ui/shell.js: новые файлы от
 * контрагентов у «Файлового менеджера» — обычный счётчик).
 */
const MODULE_PLAIN_COUNT: ReadonlySet<MenuModuleId> = new Set(['files']);

/** Модуль меню с числами у вкладок. */
export function withTabCounts(
  module: ShellModule,
  counts: Partial<Record<string, ShellCount>> | undefined,
): ShellModule {
  if (!counts) return module;
  const tab = MODULE_COUNT_TAB[module.id as MenuModuleId];
  const own = tab ? counts[tab] : undefined;
  return {
    ...module,
    // У модуля — только ненулевой цветной счётчик (прототип: `cn.overdue ? badge : ''`), у «Файлового
    // менеджера» — и без цвета.
    ...(own?.value && (own.tone || MODULE_PLAIN_COUNT.has(module.id as MenuModuleId))
      ? { count: own }
      : {}),
    tabs: module.tabs.map((tab) => {
      const count = counts[tab.id];
      return count ? { ...tab, count } : tab;
    }),
  };
}

/**
 * Точка на «Меню» телефона (прототип renderSheetDot): у модуля из «Других модулей» цветной счётчик —
 * точка его цвета (незаполненные показатели); иначе точка модуля с точкой («Начните с Базы знаний»).
 */
export function menuDot(others: readonly { title: string; count?: ShellCount | undefined }[]): {
  dot?: string;
  dotTone?: 'red' | 'yellow';
} {
  // Серая точка непрочитанных новостей (прототип v138) — не счётчик: у «Меню» она синяя, как «начните».
  for (const m of others) {
    const tone = m.count?.tone;
    if (m.count?.value && (tone === 'red' || tone === 'yellow')) {
      return { dot: m.count.title ?? m.title, dotTone: tone };
    }
  }
  const title = others.find((m) => m.count?.dot)?.count?.title;
  return title ? { dot: title } : {};
}
