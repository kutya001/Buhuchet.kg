import {
  BELL_MA_TABS,
  BELL_REPORT_TABS,
  bellAgo,
  bellDayGroup,
  type BellAgo,
  type BellKind,
} from '@buhuchet/domain';
import type { BellItem } from '@buhuchet/shared';
import type { BellRowView, IconName } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import { presetHref } from '../lists/preset';
import { APP_PATH, tabHref } from './modules';

/*
 * Колокольчик (доработки 16.11.2026, блок 3; прототип v123 `ui/bell-panel.js`): строка для показа и
 * куда ведёт нажатие — чистыми функциями (тесты — `bell-model.test.ts`).
 */

/** Значок строки — по фильтру, у отдельных событий свой (прототип `BELL_IC`, `BELL_EV_IC`). */
const KIND_ICON: Record<BellKind, IconName> = {
  reports: 'file',
  tasks: 'task',
  files: 'folder',
  money: 'wallet',
  news: 'grad',
  other: 'info',
  req: 'msg',
};
const EVENT_ICON: Readonly<Record<string, IconName>> = {
  login_locked: 'lock',
  lead: 'user',
  broadcast: 'send',
  cp_tg_request: 'tg',
  cp_question: 'chat',
  cp_msg: 'chat',
  site_appeal: 'msg',
  site_appeal_rep: 'msg',
  site_appeal_as: 'msg',
  page_closed: 'ban',
  nudge: 'clock',
  day_dues: 'calendar',
  week: 'calendar',
  profile_fill: 'image',
  profile_ask: 'image',
  ai_prop: 'spark',
  ai_act: 'spark',
  ma_slip: 'wallet',
  ma_due: 'calendar',
  ma_intern: 'users',
};

export function bellAgoText(t: Translate, ago: BellAgo): string {
  switch (ago.kind) {
    case 'now':
      return t('bell.at.now');
    case 'min':
      return t('bell.at.min', { n: ago.n });
    case 'today':
      return ago.hm;
    case 'yesterday':
      return t('bell.at.yesterday', { hm: ago.hm });
    case 'date':
      return `${ago.date} ${ago.hm}`;
  }
}

/** Строка для показа: контрагент и фраза — простым текстом (React экранирует), время — по Бишкеку. */
export function bellRowView(t: Translate, x: BellItem, now: Date): BellRowView {
  const at = new Date(x.at);
  return {
    id: x.id,
    icon: EVENT_ICON[x.event] ?? KIND_ICON[x.kind],
    contractor: x.contractor?.name ?? null,
    text: x.text,
    at: bellAgoText(t, bellAgo(at, now)),
    group: t(`bell.group.${bellDayGroup(at, now)}`),
    read: x.read,
  };
}

/** Что делает нажатие строки: адрес, карточка контрагента или ничего (незнакомый вид). */
export type BellGo =
  | { kind: 'href'; href: string }
  | { kind: 'contractor'; id: string; tab: 'main' | 'money' | 'fee' | 'files'; sent?: boolean }
  | { kind: 'request'; id: string }
  | { kind: 'ai_prop'; id: string }
  | { kind: 'profile' }
  | { kind: 'ai_mine' }
  | { kind: 'gone' }
  | null;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Куда ведёт строка (прототип `bellGo`; виды — договорённость с потоком Т, `BELL_TARGETS`). Отчёт и
 * задача открываются, как ссылка «Открыть» из сообщения бота: списком с карточкой записи.
 */
export function bellGoOf(
  open: BellItem['open'],
  ctx: {
    employeeId: string | null;
    reportsAll: boolean;
    tasks: boolean;
    contractors: boolean;
  },
): BellGo {
  if (!open) return null;
  const { id } = open;
  const record = UUID.test(id);
  const card = (tab: 'main' | 'money' | 'fee' | 'files', sent?: boolean): BellGo =>
    record && ctx.contractors ? { kind: 'contractor', id, tab, sent } : { kind: 'gone' };
  // ОТКЛОНЕНИЕ: docs/deviations.md#И-11 — отчёт, задача, новость, сотрудник и заявка открываются
  // списком модуля с карточкой (`?report=`, `?task=`, `?news=`, `?employee=`, `?lead=`).
  switch (open.kind) {
    case 'report':
      return record ? { kind: 'href', href: `${tabHref('reports', 'all')}?report=${id}` } : null;
    case 'task':
      return record && ctx.tasks
        ? { kind: 'href', href: `${tabHref('tasks', 'mine')}?task=${id}` }
        : { kind: 'gone' };
    case 'contractor':
      return card('main');
    case 'cp_money':
      return card('money');
    case 'cp_fee':
      return card('fee');
    case 'cp_sent':
      return card('files', true);
    // «Сроки на сегодня»: «Отчёты для сдачи» → «В этом месяце» (адрес вкладки прежний), свои отчёты (прототип: фильтр
    // «Ответственный», когда видно отчёты всех).
    case 'reports_day':
      return {
        kind: 'href',
        href: presetHref(
          'reports',
          'week',
          ctx.reportsAll && ctx.employeeId
            ? { responsible: { type: 'enum', vals: [ctx.employeeId] } }
            : {},
        ),
      };
    case 'reports_tab':
      return (BELL_REPORT_TABS as readonly string[]).includes(id)
        ? { kind: 'href', href: tabHref('reports', id === 'wait' ? 'waiting' : id) }
        : null;
    case 'tasks_tab':
      return ctx.tasks && id === 'mine'
        ? { kind: 'href', href: tabHref('tasks', 'mine') }
        : { kind: 'gone' };
    case 'employee':
      return record ? { kind: 'href', href: `${tabHref('staff', 'list')}?employee=${id}` } : null;
    case 'news':
      return { kind: 'href', href: `${tabHref('kb', 'news')}?news=${encodeURIComponent(id)}` };
    case 'lead':
      return record ? { kind: 'href', href: `${tabHref('orgs', 'leads')}?lead=${id}` } : null;
    // Подписка (доработки 20.11.2026; прототип `subBellGo`): владельцу — экран «Подписка»,
    // администратору — «Организации» → «Подписки» с окном организации; сверка хранилища — Админка →
    // «Файлы» → «Проверка хранилища». Вкладки делает поток И.
    case 'sub':
      return { kind: 'href', href: `${APP_PATH}/org/sub` };
    case 'sub_check':
      return record ? { kind: 'href', href: `${APP_PATH}/orgs/subs?org=${id}` } : null;
    case 'storage_check':
      return { kind: 'href', href: `${APP_PATH}/afiles/check` };
    // Подключён ИИ администратора (доработки 25.12.2026, П12): Админка → «ИИ» → «Подключения».
    case 'ai_adm':
      return { kind: 'href', href: `${APP_PATH}/ai/conn` };
    // «Шаблон перестал работать» (Витрина данных, этап 2, П4 и П7): Админка → «Витрина данных» →
    // «Шаблоны» с окном шаблона.
    case 'dm_template':
      return record ? { kind: 'href', href: `${tabHref('dm', 'tpl')}?tpl=${id}` } : null;
    // API-токен «Витрины данных» (общий план 20.11, этап 3, П5; прототип v158 `dmBellGo`): владельцу —
    // вкладка «API Токены» с окном токена.
    case 'dm_token':
      return record ? { kind: 'href', href: `${tabHref('dm', 'tok')}?tok=${id}` } : null;
    // Ссылка на дашборд (доработки 11.12.2026: дашборды, блок 5, пункт 12; прототип v207 `dlBellGo`):
    // вкладка «Ссылки» с окном ссылки.
    case 'dm_link':
      return record ? { kind: 'href', href: `${tabHref('dm', 'lnk')}?lnk=${id}` } : null;
    // Запрос администратору (доработки 28.11.2026, блок 6; прототип v169 `reqBellGo`): карточка
    // запроса поверх текущего экрана — организации и Админке.
    case 'request':
      return record ? { kind: 'request', id } : null;
    // Предложение от ИИ (доработки 25.12.2026, П6, П11; прототип v221 `ai_prop`): окно поверх экрана.
    case 'ai_prop':
      return record ? { kind: 'ai_prop', id } : null;
    // «Дополните профиль: добавьте фото» (доработки 20.12.2026, П6; прототип v214 `open: {k: 'profile'}`):
    // окно «Мой профиль».
    case 'profile':
      return { kind: 'profile' };
    // Роли открыли действие ИИ (П13; прототип v221 `ai_act`): «Мой ИИ» → «Доступы».
    case 'ai_act':
      return { kind: 'ai_mine' };
    // Сайт организации (доработки 20.12.2026, сайт П7): владельцу — вкладка «Сайт» (снят с публикации или
    // снова разрешён), администратору — «Организации» → «Сайты организаций»: сайт отправлен на проверку — часть
    // «Сайты», жалоба (номер жалобы) — часть «Жалобы» (прототип `open: {k: 'site_adm', id: 'sites' | 'cmp'}`).
    case 'site':
      return { kind: 'href', href: `${APP_PATH}/org/site` };
    // Обращение с сайта или сообщение контрагента (доработки 20.12.2026, сайт П8, П9): вкладка с карточкой.
    case 'site_appeal':
      return record ? { kind: 'href', href: `${tabHref('cps', 'appeals')}?appeal=${id}` } : null;
    case 'admin_site':
      return {
        kind: 'href',
        href: `${tabHref('orgs', 'sites')}?part=${id === 'sites' ? 'sites' : 'cmp'}`,
      };
    // «Управленческий учёт» (доработки 01.01.2027; прототип v229): вкладка модуля.
    case 'ma':
      return (BELL_MA_TABS as readonly string[]).includes(id)
        ? { kind: 'href', href: tabHref('ma', id) }
        : null;
    default:
      return null;
  }
}
