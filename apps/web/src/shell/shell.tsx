'use client';

import { initials, videosByTab, type MenuModuleId } from '@buhuchet/domain';
import { MeResponse } from '@buhuchet/shared';
import {
  AppFrame,
  BottomNav,
  BottomSheet,
  buttonClass,
  ConfirmDialog,
  Icon,
  linkButtonClass,
  Modal,
  PhoneMenu,
  SheetAction,
  SideFootButton,
  SideFootRow,
  SideNav,
  SideOrg,
  DockProvider,
  StatsButton,
  TabPager,
  TabRow,
  TopBar,
  TopTabs,
  useDockHost,
  useWindow,
  useWindows,
  type AddAction,
  type MaxPrefs,
  type PhoneModule,
  type ShellLink,
  type ShellModule,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ProfileLink } from './profile-link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api-client';
import { forgetConsoleTabs } from '../dm/console-store';
import { kbStateQuery } from '../kb/kb-data';
import { KbContext, useKb, useKbRuntime, type KbControls } from '../kb/kb-provider';
import { openModuleVideos } from '../kb/video/module-videos-store';
import { useModuleVideos, VideoHelpBlock } from '../kb/video/video-help';
import { VideoContext, useVideoRuntime, type VideoControls } from '../kb/video/video-window';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { newsUnreadQuery } from '../news/news-data';
import { NewsContext, useNewsRuntime, type NewsControls } from '../news/news-provider';
import {
  useWelcomeRuntime,
  WelcomeContext,
  type WelcomeControls,
} from '../onboarding/welcome-provider';
import { orgLogoQuery } from '../org/org-data';
import type { AiMineTab } from '../ai/ai-mine';
import { ProposalHost } from '../ai/proposal-host';
import { employeePhotoSrc } from '../profile/profile-photo';
import { QueryProvider } from '../query';
import { useModuleStats } from '../lists/stats';
import { ModuleScreen, screenHasPlates } from '../screens/module-screen';
import { RequestsAnywhere, RequestsButton, RequestsHost } from '../requests/requests-host';
import { SiteAppealsHost } from '../site/appeals/appeals-host';
import { ShellBell } from './bell';
import { skipNextIntro } from './brand-intro';
import { PHONE_QUERY, saveNavHidden, saveTree, saveWide, toggleTheme } from './browser';
import { Clock, SheetTop } from './clock';
import { NOBODY, ShellContext, type AddRequest } from './context';
import {
  addActions,
  APP_PATH,
  canEnter,
  isModuleId,
  lockedMe,
  MODULES,
  moduleDesc,
  moduleHref,
  parseAppPath,
  phoneModules,
  roleEditorOf,
  shellAccess,
  subLock,
  tabHref,
  tabPart,
  visibleTabs,
  type ShellAccess,
} from './modules';
import {
  AiMineDialog,
  ContractorCardHost,
  ModuleVideosHost,
  OrgProfileWindow,
  ProfileWindow,
  PastReportsHost,
  ProjectCardHost,
  useWindowsAhead,
} from './lazy-windows';
import { useTabSub } from './tab-sub';
import { MaintenanceBar } from './maintenance-bar';
import { OfflineBar } from './offline-bar';
import { MemFullHost, SubClosedScreen, SubRenewBar } from './sub-lock';
import { menuDot, useTabCounts, withTabCounts } from './tab-counts';
import { UiProviders } from './ui-providers';

export { useShell, type AddRequest } from './context';

const NextLink: ShellLink = (props) => <Link {...props} />;
/** Переход из панели «Меню» заменяет её запись в истории: «Назад» вернёт на прежнюю страницу. */
const ReplaceLink: ShellLink = (props) => <Link {...props} replace />;

function shellModule(id: MenuModuleId, access: ShellAccess, t: Translate): ShellModule {
  const def = MODULES[id];
  return {
    id,
    title: t(def.title),
    short: t(def.short),
    icon: def.icon,
    href: moduleHref(id, access),
    tabs: visibleTabs(id, access).map((tab) => {
      const label = t(tab.label);
      const group = tab.group && t(tab.group);
      return {
        id: tab.id,
        label,
        icon: tab.icon,
        href: tabHref(id, tab.id),
        ...(group ? { group, title: t('tab.grouped', { group, tab: label }) } : {}),
      };
    }),
  };
}

interface ShellProps {
  me: MeResponse;
  initialNavHidden: boolean;
  /** «На всю ширину» (выбор на этом устройстве). */
  initialWide: boolean;
  initialOpen: readonly string[];
  /** Развёрнутые на весь экран карточки и формы (выбор на этом устройстве). */
  initialMax: MaxPrefs;
  /** Момент показа страницы на сервере (мс) — часы первого показа. */
  serverNow: number;
  children: ReactNode;
}

/**
 * Рабочая страница за входом (ТЗ «Рабочая страница (work_page)» и «Мобильная навигация», прототип
 * ui/shell.js): левая панель модулей по правам и учётной политике, верхняя панель, ряд вкладок и
 * «+ Добавить»; на телефоне — нижняя панель из четырёх основных модулей, панель «Меню» с «Другими
 * модулями» и листание вкладок свайпом. Экран модуля — `children`. Модули не рисуют свои заголовки,
 * кнопки добавления и поля поиска — всё это даёт оболочка. Окна (`Modal`) и уведомления (`useToast`)
 * экраны берут из `@buhuchet/ui`: тексты и выбор «На весь экран» им даёт оболочка.
 */
export function Shell({ initialMax, ...props }: ShellProps) {
  return (
    <QueryProvider>
      <UiProviders initialMax={initialMax}>
        <ShellPage {...props} />
      </UiProviders>
    </QueryProvider>
  );
}

/** Нижняя строка окна помощи: «Открыть Базу знаний» (окно закрывается, переход заменяет его в истории) и «Закрыть». */
function HelpFooter({ kbHref }: { kbHref: string }) {
  const t = useT();
  const kb = useKb();
  const { close, leave } = useWindow();
  return (
    <>
      <Link href={kbHref} replace onClick={leave} className={buttonClass('ghost')}>
        <Icon name="grad" size="sm" />
        {t('kb.open')}
      </Link>
      <div className="flex-1" />
      <button
        type="button"
        data-kb-show-screen=""
        className={buttonClass()}
        title={t('kb.show.screen_hint')}
        onClick={() => {
          close();
          kb.showScreen();
        }}
      >
        <Icon name="play" size="sm" />
        {t('kb.show.screen')}
      </button>
      <button type="button" onClick={close} className={buttonClass('cta')}>
        {t('btn.close')}
      </button>
    </>
  );
}

/**
 * Подсказка модуля по «?» у названия (прототип v138 ui/shell.js `modHelpPop`, css/mobile.css `.mh-pop`;
 * решение заказчика 17.11.2026 «Меньше текста»): одна строка «что здесь», до четырёх действий
 * «+ Добавить» и ссылки «Показать на экране», «Видео» (если у модуля есть видео) и «Вся инструкция».
 */
function ModuleHelp({
  title,
  desc,
  actions,
  onAdd,
  onShow,
  onVideo,
  onAll,
}: {
  title: string;
  desc: string;
  actions: readonly AddAction[];
  onAdd: (actionId: string) => void;
  onShow: () => void;
  onVideo: (() => void) | null;
  onAll: () => void;
}) {
  const t = useT();
  return (
    <div data-module-help-pop="" className="flex max-w-[316px] flex-col gap-2.5 max-md:max-w-none">
      <h4 className="m-0 text-[13.5px] font-[650] text-ink">{title}</h4>
      <div className="text-[13.5px] leading-normal text-ink">{desc}</div>
      {actions.length > 0 && (
        <div className="flex flex-col items-start gap-1.5">
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              className={`${linkButtonClass()} inline-flex items-center gap-1.5 text-[13.5px] max-md:min-h-9`}
              onClick={() => onAdd(a.id)}
            >
              <Icon name={a.icon} size="sm" />
              {a.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          data-kb-show-screen=""
          className={buttonClass('default', 'sm')}
          onClick={onShow}
        >
          <Icon name="play" size="sm" />
          {t('shell.help_show')}
        </button>
        {onVideo && (
          <button
            type="button"
            data-module-help-video=""
            className={buttonClass('default', 'sm')}
            onClick={onVideo}
          >
            <Icon name="film" size="sm" />
            {t('shell.help_video')}
          </button>
        )}
        <button
          type="button"
          data-module-help-all=""
          className={buttonClass('default', 'sm')}
          onClick={onAll}
        >
          <Icon name="book" size="sm" />
          {t('shell.help_all')}
        </button>
      </div>
    </div>
  );
}

/**
 * Кнопка «Статистика» верхней панели у экрана с плашками-итогами (доработки 29.11.2026, v177): выбор
 * хранится в настройках вида пользователя для модуля, отдельно на ПК и на телефоне.
 */
function ModuleStatsButton({ moduleId }: { moduleId: MenuModuleId }) {
  const t = useT();
  const kb = useKb();
  const stats = useModuleStats(moduleId);
  return (
    <StatsButton
      stats={{
        shown: stats.shown,
        onToggle: () => {
          // «Скрыть и показать статистику модуля» в «Базе знаний» — первое использование.
          kb.hit('stats');
          stats.toggle();
        },
        label: t('shell.stats'),
        show: t('shell.stats_show'),
        hide: t('shell.stats_hide'),
      }}
    />
  );
}

function ShellPage({
  me: initialMe,
  initialNavHidden,
  initialWide,
  initialOpen,
  serverNow,
  children,
}: Omit<ShellProps, 'initialMax'>) {
  const t = useT();
  const windows = useWindows();
  const router = useRouter();
  const pathname = usePathname();
  // Куда на ПК встают «+ Добавить» и соседние кнопки (доработки 29.11.2026, v177): панель над
  // основным списком или своя строка инструментов экрана (`DockSlot`).
  const dock = useDockHost();
  const { moduleId, tabId } = parseAppPath(pathname);
  // Раздел вкладки («Уроки» → «Показы»): свои «+ Добавить» и «Статистика» (прототип v170 KBA.sub).
  const tabSub = useTabSub(moduleId && isModuleId(moduleId) ? moduleId : null, tabId);

  // Права и учётную политику меняет владелец, часто на другом устройстве: при каждом переходе меню
  // сверяется с сервером (прототип перерисовывает меню на каждом переходе). Этот же запрос продлевает
  // сеанс. Сеанс закрыт или вход больше не годится — на страницу входа.
  const [me, setMe] = useState(initialMe);
  const [shownMe, setShownMe] = useState(initialMe);
  if (shownMe !== initialMe) {
    setShownMe(initialMe);
    setMe(initialMe);
  }
  useEffect(() => {
    let cancelled = false;
    api.api.auth.me
      .$get()
      .then(async (res) => {
        if (res.status === 401 || res.status === 403) return 'out';
        if (res.status !== 200) return null;
        const fresh = lockedMe(MeResponse.parse(await res.json()));
        return canEnter(fresh) ? fresh : 'out';
      })
      .then((fresh) => {
        if (cancelled || !fresh) return;
        if (fresh === 'out') {
          skipNextIntro();
          return window.location.assign('/login');
        }
        setMe(fresh);
        // Открытый модуль пропал из меню — на первый модуль меню.
        if (moduleId && !fresh.modules.some((m) => m === moduleId)) router.replace(APP_PATH);
      })
      // Нет сети — меню остаётся прежним, данные всё равно проверяет API.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pathname, moduleId, router]);

  const access = useMemo(() => shellAccess(me), [me]);
  // Доступ закрыт по подписке у сотрудника (не владельца): вместо модулей — «Доступ закрыт».
  const staffLock = subLock(me) === 'staff';
  const menu = useMemo(() => (staffLock ? [] : me.modules), [staffLock, me.modules]);
  const counts = useTabCounts(
    menu,
    visibleTabs('cps', access).some((x) => x.id === 'appeals'),
    moduleId === 'ma' && visibleTabs('ma', access).some((x) => x.id === 'cal'),
  );
  // «Начните с Базы знаний»: точка у модуля, пока уровень 0 % (прототип kbDot).
  const kbProgress = useQuery(kbStateQuery).data?.progress;
  // Логотип в значке организации левой панели и меню телефона (доработки 29.11.2026, п. 8).
  const logoQuery = useQuery({ ...orgLogoQuery, enabled: !!me.organization, retry: false });
  // Картинка не открылась — значок здания; ссылку берём заново, только если она старше минуты
  // (иначе хранилище недоступно, и новая ссылка не откроется тоже — без запросов по кругу).
  const [logoBroken, setLogoBroken] = useState<string | null>(null);
  const logoUrl = logoQuery.data?.url ?? null;
  const orgLogo = logoUrl !== logoBroken ? logoUrl : null;
  const onLogoError = () => {
    setLogoBroken(logoUrl);
    if (Date.now() - logoQuery.dataUpdatedAt > 60_000) void logoQuery.refetch();
  };
  const kbStart = !!kbProgress && kbProgress.total > 0 && kbProgress.pct === 0;
  // Непрочитанные новости: у модуля — серая точка (новости не требуют действия, прототип v138), красный
  // счётчик — только у вкладки «Новости» (прототип kbTabs).
  const newsUnread = useQuery({ ...newsUnreadQuery, enabled: menu.includes('kb') }).data ?? 0;
  const modules = useMemo(
    () =>
      menu.map((id) => {
        const m = withTabCounts(shellModule(id, access, t), counts[id]);
        if (id !== 'kb') return m;
        if (newsUnread) {
          const count = { value: newsUnread, tone: 'red' as const, title: t('news.badge') };
          return {
            ...m,
            count: {
              value: '',
              dot: true,
              tone: 'gray' as const,
              title: t('news.dot', { n: newsUnread }),
            },
            tabs: m.tabs.map((tab) => (tab.id === 'news' ? { ...tab, count } : tab)),
          };
        }
        return kbStart ? { ...m, count: { value: '', dot: true, title: t('kb.dot') } } : m;
      }),
    [menu, access, t, counts, kbStart, newsUnread],
  );
  const current = modules.find((m) => m.id === moduleId) ?? null;
  const currentTab = current?.tabs.find((tab) => tab.id === tabId) ?? null;
  const phone = useMemo(() => {
    const split = phoneModules(menu, access.admin);
    const pick = (id: MenuModuleId, title: string): PhoneModule => {
      const m = modules.find((x) => x.id === id)!;
      return { id, title, icon: m.icon, href: m.href, count: m.count };
    };
    return {
      bottom: split.bottom.map((id) => pick(id, t(MODULES[id].short))),
      // В «Других модулях» число новых файлов от контрагентов не показывается (прототип v112
      // renderSheet: у «Файлового менеджера» значка нет, только в левой и нижней панели).
      other: split.other.map((id) => {
        // Короткие названия, как в левой панели (прототип v138 `m.short||m.title`).
        const m = pick(id, t(MODULES[id].short));
        return id === 'files' ? { ...m, count: undefined } : m;
      }),
    };
  }, [menu, access.admin, modules, t]);

  const [navHidden, setNavHidden] = useState(initialNavHidden);
  const [wide, setWide] = useState(initialWide);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set(initialOpen));
  const [sheetOpen, setSheetOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [addRequest, setAddRequest] = useState<AddRequest | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [aiMine, setAiMine] = useState<{ tab: AiMineTab; n: number; open: boolean }>({
    tab: 'conn',
    n: 0,
    open: false,
  });
  const openAi = (tab: AiMineTab) => setAiMine((v) => ({ tab, n: v.n + 1, open: true }));
  useWindowsAhead();
  const canAi = Boolean(me.employee) && access.can('aiOwn');
  const [orgOpen, setOrgOpen] = useState(false);
  /** Выход ждёт ответа «Выйти без сохранения?»; `replace` — выход из панели «Меню». */
  const [askLogout, setAskLogout] = useState<{ replace: boolean } | null>(null);

  // Смена модуля или вкладки очищает поиск и забытый запрос «Добавить» (ТЗ «Общий поиск»).
  const route = `${moduleId}/${tabId}`;
  const [shownRoute, setShownRoute] = useState(route);
  if (shownRoute !== route) {
    setShownRoute(route);
    setSearch('');
    setAddRequest(null);
  }

  // Окно стало шире телефона — панели «Меню» там нет.
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const change = () => {
      if (!query.matches) setSheetOpen(false);
    };
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);

  const actions: AddAction[] = current
    ? addActions(
        current.id as MenuModuleId,
        access,
        tabPart(current.id as MenuModuleId, tabId ?? current.tabs[0]?.id ?? null, tabSub),
      ).map((a) => ({
        id: a.id,
        label: t(a.label),
        icon: a.icon,
        sub: a.sub && t(a.sub),
        badge: a.beta ? t('add.beta') : undefined,
        separate: a.separate,
        sep: a.sep,
      }))
    : [];

  const toggleNav = () => {
    // На телефоне «Меню» выдвигает снизу панель с остальными модулями.
    if (window.matchMedia(PHONE_QUERY).matches) {
      setSheetOpen(true);
      return;
    }
    setNavHidden((hidden) => {
      saveNavHidden(!hidden);
      return !hidden;
    });
  };

  const toggleWide = () => {
    setWide((on) => {
      saveWide(!on);
      return !on;
    });
  };

  const toggleBranch = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveTree(next);
      return next;
    });
  };

  /** Выйти; из панели «Меню» — заменяя её запись в истории, чтобы «Назад» не вернул к панели. */
  const logout = async (replace: boolean) => {
    setLeaving(true);
    try {
      await api.api.auth.logout.$post();
    } finally {
      forgetConsoleTabs();
      // Выход — сразу страница входа, без заставки (прототип v78: заставка — при входе, не при выходе).
      skipNextIntro();
      if (replace) window.location.replace('/login');
      else window.location.assign('/login');
    }
  };
  /**
   * В открытой форме несохранённые изменения — сначала «Выйти без сохранения?» (ТЗ «Панель модулей»,
   * решение заказчика 26.10.2026 — docs/deviations.md, п. 27).
   */
  const requestLogout = (replace = false) => {
    if (windows.hasUnsavedForm()) setAskLogout({ replace });
    else void logout(replace);
  };

  const title = current?.title ?? '';
  const desc = current ? t(moduleDesc(current.id as MenuModuleId, access)) : '';
  const state = useMemo(
    () => ({
      search,
      clearSearch: () => setSearch(''),
      addRequest,
      clearAddRequest: () => setAddRequest(null),
      access,
      userId: me.user.id,
      employeeId: me.employee?.id ?? null,
      acting: me.employee?.actingFor ?? NOBODY,
      editor: roleEditorOf(me),
      openProfile: () => setProfileOpen(true),
      openAiAccess: () => setAiMine((v) => ({ tab: 'acc', n: v.n + 1, open: true })),
    }),
    [search, addRequest, setAddRequest, access, me, setProfileOpen, setAiMine],
  );
  // «База знаний»: «Перейти» у шага, полоса урока, отметки шагов (задача 2.30).
  const tabHrefOf = useCallback(
    (module: MenuModuleId, tab?: string) => {
      if (!me.modules.includes(module)) return null;
      return tab && visibleTabs(module, access).some((x) => x.id === tab)
        ? tabHref(module, tab)
        : moduleHref(module, access);
    },
    [me.modules, access],
  );
  const kb = useKbRuntime({
    moduleId,
    screen: current ? [current.id, tabId ?? current.tabs[0]?.id].filter(Boolean).join('.') : null,
    tabHrefOf,
    hrefOf: (module) => (isModuleId(module) ? tabHrefOf(module) : null),
    tabsOf: (module) =>
      isModuleId(module)
        ? visibleTabs(module, access).map((x) => ({ id: x.id, label: t(x.label) }))
        : [],
    onAdd: useCallback(
      (module: MenuModuleId, actionId: string, variant?: string) => {
        const action = addActions(module, access).find((a) => a.id === actionId);
        if (!action) return;
        setAddRequest((prev) => ({
          moduleId: module,
          actionId,
          label: t(action.label),
          n: (prev?.n ?? 0) + 1,
          variant,
        }));
      },
      [access, t],
    ),
    onProfile: useCallback(() => setProfileOpen(true), [setProfileOpen]),
    onPhoneMenu: useCallback(() => setSheetOpen(true), [setSheetOpen]),
    kbHref: moduleHref('kb', access),
    lessonsHref: tabHref('kb', 'lessons'),
    userId: me.user.id,
    current: current
      ? {
          id: current.id,
          title,
          desc,
          tabs: current.tabs.map((x) => ({ id: x.id, label: x.label, href: x.href })),
          add: actions,
        }
      : null,
  });
  // Приветствие и опросник: после входа — вместо «Что нового», если нужно (задача 2.33).
  const welcome = useWelcomeRuntime({
    access,
    modules: menu,
    homeHref: moduleHref('home', access),
    lessonsHref: tabHref('kb', 'lessons'),
  });
  // «Новости»: окно новости и «Что нового» после входа (задача 2.32).
  const news = useNewsRuntime({
    tabHrefOf,
    openArticle: kb.controls.openArticle,
    newsHref: tabHref('kb', 'news'),
    lessonsHref: tabHref('kb', 'lessons'),
    welcomeFirst: welcome.atLogin,
  });
  // Видео платформы (решение заказчика 08.11.2026, прототип v79): окно видео, «▶» в верхней панели.
  const video = useVideoRuntime({
    hrefOf: (module) => (isModuleId(module) ? tabHrefOf(module) : null),
    currentModule: moduleId,
    openArticle: (id) => kb.controls.openArticle({ id }),
    videoTabHref: tabHrefOf('kb', 'video'),
    goTo: (href) => router.replace(href),
  });
  const moduleVideos = useModuleVideos(moduleId);
  // «Видео» в «?»: один ролик или ролики без вкладок — сразу окно видео, иначе список (прототип v229 `vidModGo`).
  const openModuleVideo = () => {
    const tabs = (current?.tabs ?? []).map(({ id, label }) => ({ id, label }));
    const list = videosByTab(moduleVideos, tabs, tabId);
    if (moduleId && list.length > 1 && moduleVideos.some((v) => v.tab)) {
      return openModuleVideos({ module: moduleId, title, tabs, tab: tabId });
    }
    const first = list[0]?.video ?? moduleVideos[0];
    if (first) video.controls.open(first.id);
  };
  const openHelp = () => {
    if (!moduleId || !isModuleId(moduleId)) return setHelpOpen(true);
    void kb.controls.help(moduleId).then((found) => {
      if (!found) setHelpOpen(true);
    });
  };

  /** «+ Добавить»: способ добавления открывает экран модуля (кнопка ряда вкладок и подсказка «?»). */
  const requestAdd = (actionId: string) => {
    if (!current) return;
    setAddRequest((prev) => ({
      moduleId: current.id,
      actionId,
      label: actions.find((a) => a.id === actionId)?.label ?? '',
      n: (prev?.n ?? 0) + 1,
    }));
  };

  const mode = access.admin ? t('shell.mode.admin') : '';
  const shortTitle = current?.short ?? title;
  const fullName = me.employee?.fullName ?? t('profile.platform_admin');
  // Своё фото профиля в левой панели и меню телефона (доработки 20.12.2026, П6).
  const myPhoto = me.employee ? employeePhotoSrc(me.employee.id, me.employee.photo) : null;

  return (
    <ShellContext.Provider value={state}>
      <RequestsAnywhere on={!!me.organization && !access.admin}>
        <KbProviders
          kb={kb.controls}
          news={news.controls}
          welcome={welcome.controls}
          video={video.controls}
        >
          <DockProvider value={dock}>
            <AppFrame
              navHidden={navHidden}
              wide={wide}
              paneLabel={title}
              pageKey={`${moduleId ?? ''}/${tabId ?? ''}`}
              side={
                <SideNav
                  mode={mode}
                  modules={modules}
                  activeModule={moduleId}
                  activeTab={tabId}
                  openIds={openIds}
                  onToggle={toggleBranch}
                  labels={{
                    nav: t('shell.modules'),
                    expand: t('shell.expand_tabs'),
                    collapse: t('shell.collapse_tabs'),
                  }}
                  Link={NextLink}
                  footer={
                    <>
                      {me.organization && (
                        <SideOrg
                          logo={orgLogo}
                          onLogoError={onLogoError}
                          name={me.organization.name}
                          sub={
                            me.organization.inn
                              ? t('shell.org_inn', { inn: me.organization.inn })
                              : ''
                          }
                          title={t('shell.org_profile')}
                          onClick={() => setOrgOpen(true)}
                        />
                      )}
                      <SideFootRow>
                        <SideFootButton
                          icon="user"
                          photo={myPhoto ? { src: myPhoto, initials: initials(fullName) } : null}
                          label={t('shell.profile_short')}
                          title={t('profile.title')}
                          onClick={() => setProfileOpen(true)}
                        />
                        <SideFootButton
                          icon="logout"
                          label={t('shell.logout_short')}
                          title={t('shell.logout')}
                          onClick={() => requestLogout()}
                          disabled={leaving}
                        />
                      </SideFootRow>
                    </>
                  }
                />
              }
              topBar={
                <TopBar
                  title={shortTitle}
                  fullTitle={currentTab ? `${title} · ${currentTab.label}` : title}
                  menu={{
                    label: t('shell.menu'),
                    onClick: toggleNav,
                    panel: {
                      label: t(navHidden ? 'shell.nav_expand' : 'shell.nav_collapse'),
                      expanded: !navHidden,
                    },
                    // Непрочитанные новости — обычная точка у «Меню», цветная — только у показателей
                    // (прототип renderSheetDot).
                    ...menuDot(phone.other),
                  }}
                  info={{
                    label: t('shell.help_here_label'),
                    title: t('shell.help_here'),
                    content: (close) => (
                      <ModuleHelp
                        title={title}
                        desc={desc}
                        // До четырёх действий «+ Добавить» (прототип v138 `modHelpPop`).
                        actions={actions.slice(0, 4)}
                        onAdd={(actionId) => {
                          close();
                          requestAdd(actionId);
                        }}
                        onShow={() => {
                          close();
                          kb.controls.showScreen();
                        }}
                        onVideo={
                          moduleVideos.length
                            ? () => {
                                close();
                                openModuleVideo();
                              }
                            : null
                        }
                        onAll={() => {
                          close();
                          // Фокус — на «?»: окно помощи после закрытия вернёт его сюда, а не в никуда
                          // (кнопки окошка к тому времени уже нет).
                          document.querySelector<HTMLElement>('header [data-module-help]')?.focus();
                          openHelp();
                        }}
                      />
                    ),
                  }}
                  search={{
                    value: search,
                    onChange: (value) => {
                      setSearch(value);
                      if (value.trim()) kb.controls.hit('search');
                    },
                    placeholder: t('shell.search'),
                    openLabel: t('shell.search_open'),
                  }}
                  tabs={
                    current && current.tabs.length > 0 ? (
                      <TopTabs
                        tabs={current.tabs}
                        activeTab={tabId}
                        label={title}
                        more={t('shell.tabs_more')}
                        moreTitle={(names) => t('shell.tabs_more_title', { names })}
                        Link={NextLink}
                      />
                    ) : null
                  }
                  clock={<Clock initial={serverNow} />}
                  stats={
                    current &&
                    screenHasPlates(
                      current.id as MenuModuleId,
                      tabPart(current.id as MenuModuleId, tabId, tabSub),
                    ) ? (
                      <ModuleStatsButton moduleId={current.id as MenuModuleId} />
                    ) : null
                  }
                  wide={{
                    on: wide,
                    label: t(wide ? 'shell.wide_off' : 'shell.wide_on'),
                    onToggle: toggleWide,
                  }}
                  bell={
                    me.organization ? (
                      <>
                        <RequestsButton />
                        <ShellBell />
                      </>
                    ) : (
                      <ShellBell />
                    )
                  }
                  theme={{
                    label: t('shell.theme'),
                    title: t('shell.theme_title'),
                    onToggle: toggleTheme,
                  }}
                />
              }
              bottomNav={
                <BottomNav
                  modules={phone.bottom}
                  active={moduleId}
                  label={t('shell.modules')}
                  Link={NextLink}
                />
              }
              sheet={
                <BottomSheet
                  open={sheetOpen}
                  onClose={() => setSheetOpen(false)}
                  label={t('shell.menu')}
                >
                  {(leave) => (
                    <PhoneMenu
                      modules={phone.other}
                      active={moduleId}
                      label={t('shell.other_modules')}
                      top={<SheetTop onClose={() => setSheetOpen(false)} leave={leave} />}
                      // Выбор модуля закрывает панель; уже открытый модуль — просто закрывает.
                      onSelect={(e, m) => {
                        if (m.href === pathname) {
                          e.preventDefault();
                          setSheetOpen(false);
                        } else {
                          leave();
                        }
                      }}
                      Link={ReplaceLink}
                      footer={
                        <>
                          {me.organization && (
                            <SideOrg
                              logo={orgLogo}
                              onLogoError={onLogoError}
                              name={me.organization.name}
                              sub={t('shell.org_profile')}
                              title={t('shell.org_profile')}
                              onClick={() => {
                                setSheetOpen(false);
                                setOrgOpen(true);
                              }}
                            />
                          )}
                          <SheetAction
                            icon="user"
                            avatar={initials(fullName)}
                            photo={myPhoto}
                            label={t('profile.title')}
                            sub={fullName}
                            onClick={() => {
                              setSheetOpen(false);
                              setProfileOpen(true);
                            }}
                          />
                          <SheetAction
                            icon="logout"
                            label={t('shell.logout')}
                            onClick={() => {
                              leave();
                              requestLogout(true);
                            }}
                            disabled={leaving}
                          />
                        </>
                      }
                    />
                  )}
                </BottomSheet>
              }
            >
              {current && (
                <TabRow
                  dock={dock.target}
                  tabs={current.tabs}
                  activeTab={tabId}
                  label={title}
                  addActions={actions}
                  addLabel={t('btn.add')}
                  onAdd={requestAdd}
                  Link={NextLink}
                />
              )}
              <OfflineBar />
              <MaintenanceBar />
              <SubRenewBar access={access} />
              {staffLock ? (
                <SubClosedScreen />
              ) : current ? (
                <TabPager
                  tabs={current.tabs.map((tab) => tab.id)}
                  activeTab={tabId}
                  scope={current.id}
                  renderTab={(tab) => (
                    <ModuleScreen moduleId={current.id as MenuModuleId} tabId={tab} />
                  )}
                  onSwipe={(tab) => {
                    kb.controls.hit('swipe');
                    router.replace(tabHref(current.id as MenuModuleId, tab), { scroll: false });
                  }}
                >
                  {children}
                </TabPager>
              ) : (
                children
              )}
            </AppFrame>
          </DockProvider>
          {kb.overlays}
          {news.overlays}
          {welcome.overlays}
          <ModuleVideosHost />
          {video.overlays}
          {me.organization ? <ContractorCardHost /> : null}
          <RequestsHost />
          <ProposalHost />
          {me.organization ? <SiteAppealsHost /> : null}
          {me.organization ? <MemFullHost access={access} /> : null}
          {me.organization ? <ProjectCardHost /> : null}
          {me.organization ? <PastReportsHost /> : null}
          {/* «?» без статьи о модуле — описание модуля (прототип kb.js kbHelp). */}
          <Modal
            open={helpOpen}
            onClose={() => setHelpOpen(false)}
            size="mid"
            title={title}
            sub={t('kb.title')}
            footer={<HelpFooter kbHref={moduleHref('kb', access)} />}
          >
            <VideoHelpBlock module={moduleId} />
            <p className="m-0 leading-[1.6]">{desc}</p>
            <p className="m-0 text-muted">{t('kb.no_article')}</p>
          </Modal>
          <ProfileLink
            onOpen={(view) =>
              view !== 'profile' && canAi
                ? openAi(view === 'ai' ? 'conn' : 'log')
                : setProfileOpen(true)
            }
          />
          <ProfileWindow
            open={profileOpen}
            onClose={() => setProfileOpen(false)}
            me={me}
            // Без права блок остаётся: в нём причина и видео вместо кнопки (версия 224, П3).
            onAi={me.employee ? () => openAi('conn') : undefined}
          />
          {canAi && me.employee && me.organization ? (
            <AiMineDialog
              key={aiMine.n}
              open={aiMine.open}
              start={aiMine.tab}
              onClose={() => setAiMine((v) => ({ ...v, open: false }))}
              sub={`${me.employee.shortName} · ${me.organization.name}`}
            />
          ) : null}
          {me.organization && (
            <OrgProfileWindow
              open={orgOpen}
              onClose={() => setOrgOpen(false)}
              name={me.organization.name}
              canEdit={access.can('org')}
            />
          )}
          <ConfirmDialog
            open={askLogout !== null}
            onClose={() => setAskLogout(null)}
            title={t('shell.logout_discard_title')}
            text={t('shell.logout_discard_text')}
            ok={t('shell.logout_discard_ok')}
            danger
            onConfirm={() => void logout(askLogout?.replace ?? false)}
          />
        </KbProviders>
      </RequestsAnywhere>
    </ShellContext.Provider>
  );
}

/** Управление «Базой знаний», «Новостями», приветствием и окном видео для экранов модулей (задачи 2.30, 2.32, 2.33). */
function KbProviders({
  kb,
  news,
  welcome,
  video,
  children,
}: {
  kb: KbControls;
  news: NewsControls;
  welcome: WelcomeControls;
  video: VideoControls;
  children: ReactNode;
}) {
  return (
    <KbContext.Provider value={kb}>
      <NewsContext.Provider value={news}>
        <WelcomeContext.Provider value={welcome}>
          <VideoContext.Provider value={video}>{children}</VideoContext.Provider>
        </WelcomeContext.Provider>
      </NewsContext.Provider>
    </KbContext.Provider>
  );
}
