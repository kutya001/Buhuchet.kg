import type { HistoryAction, HistoryEntity, HistoryValue } from '../common/history';
import type { StatusScaleKey } from '../common/status';
import type { MenuModuleId } from '../org/modules';
import type { Feature, PermissionId } from '../roles/permissions';

/*
 * Какие шаги «Базы знаний» уже работают (задача 2.30, правило стыков docs/decisions.md п. Г-2): шаг
 * виден, только когда его модуль сделан — есть экран, куда ведёт «Перейти», и событие, которое его
 * отмечает. Задача модуля, слитая позже, добавляет сюда свои шаги (одна строка на шаг, по порядку
 * групп ТЗ), а «Перейти» — в `apps/web/src/kb/kb-go.ts`.
 */

/**
 * Чем отмечается шаг «Сделать» (прототип modules/kb-lessons.js, `KB_EV` и `done`): записью истории
 * изменений под именем самого пользователя (ТЗ «Шаг засчитывается только тому пользователю, который
 * сам сделал действие») или состоянием его данных. Запись ищется в `audit_log`: сущность, действие и —
 * если задано — хотя бы одно из полей или поле с нужным новым значением.
 */
export type KbDoneRule =
  | {
      kind: 'history';
      entity: HistoryEntity;
      actions: readonly HistoryAction[];
      /** Изменено хотя бы одно из полей. */
      anyField?: readonly string[];
      /** Поле получило это значение. */
      change?: { field: string; to: HistoryValue };
      /** Поле получило одно из этих значений (вид запроса «Ошибка» или «Опечатка»). */
      anyChange?: readonly { field: string; to: HistoryValue }[];
      /** Поле получило список из двух и больше строк (поступление на несколько отчётов). */
      manyField?: string;
    }
  /**
   * Смена статуса записи самим пользователем («История статусов», `status_history`; откат не
   * считается): шкала, из каких статусов и в какие; null — запись создана сразу в этом статусе
   * (прошлые периоды «сданными» при назначении). Действия с задачей пишутся только туда.
   */
  | {
      kind: 'status';
      scale: StatusScaleKey;
      from: readonly (string | null)[];
      to: readonly string[];
    }
  /** Привязан свой Telegram (`telegram_links`). */
  | { kind: 'telegram' }
  /** Администратор платформы сам создал организацию (`organizations.created_by`). */
  | { kind: 'org_created' };

export interface KbStepRule {
  /**
   * Модуль шага: шаг виден, только если модуль в меню пользователя (ТЗ «Шаг «Посмотреть» показывается,
   * если есть право хотя бы смотреть этот модуль»); статья модуля — статья шага. null — шаг без модуля
   * (Telegram, тема, поиск). У шагов Админки — модуль Админки.
   */
  module: MenuModuleId | null;
  /** Шаг «Сделать» с событием; «Посмотреть» и «первое использование» отмечаются без него. */
  done?: KbDoneRule;
  /**
   * Засчитывается и сохранением без изменений (ТЗ: «при сохранении профиля», «сохранены
   * «Настройки»»): истории тогда нет, и экран сам сообщает о сохранении первым использованием с кодом
   * шага (`POST /api/kb/hits/<шаг>`). Шаг виден только тому, кто может сохранить экран.
   */
  savedUnchanged?: boolean;
  /**
   * Право шага, если его нет в справочнике шагов (`perm`): шаг «Сделать» без права не показывается
   * (ТЗ «Главное правило»).
   */
  permission?: PermissionId;
  /**
   * Настройка учётной политики, без которой шага нет (прототип `feat: () => repConfOn()`): шаг
   * «Подтвердить сдачу отчёта» — только когда сдача требует подтверждения.
   */
  policy?: KbPolicySetting;
  /**
   * Нужна хотя бы одна из функций (в справочнике шагов — `featk` — функция одна): «Обращения с сайта»
   * есть и у сайта организации, и у страницы контрагента.
   */
  anyFeature?: readonly Feature[];
}

/**
 * Настройки учётной политики и признаки организации, от которых зависят шаги (не функции из
 * «Функций»): `reportConfirm` — «Сдача отчётов требует подтверждения», `notDemo` — организация не
 * демо (прототип `feat: () => !dmDemo()`: в демо API-токены не выпускаются).
 */
export type KbPolicySetting = 'reportConfirm' | 'notDemo' | 'aiOn';

const orgSettings = (...anyField: string[]): KbDoneRule => ({
  kind: 'history',
  entity: 'org_settings',
  actions: ['update'],
  anyField,
});

/** Работающие шаги программы организации по порядку групп ТЗ. */
export const KB_STEP_RULES: Readonly<Record<string, KbStepRule>> = {
  // 1. Моя организация.
  profile: {
    module: 'org',
    done: { kind: 'history', entity: 'organization', actions: ['update'] },
    savedUnchanged: true,
  },
  // Реквизиты для приёма денег (задача 2.18): «добавлен счёт организации».
  accs: { module: 'org', done: { kind: 'history', entity: 'org_account', actions: ['create'] } },
  // ТЗ: «засчитывается при завершении опросника или изменении хотя бы одной функции» (2.33).
  policy: { module: 'org', done: orgSettings('features', 'quiz') },
  // ТЗ: «добавлен или убран день напоминания в учётной политике».
  remind: { module: 'org', done: orgSettings('remindDays') },
  settings: {
    module: 'org',
    done: orgSettings('timezone', 'digestTime', 'weekDay', 'overdueRepeat', 'defaultRoleId'),
    savedUnchanged: true,
  },
  // «Хранилище файлов» на вкладке «Настройки» (задача 2.29).
  storage: { module: 'org' },
  // Подключение ИИ (доработки 25.12.2026, П1 и П3; прототип v221): владелец включил выключатель; сотрудник
  // сам нажал «Разрешить» в окне согласия.
  aion: {
    module: 'org',
    done: {
      kind: 'history',
      entity: 'org_settings',
      actions: ['update'],
      change: { field: 'aiEnabled', to: true },
    },
  },
  // 2. Мой профиль. «Режим и виды уведомлений» — с задачей 2.24.
  tg: { module: null, done: { kind: 'telegram' } },
  ai: {
    module: null,
    policy: 'aiOn',
    done: { kind: 'history', entity: 'employee', actions: ['ai_on'] },
  },
  // «Тема оформления» (задача 2.31): «Посмотреть» без экрана и статьи — засчитывается только показом.
  theme: { module: null },
  // 3. Справочники.
  types: {
    module: 'dicts',
    done: {
      kind: 'history',
      entity: 'org_report_type',
      actions: ['create', 'update'],
      change: { field: 'enabled', to: true },
    },
  },
  typecfg: {
    module: 'dicts',
    done: {
      kind: 'history',
      entity: 'org_report_type',
      actions: ['update'],
      anyField: ['remindDays', 'needFile', 'needReceipt'],
    },
  },
  pdicts: { module: 'dicts' },
  // Уроки v217 (решение заказчика 24.12.2026, инструкции по нынешнему экрану), все — «Посмотреть»:
  // «Производственный календарь» здесь; массовые изменения, места учёта, обращения, месяц без
  // обслуживания, папки, файлы от контрагентов и дашборды — в своих группах ниже.
  pcal: { module: 'dicts' },
  // 4. Сотрудники и роли.
  roles: { module: 'staff' },
  emps: { module: 'staff', done: { kind: 'history', entity: 'employee', actions: ['create'] } },
  empcard: { module: 'staff' },
  // Версия 223 (доработки 26.12.2026, П1–П8), здесь и в группах ниже — «Посмотреть».
  handover: { module: 'staff' },
  deputy: { module: 'staff' },
  // 5. Контрагенты (задача 2.09): «Добавить первого контрагента или загрузить из Excel» — создан хотя
  // бы один контрагент (загрузка из Excel и «Из свидетельства и выписки» тоже пишут создание в историю).
  cp1: { module: 'cps', done: { kind: 'history', entity: 'contractor', actions: ['create'] } },
  // «Загрузка из Excel» (задача 2.16; прототип `KB_EV['cp.import']`: «выполнена загрузка контрагентов из
  // Excel») — запись истории о загрузке, даже если ни одна строка не создалась.
  import: {
    module: 'cps',
    done: { kind: 'history', entity: 'contractor_import', actions: ['import'] },
  },
  // Список и карточка (задачи 2.10, 2.11). «Закрепить ответственных» — ответственный записан при
  // создании или сменён (прототип `KB_EV['cp.resp']`: «Ответственный:», «Контрагент создан»), в том числе
  // «Передать дела». «Указать стоимость обслуживания», отметки оплаты и «Баланс контрагента и
  // история» — с задачами денег (поток В).
  resp: {
    module: 'cps',
    done: {
      kind: 'history',
      entity: 'contractor',
      actions: ['create', 'update'],
      anyField: ['responsibleEmployeeId'],
    },
  },
  oneoff: {
    module: 'cps',
    done: {
      kind: 'history',
      entity: 'contractor',
      actions: ['create'],
      change: { field: 'kind', to: 'oneoff' },
    },
  },
  // «Постоянный ↔ разовый» (прототип v222) — «Посмотреть».
  tokind: { module: 'cps' },
  pause: { module: 'cps' },
  pausepast: { module: 'cps' },
  archive: { module: 'cps' },
  arcdebt: { module: 'cps' },
  regplan: { module: 'cps' },
  rereg: { module: 'cps' },
  // Блок «Страница контрагента» в карточке (прототип `KB_EV['cp.page']`: «Страница контрагента включена»).
  cppage: {
    module: 'cps',
    done: { kind: 'history', entity: 'contractor_page', actions: ['page_on'] },
  }, // Плата за обслуживание и деньги в карточке (Н-105 аудита 06.12; прототип `KB_EV['cp.tariff']`:
  // «Новая ставка …» или контрагент создан с тарифом); «Отметки…» и «Баланс…» — «Посмотреть».
  tariff: {
    module: 'cps',
    done: {
      kind: 'history',
      entity: 'contractor',
      actions: ['create', 'update'],
      anyField: ['tariffAdded', 'tariff'],
    },
  },
  flags: { module: 'cps' },
  balance: { module: 'cps' },
  cpbulk: { module: 'cps' },
  places: { module: 'cps' },
  // Прототип `feat: () => feat('site') || feat('cppage')` — как у самой вкладки «Обращения с сайта».
  appeals: { module: 'cps', anyFeature: ['site', 'cppage'] },

  // 6. Отчеты для сдачи (задача 2.13): вкладки списка. «Назначить отчёты контрагентам» (задача 2.15,
  // прототип `KB_EV['r.assign']`: «Назначен отчёт») — создано назначение: галочкой «Кто что сдаёт»,
  // окном массового назначения или «Подбором отчётов» в карточке контрагента; «Кто что сдаёт» —
  // «Посмотреть». Сдача, подтверждение, «Не требуется» (задача 2.14, прототип `KB_EV['r.sub']`,
  // `r.acc`, `r.na`) — смена статуса самим пользователем; подтверждение при выключении его в учётной
  // политике не считается. «Массовая отметка» и «Шкала статусов» — «Посмотреть». «Создать уточнённый
  // отчёт» (`KB_EV['r.ver']`) — у прежней версии в истории `superseded` → true.
  assign: {
    module: 'reports',
    done: { kind: 'history', entity: 'assignment', actions: ['create'] },
  },
  matrix: { module: 'reports' },
  rtabs: { module: 'reports' },
  // Уроки v185 (просьба заказчика 03.12.2026): «По месяцам» и «Календарь отчётов» — «Посмотреть».
  rmon: { module: 'reports' },
  rcal: { module: 'reports' },
  // «Отметить сданным», массовая отметка и прошлые периоды «сданными» при назначении (прототип
  // `KB_EV['r.sub']`: «отмечен сданн…»).
  submit: {
    module: 'reports',
    done: {
      kind: 'status',
      scale: 'report',
      from: [null, 'todo', 'in_progress', 'needs_fix'],
      to: ['submitted'],
    },
  },
  accept: {
    module: 'reports',
    policy: 'reportConfirm',
    done: { kind: 'status', scale: 'report', from: ['submitted'], to: ['confirmed'] },
  },
  bulk: { module: 'reports' },
  ver: {
    module: 'reports',
    done: {
      kind: 'history',
      entity: 'report',
      actions: ['update'],
      change: { field: 'superseded', to: true },
    },
  },
  na: {
    module: 'reports',
    done: {
      kind: 'status',
      scale: 'report',
      from: ['todo', 'in_progress', 'needs_fix', 'submitted'],
      to: ['not_required'],
    },
  },
  scale: { module: 'reports' },
  // «Подробнее о виде» и «Закон» (v185) — «Посмотреть»: засчитывается показом или статьёй (`art`).
  rtype: { module: 'reports' },
  // 7. Деньги на налоги (Н-105 аудита 06.12; прототип `KB_EV['in.new']`, `in.split`, `r.pay`, `s.new`):
  // поступление записано; поступление на два и больше отчёта (и исправленное распределение); оплата в
  // бюджет по отчёту; разовая услуга создана. «Списать остаток…» и «Журнал…» — «Посмотреть».
  in: {
    module: 'reports',
    done: {
      kind: 'history',
      entity: 'money_operation',
      actions: ['create'],
      change: { field: 'kind', to: 'in' },
    },
  },
  split: {
    module: 'fin',
    done: {
      kind: 'history',
      entity: 'money_operation',
      actions: ['create', 'update'],
      manyField: 'allocations',
    },
  },
  pay: {
    module: 'reports',
    done: { kind: 'history', entity: 'report', actions: ['update'], anyField: ['payment'] },
  },
  bonus: { module: 'fin' },
  journal: { module: 'fin' },
  opmove: { module: 'fin' },
  svc: { module: 'fin', done: { kind: 'history', entity: 'one_off_service', actions: ['create'] } },
  // 8. Плата за обслуживание (прототип `KB_EV['fee.pay']`): оплата за обслуживание записана.
  debtors: { module: 'cps' },
  feepay: { module: 'cps', done: { kind: 'history', entity: 'fee_payment', actions: ['create'] } },
  feepause: { module: 'cps' },
  feeback: { module: 'cps' },
  // Право «Видеть плату» — у всей группы шагов прототипа, право на тариф — в справочнике (`perm`).
  feemon: { module: 'cps', permission: 'fee' },
  // 9. Задачи (задача 2.23); шага «Посмотреть регулярные задачи по отчётам» нет (прототип v129). «Выполнена» или «Не
  // выполнена» — и отправленная на подтверждение (прототип `KB_EV['t.done']`); «Подтвердить» или «На
  // доработку» (`KB_EV['t.conf']`).
  mtask: { module: 'tasks', done: { kind: 'history', entity: 'task', actions: ['create'] } },
  // «Поставить задачу с повтором» (доработки 28.11.2026; прототип `KB_EV['t.rep']`: «Повтор настроен: …»).
  trep: { module: 'tasks', done: { kind: 'history', entity: 'task', actions: ['series_set'] } },
  // «Изменить или остановить повтор» и «Календарь задач» (v185) — «Посмотреть».
  tser: { module: 'tasks' },
  daymonth: { module: 'tasks' },
  tcal: { module: 'tasks' },
  tdone: {
    module: 'tasks',
    done: {
      kind: 'status',
      scale: 'task',
      from: ['todo', 'in_progress', 'rework'],
      to: ['on_confirm', 'done', 'failed'],
    },
  },
  tconf: {
    module: 'tasks',
    done: { kind: 'status', scale: 'task', from: ['on_confirm'], to: ['confirmed', 'rework'] },
  },
  // 10. Проекты контрагентов (задача 2.26): проект создан; работа добавлена в карточке проекта
  // (прототип `KB_EV['p.work']`: «Добавлена работа…»); транш записан (`KB_EV['p.pay']`: «Оплата …»).
  proj: { module: 'projects', done: { kind: 'history', entity: 'project', actions: ['create'] } },
  works: {
    module: 'projects',
    done: { kind: 'history', entity: 'project', actions: ['work_add'] },
  },
  tranche: {
    module: 'projects',
    done: { kind: 'history', entity: 'project_payment', actions: ['create'] },
  },
  // «Статусы проекта и откат» — шаг «Посмотреть» вкладки «Все» (шкала — в карточке проекта).
  pstat: { module: 'projects' },
  // 11. Показатели контрагентов (задачи 2.27, 2.28). «Вкладка «Показатели» в карточке контрагента»
  // (`kcard`) — с карточкой контрагента (2.11), ниже по порядку шагов.
  kset: {
    module: 'kpi',
    done: { kind: 'history', entity: 'indicator', actions: ['create', 'update', 'delete'] },
  },
  // ТЗ: «изменено, каким контрагентам вести показатель» — «Ведётся» → «Не ведётся» и обратно.
  kwho: {
    module: 'kpi',
    done: { kind: 'history', entity: 'indicator', actions: ['update'], anyField: ['enabled'] },
  },
  kval: {
    module: 'kpi',
    done: { kind: 'history', entity: 'indicator_value', actions: ['create', 'update'] },
  },
  // Прототип: запись истории «Ввод показателей из Excel …» после «Применить».
  kxls: {
    module: 'kpi',
    done: { kind: 'history', entity: 'indicator_import', actions: ['create'] },
  },
  kper: { module: 'kpi' },
  kchk: {
    module: 'kpi',
    done: { kind: 'status', scale: 'indicator', from: ['filled'], to: ['checked'] },
  },
  kcard: { module: 'kpi' },
  // 12. Файловый менеджер (задача 2.29): «Загрузить файл вручную» — запись истории ручной загрузки
  // (сущность «файл»: файлы записей пишутся в историю своей записи); шаг — только с правом «Загружать
  // файлы» (ТЗ «Главное правило»; в справочнике шагов права нет).
  // ОТКЛОНЕНИЕ: docs/deviations.md#Г-8
  upload: {
    module: 'files',
    permission: 'filesUpload',
    done: { kind: 'history', entity: 'file', actions: ['file_attach'] },
  },
  ffind: { module: 'files' },
  fold: { module: 'files' },
  fsent: { module: 'files' },
  // Витрина данных (общий план 20.11, этап 3, П3; прототип v157): «Показать отчёт» — первое
  // использование «Показать» во вкладке «Вывод» (`dm.run`), таблица и каталог — «Посмотреть»,
  // «Выпустить API-токен» — запись истории выпуска или перевыпуска токена (прототип `KB_EV['dm.tok']`);
  // в демо токены не выпускаются — шага нет. Права шагов — в справочнике (`perm`).
  dmshow: { module: 'dm' },
  dmxl: { module: 'dm' },
  dmdash: { module: 'dm' },
  dmcat: { module: 'dm' },
  dmtok: {
    module: 'dm',
    policy: 'notDemo',
    done: { kind: 'history', entity: 'dm_token', actions: ['create', 'dm_reissue'] },
  },
  dmlnk: { module: 'dm' },
  // 13. Главная и аналитика (задача 2.34): оба шага — «Посмотреть»; «Аналитика выручки» — с правом и
  // функцией «Плата за обслуживание» (справочник шагов: `perm`, `featk`).
  today: { module: 'home' },
  // Календарь на «Главной» и «Ждут моих действий» (v185) — «Посмотреть».
  hcal: { module: 'home' },
  hact: { module: 'home' },
  anl: { module: 'home' },
  // 14. Работа со списками и интерфейсом: «Столбцы», «Группировка» и «В Excel» — на списке контрагентов
  // (2.10), «Статистика» и «Свайпы» — на «Отчетах для сдачи» (2.13), как в прототипе.
  search: { module: null },
  cols: { module: 'cps' },
  grp: { module: 'cps' },
  xls: { module: 'cps' },
  stats: { module: 'reports' },
  swipe: { module: 'reports' },
  // «Сообщить об ошибке или опечатке» (доработки 28.11.2026, этап 3; прототип `KB_EV['rq.bug']`: «Запрос
  // № … отправлен: Ошибка | Опечатка»): свой запрос этого вида. Модуля у запросов нет — кнопка в верхней
  // панели; шаг виден и в демо-организации, как в прототипе (у шага нет `feat`).
  rqbug: {
    module: null,
    done: {
      kind: 'history',
      entity: 'dict_request',
      actions: ['create'],
      anyChange: [
        { field: 'kind', to: 'bug' },
        { field: 'kind', to: 'typo' },
      ],
    },
  },
  // Админка (задачи 2.35–2.37, 2.40). «Выгрузить и загрузить через Excel» — первое применение
  // загрузки (экран отмечает `pdload`, прототип: загрузка этого администратора сегодня).
  'a-dicts': { module: 'pdicts' },
  'a-types': { module: 'pdicts' },
  'a-xls': { module: 'pdicts' },
  'a-cal': { module: 'pdicts' },
  'a-tpl': { module: 'pdicts' },
  'a-l10n': { module: 'l10n' },
  'a-org': { module: 'orgs', done: { kind: 'org_created' } },
  // Шаблоны «Витрины данных» (этап 3, П3): «Перейти» и 3 секунды на вкладке «Шаблоны».
  'a-dm': { module: 'dm' },
  // Модуль «ИИ» (доработки 25.12.2026, П12).
  'a-ai': { module: 'ai' },
  // «Управленческий учёт» (доработки 01.01.2027; прототип v229): все шаги — «Посмотреть»; права — в
  // справочнике (`perm`), функция — `featk`.
  mapol: { module: 'org' },
  mamoney: { module: 'ma' },
  maops: { module: 'ma' },
  mapay: { module: 'ma' },
  maexp: { module: 'ma' },
  madebt: { module: 'ma' },
  madict: { module: 'ma' },
  marep: { module: 'ma' },
  maclose: { module: 'ma' },
};

/**
 * Модули, у которых уже есть экраны: статьи остальных модулей скрыты, как и их шаги (их описания
 * экранов пока не совпадают с продуктом). Модуль, слитый позже, добавляет себя сюда.
 */
export const KB_READY_MODULES: ReadonlySet<string> = new Set<MenuModuleId>([
  'staff',
  'dicts',
  'org',
  // «Отчеты для сдачи» (2.13).
  'reports',
  'tasks',
  // «Контрагенты»: форма создания (2.09), список и карточка (2.10, 2.11).
  'cps',
  // «Проекты контрагентов» (2.26).
  'projects',
  // «Показатели контрагентов» (2.27).
  'kpi',
  // «Файловый менеджер» (2.29).
  'files',
  // «Главная»: «Сводка» и «Аналитика» (2.34).
  'home',
  'kb',
  // Админка: «Учётные записи» (2.35), «Организации», «Локализация» (2.40), «Справочники
  // платформы» с загрузкой из Excel и массовыми правками (2.36, 2.37), «База знаний (содержимое)»
  // с «Показами» и Excel (2.39).
  'accounts',
  'orgs',
  'pdicts',
  'l10n',
  'kbadm',
  // «Техническая документация» (прототип v83).
  'tdocs',
  // «Запуски» (прототип v132).
  'runs',
  // «ИИ» (прототип v221).
  'ai',
  // «Витрина данных» (общий план 20.11): у организаций и в Админке.
  'dm',
  // «Управленческий учёт» (доработки 01.01.2027, прототип v229).
  'ma',
]);
