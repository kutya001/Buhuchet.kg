'use client';

import { formatDateRu, formatSom, IP_FORM_NAME, monthLabelGen } from '@buhuchet/domain';
import { type Contractor, type ContractorService } from '@buhuchet/shared';
import {
  Box,
  Fold,
  Icon,
  KeyValues,
  linkButtonClass,
  Pill,
  Plate,
  StatusHistory,
  StatusHistoryDetails,
  StatusLine,
  StatusMini,
  StatusMiniNone,
  StatusNone,
  StatusPill,
  StatusScale,
  Tag,
  type ActionEntry,
  type KeyValueItem,
  type PlateProps,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ContractorPageBox } from '../contractor-page/page-box';
import { contractorPageQuery } from '../contractor-page/page-data';
import { catalogQuery, type Catalog } from '../dicts/dicts-data';
import { contractorFeesQuery } from '../fees/fees-data';
import type { Translate } from '../l10n/translate';
import { useMoneySettingsItems } from '../money/contractor-money';
import { contractorMoneyQuery } from '../money/tax-data';
import { InfoTip } from '../kpi/kpi-table';
import { useShell } from '../shell/context';
import {
  historyLabels,
  historyView,
  miniView,
  scaleView,
  statusEvents,
} from '../status/status-view';
import { ActingTag } from '../staff/acting';
import { useCardEdits, type CardEdits } from './card-edits';
import { hotPlates, type HotTab } from './contractor-card-model';
import { contractText, PhoneLinks } from './contractor-columns';
import { ContractorListsBoxes } from './contractor-lists';
import { GkedNotesView } from './contractor-fields';
import { serviceScaleSteps } from './contractor-menu';
import { ServicePlanNote } from './service-actions';
import { ReregPlates } from './contractor-rereg';
import { InfoJournal, PlannedChanges } from './since';
import { servicePeriodsText } from './service-periods-text';
import { type ContractorCardProps, type ContractorCardTab } from './contractor-card';
import { AssignmentsBox } from './contractor-card-reports';

/* Вкладка «Главное» карточки контрагента (разделено из contractor-card.tsx, аудит 06.12, Н-34). */
export const Faint = ({ children }: { children: ReactNode }) => (
  <span className="text-faint">{children}</span>
);
const Hint = ({ children }: { children: ReactNode }) => (
  <span className="block text-[12px] leading-[1.4] text-muted">{children}</span>
);
/**
 * Полная шкала «Статус обслуживания» под строкой состояния (прототип v137 `stLine(…, scaleFull('svc'))`):
 * шаги, запланированное, «Периоды обслуживания» и «История статусов».
 */
function ServiceFull({
  t,
  c,
  service,
  entries,
  onCancelPause,
}: {
  t: Translate;
  c: Contractor;
  service: ContractorService;
  entries: readonly ActionEntry[];
  onCancelPause: ContractorCardProps['onCancelPause'];
}) {
  // Начало обслуживания — первая запись шкалы: кто и когда создал контрагента (прототип statusHist('svc')).
  const history0 = service.statusHistory;
  const events = statusEvents(
    history0[0]?.from === null
      ? history0
      : [
          {
            at: c.audit.createdAt,
            from: null,
            to: 'active',
            rollback: false,
            reason: t('cp.card.start'),
            actor: c.audit.createdBy,
          },
          ...history0,
        ],
  );
  const steps = serviceScaleSteps(entries);
  const run = (action: string) => {
    const entry = entries.find((e) => !('separator' in e) && e.id === action);
    if (entry && !('separator' in entry) && !entry.disabled) entry.run?.();
  };
  const view = scaleView(t, {
    scale: 'service',
    status: c.serviceStatus,
    history: events,
    next: Object.keys(steps.next),
    back: steps.back,
  });
  const history = historyView(t, 'service', events, new Date());
  return (
    <div className="flex min-w-0 flex-col gap-2.5 pb-3">
      <div data-service-scale="">
        {view.kind === 'none' ? (
          <StatusNone title={view.title} text={view.text} since={view.since} undo={null} />
        ) : view.kind === 'pill' ? (
          <StatusPill {...view.pill} />
        ) : (
          <StatusScale
            {...view.props}
            onStep={(to) => {
              const action = steps.next[to];
              if (action) run(action);
            }}
            onBack={() => run('rollback')}
          />
        )}
      </div>
      <ServicePlanNote
        service={service}
        onCancelPause={onCancelPause ? () => onCancelPause(c, service) : null}
      />
      {service.kind === 'regular' ? (
        <span data-service-periods="">
          <Hint>
            {service.periodsText
              ? t('svc.periods', { text: servicePeriodsText(t, service) })
              : t('svc.periods.none')}
          </Hint>
        </span>
      ) : null}
      {history.rows.length ? (
        <StatusHistoryDetails title={t('cp.card.status_history')}>
          <StatusHistory rows={history.rows} totals={history.totals} labels={historyLabels(t)} />
        </StatusHistoryDetails>
      ) : null}
    </div>
  );
}

/** Статус обслуживания коротко в строке состояния (прототип `scaleMini0('svc', …)`). */
function ServiceMini({ t, c }: { t: Translate; c: Contractor }) {
  const view = miniView(t, { scale: 'service', status: c.serviceStatus, history: [] });
  if (view.kind === 'none') return <StatusMiniNone label={view.label} title={view.title} />;
  if (view.kind === 'pill') return <StatusPill {...view.pill} size="sm" />;
  return <StatusMini {...view.props} />;
}

/** Целые сомы на маленькой карточке (прототип `fmtM(…, false)`). */
const wholeSom = (tyiyn: number) => formatSom(Math.round(tyiyn / 100) * 100, 'auto');

/**
 * Что горит — маленькими карточками (решение заказчика 18.11.2026; прототип v142 `.cp-hot`): «Просрочено
 * отчётов», «Осталось оплатить», «На счёте», «Долг за обслуживание». Карточка есть, только когда есть её
 * вкладка и число больше нуля; нажатие открывает вкладку.
 */
function HotPlates({
  t,
  c,
  tabs,
  onTab,
}: {
  t: Translate;
  c: Contractor;
  tabs: ReadonlySet<ContractorCardTab>;
  onTab: (tab: ContractorCardTab) => void;
}) {
  const money = useQuery({
    ...contractorMoneyQuery(c.id, null),
    enabled: tabs.has('money'),
    retry: false,
  }).data;
  const fees = useQuery({ ...contractorFeesQuery(c.id), enabled: tabs.has('fee') }).data;
  const som = t('report.plate.som');
  const hot = hotPlates({
    overdue: c.overdue,
    owe: money?.owe ?? null,
    avail: money?.balance.available ?? null,
    feeDebt: fees?.debt ?? null,
    tabs,
  }).map((p): Omit<PlateProps, 'id'> & { tab: HotTab } => {
    if (p.kind === 'overdue') {
      return {
        tab: p.tab,
        label: t('cp.card.hot.overdue'),
        value: String(p.value),
        color: 'red',
        icon: 'alert',
        danger: true,
      };
    }
    const sum = { tab: p.tab, value: wholeSom(p.value), unit: som };
    if (p.kind === 'owe') {
      return {
        ...sum,
        label: t('cp.card.hot.owe'),
        color: p.short ? 'orange' : 'yellow',
        icon: 'file',
      };
    }
    if (p.kind === 'avail') {
      return { ...sum, label: t('cp.card.hot.avail'), color: 'blue', icon: 'wallet' };
    }
    return { ...sum, label: t('cp.card.hot.fee'), color: 'red', icon: 'coins', danger: true };
  });
  if (!hot.length) return null;
  return (
    <div
      data-cp-hot=""
      // Н-102: на ПК — как прототип v180 (css/compact.css `.plates` позже `.cp-hot`): плитка от 184px,
      // число в одной строке с подписью.
      className="grid grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-2 max-md:grid-cols-2 max-md:gap-2.5"
    >
      {hot.map(({ tab, ...plate }, i) => (
        <Plate
          key={i}
          id={`hot-${i}`}
          {...plate}
          small
          title={t('cp.card.hot.title')}
          onClick={() => onTab(tab)}
        />
      ))}
    </div>
  );
}

export function MainTab({
  t,
  c,
  service,
  serviceActions,
  onResponsible,
  onEdit,
  onCancelPause,
  onPick,
  tabs,
  onTab,
}: ContractorCardProps & {
  t: Translate;
  c: Contractor;
  service: ContractorService | undefined;
  onPick: () => void;
  /** Вкладки карточки: «что горит» ведёт только на те, что есть. */
  tabs: ReadonlySet<ContractorCardTab>;
  onTab: (tab: ContractorCardTab) => void;
}) {
  const { access } = useShell();
  const regular = c.kind !== 'oneoff';
  const live = c.serviceStatus !== 'archived';
  const entries = service ? serviceActions(c, service) : [];
  const catalog = useQuery(catalogQuery).data;
  const edits = useCardEdits(c, catalog);
  const money = useMoneySettingsItems(c);
  const feeSeen = access.feature('fee') && access.can('fee') && regular;
  const regEmpty = registrationRows(t, c).every(([, v]) => !v);
  return (
    <>
      <StatusLine
        id={`c${c.id}`}
        label={t('cp.card.scale')}
        minis={
          <>
            <ServiceMini t={t} c={c} />
            {regular ? null : <Tag>{t('cp.card.oneoff_tag')}</Tag>}
          </>
        }
        parts={[
          c.phone ? (
            <>
              <Icon name="phone" size="sm" />
              <PhoneLinks t={t} phone={c.phone} text={c.phoneText} />
            </>
          ) : null,
          <>
            <Icon name="user" size="sm" />
            <span data-cp-resp-name="">
              {c.responsible ? (
                c.responsible.shortName
              ) : (
                <Pill tone="caution" icon="alert">
                  {t('cp.card.responsible_none')}
                </Pill>
              )}
            </span>
            <ActingTag of={[c.responsible?.id]} />
            {onResponsible && live ? (
              <button
                type="button"
                data-cp-resp=""
                // Н-102: ссылкой, как прототип `.linkbtn` (цвет ссылки, подчёркнуто).
                className={linkButtonClass()}
                onClick={() => onResponsible(c)}
              >
                {t('cp.card.responsible_change')}
              </button>
            ) : null}
          </>,
        ]}
        full={
          service ? (
            <ServiceFull
              t={t}
              c={c}
              service={service}
              entries={entries}
              onCancelPause={onCancelPause}
            />
          ) : undefined
        }
      />
      <HotPlates t={t} c={c} tabs={tabs} onTab={onTab} />
      <ReregPlates c={c} />
      <PlannedChanges c={c} onEdit={onEdit} onPick={onPick} />
      {regular || c.gked ? <GkedNotesView notes={c.gkedNotes} /> : null}
      <Box>
        <KeyValues items={mainItems(t, c, { onEdit }, { edits, catalog })} />
        <InfoJournal contractorId={c.id} />
        <Fold title={t('cp.card.det.contract')} data-cp-det="contract">
          <KeyValues items={contractItems(t, c, feeSeen)} />
        </Fold>
        {money.length ? (
          <Fold title={t('cp.card.det.pay')} data-cp-det="pay">
            <KeyValues items={money} />
          </Fold>
        ) : null}
        <Fold
          title={
            <>
              {t('cp.card.reg')}
              {regEmpty ? (
                <span className="font-normal text-faint">{t('cp.card.reg_empty_tag')}</span>
              ) : null}
            </>
          }
          data-cp-det="reg"
        >
          <RegistrationBox t={t} c={c} />
        </Fold>
      </Box>
      <ContractorListsBoxes c={c} />
      <AssignmentsBox t={t} c={c} onPick={regular ? onPick : null} />
      <PageFold t={t} contractorId={c.id} />
      {edits.dialogs}
    </>
  );
}

/**
 * «Страница клиента» свёрнута (прототип v137 `details.cp-pgd`): в строке — «включена» или «выключена»;
 * раскрытой остаётся, пока карточка открыта.
 */
function PageFold({ t, contractorId }: { t: Translate; contractorId: string }) {
  const { access } = useShell();
  const [open, setOpen] = useState(false);
  const page = useQuery({
    ...contractorPageQuery(contractorId),
    enabled: access.feature('cppage'),
  }).data;
  if (!page) return null;
  return (
    <Fold
      box
      open={open}
      onToggle={setOpen}
      data-cp-page-fold=""
      title={
        <>
          <span className="text-[11.5px] font-bold tracking-[.08em] text-faint uppercase">
            {t('cp.card.page')}
          </span>
          <span className="text-[12.5px] font-medium text-faint">
            {t(page.enabled ? 'cp.card.page_on' : 'cp.card.page_off')}
          </span>
        </>
      }
    >
      <ContractorPageBox contractorId={contractorId} bare />
    </Fold>
  );
}

/**
 * Строки «Основного» (прототип v137 openCp, `.kv`): виды деятельности, режим, льготы, тариф Соцфонда,
 * основания, размер бизнеса, налоговый орган текстом (меняется в «Изменить»), форма собственности;
 * руководитель, контактное лицо и примечание — только заполненные. ИНН, телефон, ответственный, тип и
 * статус обслуживания — в шапке и строке состояния, «Создал» и «Изменил» — в «Истории».
 */
function mainItems(
  t: Translate,
  c: Contractor,
  run: Pick<ContractorCardProps, 'onEdit'>,
  { edits, catalog }: { edits: CardEdits; catalog: Catalog | undefined },
): KeyValueItem[] {
  // Режим полным названием из справочника (прототип REGIME_FULL), отключённый — как сохранён.
  const regimeName = (r: { code: string; name: string }) =>
    catalog?.regimes.find((x) => x.code === r.code)?.fullName || r.name;
  const regular = c.kind !== 'oneoff';
  const live = c.serviceStatus !== 'archived';
  const gked = (code: string, name: string) => (
    <span className="block">
      <span className="font-mono font-semibold">{code}</span> {name}
    </span>
  );
  const items: KeyValueItem[] = [
    {
      id: 'gked',
      label: t('cp.card.gked'),
      value: c.gked ? (
        gked(c.gked.code, c.gked.name)
      ) : (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <Pill tone="warn" icon="alert">
            {t('cp.card.gked_none')}
          </Pill>
          {run.onEdit && live ? (
            <button
              type="button"
              data-gked-fix=""
              className="cursor-pointer text-[12px] text-accent underline-offset-2 hover:underline"
              onClick={() => run.onEdit?.(c)}
            >
              {t('cp.card.gked_fix')}
            </button>
          ) : null}
        </span>
      ),
    },
    ...(c.gkedExtra.length
      ? [
          {
            id: 'gked-extra',
            label: t('cp.card.gked_extra'),
            value: (
              <>
                {c.gkedExtra.map((g) => (
                  <span key={g.code}>{gked(g.code, g.name)}</span>
                ))}
              </>
            ),
          },
        ]
      : []),
    {
      id: 'regime',
      label: t('cp.card.regime'),
      value: c.regime ? (
        <>
          {regimeName(c.regime)}
          {c.regime2 ? (
            <>
              {' '}
              <Faint>{t('cp.card.regime2')}</Faint> {regimeName(c.regime2)}
            </>
          ) : null}
          {/* Режим не подходит импортёру или экспортёру (доработки 19.12.2026, П10; прототип v211 `rw-pill`). */}
          {c.regimeWarning ? (
            <span
              data-testid="cp-regime-warn"
              title={c.regimeWarning}
              className="ml-1.5 inline-flex items-start gap-[5px] rounded-full bg-warn-bg py-0 pr-[7px] pl-[6px] text-left align-middle text-[11px] leading-[1.35] font-semibold text-warn-label"
            >
              <Icon name="alert" size="sm" className="mt-px" />
              {c.regimeWarning}
            </span>
          ) : null}
        </>
      ) : (
        <span className="inline-flex flex-wrap items-center gap-1">
          <Pill tone="warn" icon="alert">
            {t('cp.card.regime_none')}
          </Pill>
          <InfoTip label={t('cp.card.regime')} text={t('cp.card.regime_none_hint')} />
        </span>
      ),
    },
    { id: 'benefits', label: t('cp.card.benefits'), value: edits.benefits },
  ];
  if (edits.socfund) {
    items.push({ id: 'socfund', label: t('cp.socfund.title'), value: edits.socfund, span2: true });
  }
  if (regular) {
    items.push(
      {
        id: 'bases',
        label: t('cp.card.bases'),
        value: c.bases.length ? (
          c.bases.map((b) => b.name).join(', ')
        ) : (
          <Faint>{t('cp.card.none')}</Faint>
        ),
      },
      { id: 'size', label: t('cp.card.size'), value: t(`cp.biz.${c.bizSize}`) },
    );
  }
  items.push(
    // Основное УГНС и места учёта (доработки 11.12.2026, места учёта, П1; прототип v208 `plKv`).
    { id: 'office', label: edits.places.label, value: edits.places.value },
    { id: 'form', label: t('cp.card.form'), value: c.form.name },
  );
  if (c.head) items.push({ id: 'head', label: t('cp.card.head'), value: c.head });
  if (c.contact) items.push({ id: 'contact', label: t('cp.card.contact'), value: c.contact });
  if (c.note) {
    items.push({
      id: 'note',
      label: t('cp.card.note'),
      value: <span className="whitespace-pre-wrap">{c.note}</span>,
    });
  }
  return items;
}

/**
 * «Договор и обслуживание» (прототип v137 `details.rc-det`): начало обслуживания, договор, день оплаты и
 * стоимость обслуживания (кто видит плату, у постоянного), тип обслуживания.
 */
function contractItems(t: Translate, c: Contractor, feeSeen: boolean): KeyValueItem[] {
  const regular = c.kind !== 'oneoff';
  const items: KeyValueItem[] = [
    { id: 'start', label: t('cp.card.start'), value: formatDateRu(c.startDate) },
    { id: 'contract', label: t('cp.card.contract'), value: contractText(t, c) || '—' },
  ];
  if (feeSeen && c.feeDay !== null) {
    items.push({
      id: 'fee-day',
      label: t('cp.card.fee_day'),
      value: t('cp.card.fee_day_value', { n: c.feeDay }),
    });
  }
  if (feeSeen && c.tariff) {
    items.push({
      id: 'fee',
      label: t('cp.col.fee'),
      value: (
        <>
          {formatSom(c.tariff.amount)}{' '}
          <Faint>{t(c.tariff.period === 'Y' ? 'cp.list.per_year' : 'cp.list.per_month')}</Faint>
        </>
      ),
    });
  }
  items.push({
    id: 'kind',
    label: t('cp.card.kind'),
    value: regular
      ? t('cp.card.kind_regular')
      : c.oneOffSince
        ? t('cp.card.kind_oneoff_since', { month: monthLabelGen(c.oneOffSince) })
        : t('cp.card.kind_oneoff_full'),
  });
  return items;
}

/** Строки «Регистрационных данных» (прототип regKvBox): незаполненные — без значения. */
function registrationRows(t: Translate, c: Contractor): [string, string | undefined][] {
  const r = c.registration;
  return [
    ['cp.reg.full_name', r.fullName],
    ['cp.reg.reg_no', r.regNo],
    ['cp.reg.reg_date', r.regDate && formatDateRu(r.regDate)],
    ['cp.reg.rereg_date', r.reRegDate && formatDateRu(r.reRegDate)],
    ['cp.reg.okpo', r.okpo],
    ['cp.reg.address', r.address],
    ['cp.reg.founders', r.founders === undefined ? undefined : String(r.founders)],
    [
      'cp.reg.foreign',
      r.foreign && t(r.foreign === 'yes' ? 'cp.reg.foreign_yes' : 'cp.reg.foreign_no'),
    ],
    ['cp.reg.email', r.email],
  ];
}

/**
 * «Регистрационные данные» внутри свёрнутого блока (прототип v137 `details.rc-det` с regKvBox):
 * незаполненные — «—»; пустой блок — подсказка; у созданного из свидетельства и выписки — подпись «из
 * свидетельства и выписки», у ИП — «из свидетельства ИП» (прототип v82: по форме собственности «ИП»).
 */
function RegistrationBox({ t, c }: { t: Translate; c: Contractor }) {
  const rows = registrationRows(t, c);
  const empty = rows.every(([, v]) => !v);
  return (
    <div data-cp-reg="" className="flex flex-col gap-2">
      {c.regdocs ? (
        <span className="text-[12px] font-medium text-faint" data-cp-reg-docs="">
          {t(c.form.name === IP_FORM_NAME ? 'cp.rd.card_label_ip' : 'cp.rd.card_label')}
        </span>
      ) : null}
      {empty ? (
        <Faint>{t('cp.card.reg_empty')}</Faint>
      ) : (
        <KeyValues
          items={rows.map(([key, v]) => ({
            id: key,
            label: t(key as 'cp.reg.okpo'),
            value: v || '—',
          }))}
        />
      )}
    </div>
  );
}
