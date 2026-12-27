'use client';

import {
  bishkekDate,
  formatDateRu,
  formatMomentRu,
  formatSom,
  monthLabelGen,
  type GridViewSettings,
  type ListSort,
  type PermissionId,
} from '@buhuchet/domain';
import type { ContractorRow } from '@buhuchet/shared';
import {
  Icon,
  iconButtonClass,
  linkButtonClass,
  Pill,
  StatusMini,
  StatusMiniNone,
  StatusPill,
  Tag,
  type GridAudit,
  type GridColumn,
  type GridRowTone,
  isHidden,
} from '@buhuchet/ui';
import { KpiMissingBadge } from '../kpi/kpi-card-tab';
import type { Translate } from '../l10n/translate';
import { miniView } from '../status/status-view';
import { ActingIcon, actingName, type Acting } from '../staff/acting';

/**
 * Сортировка по умолчанию во всех списках — от новых к старым по «Создано» (ТЗ «Списки записей»,
 * прототип defSort: у списка со служебными столбцами `sort` прототипа не действует).
 */
export const CONTRACTOR_DEFAULT_SORT: ListSort = { key: 'createdAt', dir: 'desc' };

/**
 * Видимые по умолчанию (ТЗ «Столбцы, видимые по умолчанию»; прототип cpCols без `hide`): название,
 * ИНН, режим налогообложения, статус обслуживания, ответственный, просрочено.
 */
export const CONTRACTOR_DEFAULT_VISIBLE = [
  'name',
  'inn',
  'regime',
  'service',
  'responsible',
  'overdue',
];

/**
 * Вкладка «Должники» (прототип v139, `SHOW['cps-debtors']` и `sort` в `renderCps`): вместо ИНН и режима
 * — долг за обслуживание, сверху — самый большой долг.
 */
export const DEBTORS_DEFAULT_VISIBLE = ['name', 'debt', 'responsible', 'overdue', 'service'];
export const DEBTORS_DEFAULT_SORT: ListSort = { key: 'debt', dir: 'desc' };

export const CONTRACTOR_AUDIT: GridAudit<ContractorRow> = {
  createdBy: (r) => r.audit.createdBy ?? '',
  updatedBy: (r) => r.audit.updatedBy ?? r.audit.createdBy ?? '',
  createdAt: (r) => formatMomentRu(new Date(r.audit.createdAt)),
  updatedAt: (r) => formatMomentRu(new Date(r.audit.updatedAt)),
};

/**
 * Подсветка строки (прототип rowClass): без ответственного — оранжевым (ТЗ «Закрепление»: контрагент
 * без ответственного подсвечивается), архивный и приостановленный — приглушённо.
 */
export function contractorTone(
  r: Pick<ContractorRow, 'responsible' | 'serviceStatus'>,
): GridRowTone | undefined {
  if (!r.responsible && r.serviceStatus !== 'archived') return 'warn';
  return r.serviceStatus === 'active' ? undefined : 'muted';
}

const Faint = ({ children }: { children: string }) => (
  <span className="text-faint">{children}</span>
);

/**
 * Ставка строки: «5 000,00 / мес», будущая — «… / мес с января 2027» (прототип `cpCols`, столбец «Стоимость
 * обслуживания»).
 */
export function TariffText({
  t,
  tariff,
}: {
  t: Translate;
  tariff: NonNullable<ContractorRow['tariff']>;
}) {
  const later = tariff.from > bishkekDate(new Date()).slice(0, 7);
  return (
    <span>
      {formatSom(tariff.amount)}{' '}
      <span className="text-faint">
        {t(tariff.period === 'Y' ? 'cp.list.per_year' : 'cp.list.per_month')}
        {later ? ` ${t('cp.fee.from', { month: monthLabelGen(tariff.from) })}` : ''}
      </span>
    </span>
  );
}

/**
 * Вид списка, где столбец `key` виден (плашка «Без стоимости обслуживания», прототип `pl.onclick`:
 * `g.hidden.delete('fee')`); null — уже виден, сохранять нечего.
 */
export function withColumnShown(
  settings: GridViewSettings,
  defaultVisible: readonly string[],
  key: string,
): GridViewSettings | null {
  if (!isHidden(key, settings, defaultVisible)) return null;
  return {
    ...settings,
    shown: [...(settings.shown ?? []).filter((k) => k !== key), key],
    hidden: (settings.hidden ?? []).filter((k) => k !== key),
  };
}

/** Телефон: номер ссылкой «Позвонить» (tel:) и кнопка «Написать в WhatsApp» (прототип phoneHtml). */
export function PhoneLinks({ t, phone, text }: { t: Translate; phone: string; text: string }) {
  if (!phone) return <Faint>—</Faint>;
  const digits = phone.replace(/\D/g, '');
  return (
    <span className="inline-flex items-center gap-1.5" data-phone="">
      <a
        href={`tel:+${digits}`}
        title={t('cp.list.call')}
        className="font-mono text-inherit underline"
        onClick={(e) => e.stopPropagation()}
      >
        {text || phone}
      </a>
      <a
        href={`https://wa.me/${digits}`}
        target="_blank"
        rel="noopener noreferrer"
        title={t('cp.list.whatsapp')}
        aria-label={t('cp.list.whatsapp')}
        className={iconButtonClass('sm')}
        onClick={(e) => e.stopPropagation()}
      >
        <Icon name="chat" size="sm" />
      </a>
    </span>
  );
}

/** Тариф Соцфонда меткой (прототип sfPill) и «под вопросом». */
export function SocfundPill({ t, s }: { t: Translate; s: NonNullable<ContractorRow['socfund']> }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1">
      <Pill
        tone={
          s.id === null ? 'warn' : s.id === 'spino' ? 'ok' : s.id === 'pvtpki' ? 'info' : 'plain'
        }
        size="sm"
        icon="shield"
      >
        {s.total ? `${s.short} · ${s.total}` : s.short}
      </Pill>
      {s.ask && s.id !== null ? (
        <Pill tone="warn" size="sm" icon="alert">
          {t('cp.list.socfund_ask')}
        </Pill>
      ) : null}
    </span>
  );
}

/** Ячейка «Статус обслуживания»: компактная шкала (прототип `scaleMini('svc', …)`) с тем, кто и когда поставил статус. */
export function ServiceCell({
  t,
  r,
}: {
  t: Translate;
  r: Pick<ContractorRow, 'serviceStatus' | 'serviceSince'>;
}) {
  const view = miniView(t, {
    scale: 'service',
    status: r.serviceStatus,
    history: [
      {
        at: new Date(r.serviceSince.at),
        from: null,
        to: r.serviceStatus,
        rollback: false,
        reason: null,
        actor: r.serviceSince.by,
      },
    ],
  });
  if (view.kind === 'none') return <StatusMiniNone label={view.label} title={view.title} />;
  if (view.kind === 'pill') return <StatusPill {...view.pill} size="sm" />;
  return <StatusMini {...view.props} />;
}

export interface ContractorColumnsOptions {
  /** Право «Видеть плату за обслуживание»: «Стоимость обслуживания». */
  fee: boolean;
  /** Кого вошедший замещает (версия 223, П4): значок у названия и столбец «Замещаю». */
  acting?: Acting;
  /** Индикатор «Показателей контрагентов» доступен: значок в названии и столбец «Не заполнены показатели». */
  kpi: boolean;
  /**
   * «Свободный остаток» (аудит 06.12, Н-98; прототип `cpCols`: `feat('taxpay') && can('money')`), скрыт
   * по умолчанию; значения считает сервер (`contractorMoney`).
   */
  free?: boolean;
  /**
   * Права «Видеть плату за обслуживание» и «Менять журнал тарифов» (доработки 10.12.2026, блок 1, пункт 1;
   * прототип `feeSetOk`): сумма или «Указать» — ссылка, открывает «Стоимость обслуживания: <контрагент>».
   */
  setRate?: (contractorId: string) => void;
  /**
   * Аудит полей (доработки 20.12.2026, П5; прототип v214 cpCols): столбцы-счётчики, все скрыты по
   * умолчанию. «Задач открыто» — модуль «Задачи»; «Проектов» — «Проекты контрагентов» и право
   * «Просматривать проекты»; «Файлов» — «Файлы» и право «Просматривать файлы»; «Страница контрагента» и
   * «Telegram» — «Страница контрагента по ссылке». Не передано — только всегда доступные.
   */
  audit?: { tasks: boolean; projects: boolean; files: boolean; page: boolean };
}

/**
 * Сумма или «Указать» в списке — ссылка на окно ставки (доработки 10.12.2026, блок 1, пункт 1; прототип
 * `feeSetOk`): функция «Плата за обслуживание», права «Видеть плату за обслуживание» и «Менять журнал
 * тарифов»; без журнала — сумма обычным текстом.
 */
export const feeSetOk = (feeOn: boolean, can: (p: PermissionId) => boolean) =>
  feeOn && can('fee') && can('tariff');

const count = (n: number | null) => String(n ?? 0);

/** Столбцы аудита полей (доработки 20.12.2026, П5; прототип v214 cpCols `size` … `tgcp`, `note`). */
function auditColumns(
  t: Translate,
  a: ContractorColumnsOptions['audit'],
): GridColumn<ContractorRow>[] {
  return [
    {
      key: 'bizSize',
      label: t('cp.col.biz_size'),
      type: 'enum',
      width: 140,
      text: (r) => t(`cp.biz.${r.bizSize}`),
    },
    {
      key: 'reportsAll',
      label: t('cp.col.reports_all'),
      type: 'int',
      width: 120,
      text: (r) => String(r.reportsAll),
    },
    {
      key: 'openReports',
      label: t('cp.col.reports_open'),
      type: 'int',
      width: 140,
      text: (r) => String(r.openReports),
    },
    {
      key: 'reportsDone',
      label: t('cp.col.reports_done'),
      type: 'int',
      width: 150,
      text: (r) => String(r.reportsDone),
    },
    {
      key: 'nextDue',
      label: t('cp.col.next_due'),
      type: 'date',
      width: 160,
      text: (r) => (r.nextDue ? formatDateRu(r.nextDue) : ''),
    },
    ...(a?.tasks
      ? ([
          {
            key: 'tasksOpen',
            label: t('cp.col.tasks_open'),
            type: 'int',
            width: 120,
            text: (r) => count(r.tasksOpen),
          },
        ] satisfies GridColumn<ContractorRow>[])
      : []),
    ...(a?.projects
      ? ([
          {
            key: 'projectsCount',
            label: t('cp.col.projects'),
            type: 'int',
            width: 100,
            text: (r) => count(r.projectsCount),
          },
        ] satisfies GridColumn<ContractorRow>[])
      : []),
    ...(a?.files
      ? ([
          {
            key: 'filesCount',
            label: t('cp.col.files'),
            type: 'int',
            width: 90,
            text: (r) => count(r.filesCount),
          },
        ] satisfies GridColumn<ContractorRow>[])
      : []),
    ...(a?.page
      ? ([
          {
            key: 'pageOn',
            label: t('cp.col.page_on'),
            type: 'enum',
            width: 170,
            text: (r) => t(r.pageOn ? 'cp.page_on.yes' : 'cp.page_on.no'),
            cell: (r) =>
              r.pageOn ? (
                <span className="inline-flex items-center gap-1 text-ok">
                  <Icon name="eye" size="sm" />
                  {t('cp.page_on.yes')}
                </span>
              ) : (
                <Faint>{t('cp.page_on.no')}</Faint>
              ),
          },
          {
            key: 'telegramOn',
            label: t('cp.col.telegram'),
            type: 'enum',
            width: 120,
            text: (r) => t(r.telegramOn ? 'cp.tg_on.yes' : 'cp.no'),
          },
        ] satisfies GridColumn<ContractorRow>[])
      : []),
    // Прототип v214 cpCols `note` — после «Telegram», скрыт по умолчанию.
    { key: 'note', label: t('cp.col.note'), type: 'text', width: 220, text: (r) => r.note },
  ];
}

/**
 * Столбцы списка контрагентов — как в прототипе (modules/contractors.js, `cpCols`), ключи — как на
 * сервере. «Долг за обслуживание» — красным, с итогом по фильтру; служебные «Создал», «Изменил», «Создано», «Изменено» добавляет сам список
 * (`CONTRACTOR_AUDIT`).
 */
export function contractorColumns(
  t: Translate,
  o: ContractorColumnsOptions,
): GridColumn<ContractorRow>[] {
  const yes = (v: boolean) => t(v ? 'cp.yes' : 'cp.no');
  const live = (r: ContractorRow) => r.serviceStatus !== 'archived';
  const acting = o.acting ?? [];
  return [
    {
      key: 'name',
      label: t('cp.col.name'),
      type: 'text',
      width: 250,
      text: (r) => r.name,
      cell: (r) => (
        // Н-94: строка в одну линию, длинное имя — с «…» (прототип: ячейка `nowrap; ellipsis`).
        <span className="inline-flex max-w-full min-w-0 items-center gap-1">
          <ActingIcon name={actingName(acting, r.responsible?.id)} />
          <span className="min-w-0 truncate font-semibold">{r.name}</span>
          {live(r) ? null : <Tag>{t('cp.tag.archived')}</Tag>}
          {!r.responsible && live(r) ? (
            <Pill tone="caution" size="sm" icon="alert">
              {t('cp.no_responsible')}
            </Pill>
          ) : null}
          {o.kpi && live(r) ? <KpiMissingBadge contractorId={r.id} /> : null}
        </span>
      ),
    },
    ...(acting.length
      ? [
          {
            key: 'acting',
            label: t('staff.dep.col'),
            type: 'enum',
            width: 150,
            text: (r) => actingName(acting, r.responsible?.id) ?? '',
          } satisfies GridColumn<ContractorRow>,
        ]
      : []),
    {
      key: 'inn',
      label: t('cp.col.inn'),
      type: 'text',
      width: 150,
      className: 'font-mono',
      text: (r) => r.inn,
    },
    {
      key: 'phone',
      label: t('cp.col.phone'),
      type: 'text',
      width: 190,
      text: (r) => r.phoneText,
      cell: (r) => <PhoneLinks t={t} phone={r.phone} text={r.phoneText} />,
    },
    { key: 'form', label: t('cp.col.form'), type: 'enum', width: 90, text: (r) => r.form },
    {
      key: 'regime',
      label: t('cp.col.regime'),
      type: 'enum',
      width: 170,
      text: (r) => r.regime ?? '',
      // Режим не подходит импортёру или экспортёру (доработки 19.12.2026, П10; прототип v211 cpCols `regime`).
      cell: (r) =>
        r.regimeWarning ? (
          <span className="inline-flex items-center gap-1">
            {r.regime ?? ''}
            <span
              className="inline-flex text-warn-label"
              title={r.regimeWarning}
              aria-label={r.regimeWarning}
              data-testid="cp-regime-warn"
            >
              <Icon name="alert" size="sm" />
            </span>
          </span>
        ) : (
          (r.regime ?? '')
        ),
    },
    {
      key: 'regimeWarn',
      label: t('cp.col.regime_warn'),
      type: 'enum',
      width: 170,
      text: (r) => yes(!!r.regimeWarning),
    },
    {
      key: 'regime2',
      label: t('cp.col.regime2'),
      type: 'enum',
      width: 170,
      text: (r) => r.regime2 ?? '',
    },
    {
      key: 'benefits',
      label: t('cp.col.benefits'),
      type: 'text',
      width: 220,
      text: (r) => r.benefits ?? '',
    },
    {
      key: 'gked',
      label: t('cp.col.gked'),
      type: 'text',
      width: 280,
      text: (r) => (r.gked ? `${r.gked.code} ${r.gked.name}` : ''),
      cell: (r) =>
        r.gked ? (
          <span>
            <span className="font-mono">{r.gked.code}</span> {r.gked.name}
          </span>
        ) : (
          <Pill tone="warn" size="sm" icon="alert">
            {t('cp.no_gked')}
          </Pill>
        ),
    },
    {
      key: 'gkedExtra',
      label: t('cp.col.gked_extra'),
      type: 'text',
      width: 220,
      className: 'font-mono',
      text: (r) => r.gkedExtra ?? '',
    },
    {
      key: 'gkedSet',
      label: t('cp.col.gked_set'),
      type: 'enum',
      width: 120,
      text: (r) => yes(!!r.gked),
    },
    {
      key: 'socfund',
      label: t('cp.col.socfund'),
      type: 'enum',
      width: 190,
      text: (r) => r.socfund?.short ?? '',
      cell: (r) => (r.socfund ? <SocfundPill t={t} s={r.socfund} /> : null),
    },
    {
      key: 'socfundAsk',
      label: t('cp.col.socfund_ask'),
      type: 'enum',
      width: 150,
      text: (r) => yes(!!r.socfund?.ask),
    },
    {
      key: 'taxOffice',
      label: t('cp.col.tax_office'),
      type: 'enum',
      width: 210,
      text: (r) => r.taxOffice ?? '',
    },
    {
      key: 'kind',
      label: t('cp.col.kind'),
      type: 'enum',
      width: 150,
      text: (r) => t(r.kind === 'oneoff' ? 'cp.kind.oneoff' : 'cp.kind.regular'),
    },
    {
      key: 'service',
      label: t('cp.col.service'),
      type: 'enum',
      width: 190,
      text: (r) => t(`status.service.${r.serviceStatus}`),
      cell: (r) => <ServiceCell t={t} r={r} />,
    },
    {
      key: 'responsible',
      label: t('cp.col.responsible'),
      type: 'enum',
      width: 140,
      text: (r) => r.responsible?.shortName ?? '',
    },
    {
      key: 'start',
      label: t('cp.col.start'),
      type: 'date',
      width: 130,
      text: (r) => formatDateRu(r.startDate),
    },
    {
      key: 'oneSum',
      label: t('cp.col.one_sum'),
      type: 'enum',
      width: 150,
      text: (r) => yes(r.oneSum),
    },
    {
      key: 'needReceiptFile',
      label: t('cp.col.need_file'),
      type: 'enum',
      width: 200,
      text: (r) => yes(r.needReceiptFile),
    },
    {
      key: 'needPayFile',
      label: t('cp.col.need_pay_file'),
      type: 'enum',
      width: 220,
      text: (r) => yes(r.needPayFile),
    },
    {
      key: 'contract',
      label: t('cp.col.contract'),
      type: 'text',
      width: 170,
      text: (r) => contractText(t, r),
    },
    // Прототип v223 cpCols `ctill`, `cend`, `cmail` — после «Договора», скрыты по умолчанию.
    {
      key: 'contractEnds',
      label: t('cp.col.contract_ends'),
      type: 'date',
      width: 120,
      text: (r) => (r.contractEnds ? formatDateRu(r.contractEnds) : ''),
      cell: (r) =>
        r.contractEnds ? (
          <span className={r.contractSoon ? 'font-semibold text-bad' : undefined}>
            {formatDateRu(r.contractEnds)}
          </span>
        ) : (
          <Faint>—</Faint>
        ),
    },
    {
      key: 'contractSoon',
      label: t('cp.col.contract_soon'),
      type: 'enum',
      width: 150,
      text: (r) => t(r.contractSoon ? 'cp.yes' : 'cp.no'),
    },
    {
      key: 'contactEmail',
      label: t('cp.col.contact_email'),
      type: 'text',
      width: 180,
      text: (r) => r.contactEmail,
    },
    { key: 'head', label: t('cp.col.head'), type: 'text', width: 190, text: (r) => r.head },
    {
      key: 'contact',
      label: t('cp.col.contact'),
      type: 'text',
      width: 190,
      text: (r) => r.contact,
    },
    {
      key: 'reportTypes',
      label: t('cp.col.report_types'),
      type: 'int',
      width: 112,
      text: (r) => String(r.reportTypes),
    },
    ...auditColumns(t, o.audit),
    ...(o.kpi
      ? ([
          {
            key: 'kpiMissing',
            label: t('cp.col.kpi_missing'),
            type: 'enum',
            width: 180,
            sortable: false,
            text: () => '',
            cell: (r) => (live(r) ? <KpiMissingBadge contractorId={r.id} /> : null),
          },
        ] satisfies GridColumn<ContractorRow>[])
      : []),
    {
      key: 'overdue',
      label: t('cp.col.overdue'),
      type: 'int',
      width: 110,
      text: (r) => String(r.overdue),
      cell: (r) =>
        r.overdue ? (
          <Pill tone="bad" size="sm" icon="alert">
            {String(r.overdue)}
          </Pill>
        ) : (
          <Faint>0</Faint>
        ),
    },
    ...(o.free
      ? ([
          {
            key: 'free',
            label: t('cp.col.free'),
            type: 'money',
            width: 140,
            text: (r) => (r.free == null ? '' : formatSom(r.free)),
          },
        ] satisfies GridColumn<ContractorRow>[])
      : []),
    ...(o.fee
      ? ([
          {
            key: 'fee',
            label: t('cp.col.fee'),
            type: 'money',
            width: 185,
            text: (r) => (r.tariff ? formatSom(r.tariff.amount) : ''),
            // Плитка телефона: и пустое значение — ссылка «Указать» (блок 1, пункт 1).
            emptyCell: true,
            cell: (r) => {
              const text = r.tariff ? <TariffText t={t} tariff={r.tariff} /> : null;
              const setRate = o.setRate;
              if (!setRate || r.kind === 'oneoff' || !live(r)) return text ?? <Faint>—</Faint>;
              return (
                <button
                  type="button"
                  className={`${linkButtonClass()} tabular-nums`}
                  data-fee-set={r.id}
                  title={t(r.tariff ? 'cp.fee.edit_tip' : 'cp.fee.set_tip')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRate(r.id);
                  }}
                >
                  {text ?? t('cp.fee.set')}
                </button>
              );
            },
          },
          {
            key: 'feeSet',
            label: t('cp.col.fee_set'),
            type: 'enum',
            width: 120,
            text: (r) => (r.kind === 'oneoff' ? t('cp.fee_set.oneoff') : yes(r.tariff != null)),
          },
          {
            key: 'debt',
            label: t('cp.col.debt'),
            type: 'money',
            width: 165,
            // Просроченный и досчитанный задним числом вместе; красный — только просроченный, досчитанное
            // до своего срока — с меткой «срок не наступил» (доработки 10.12.2026, блок 2, пункт 6).
            text: (r) => formatSom((r.feeDebt ?? 0) + (r.feeSoon ?? 0)),
            cell: (r) =>
              (r.feeDebt ?? 0) > 0 ? (
                <span className="font-semibold text-danger">
                  {formatSom((r.feeDebt ?? 0) + (r.feeSoon ?? 0))}
                </span>
              ) : (r.feeSoon ?? 0) > 0 ? (
                <span title={t('cp.col.debt_soon_tip')} data-fee-soon="">
                  {formatSom(r.feeSoon ?? 0)}{' '}
                  <Pill tone="warn" size="sm">
                    {t('cp.col.debt_soon')}
                  </Pill>
                </span>
              ) : (
                <Faint>{formatSom(0)}</Faint>
              ),
            total: (v) => formatSom(v),
          },
        ] satisfies GridColumn<ContractorRow>[])
      : []),
  ];
}

/** Договор, как на сервере: «№ 160/24 от 16.07.2024», «Без номера от …» или только номер. */
export function contractText(
  t: Translate,
  r: Pick<ContractorRow, 'contractNo' | 'contractDate'>,
): string {
  if (!r.contractNo && !r.contractDate) return '';
  if (!r.contractDate) return `№ ${r.contractNo}`;
  const date = formatDateRu(r.contractDate);
  if (!r.contractNo) return t('cp.contract.no_number', { date });
  return t('cp.contract', { no: r.contractNo, date });
}
