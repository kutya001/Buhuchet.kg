'use client';

import {
  formatCount,
  formatSomWithUnit,
  type GridKey,
  type ListFilterValue,
} from '@buhuchet/domain';
import { ContractorList, ListValues, type ContractorRow } from '@buhuchet/shared';
import { DataGrid, EmptyState, Plate, Plates, type PlateProps } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { api, apiFailure } from '../api-client';
import { missingSummaryQuery } from '../kpi/kpi-data';
import { useT } from '../l10n/provider';
import { contractorsEmptyView } from './contractors-empty';
import { useListExport } from '../lists/export';
import { useGridLabels } from '../lists/grid-labels';
import { useModuleStats } from '../lists/stats';
import { useListPage, type FetchListPage } from '../lists/use-list-page';
import { useViewSettings } from '../lists/view-settings';
import { dropAddressParam, linkedRecordId } from '../record-link';
import { useShell } from '../shell/context';
import { tabHref } from '../shell/modules';
import { actingUntil, withActing } from '../staff/acting';
import { openContractorCard } from './card-store';
import { useContractorActions } from './contractor-actions';
import { useContractorAddRequest } from './contractor-add';
import { useContractorImport } from './contractor-import';
import {
  CONTRACTOR_AUDIT,
  CONTRACTOR_DEFAULT_SORT,
  CONTRACTOR_DEFAULT_VISIBLE,
  DEBTORS_DEFAULT_SORT,
  DEBTORS_DEFAULT_VISIBLE,
  contractorColumns,
  feeSetOk,
  contractorTone,
  withColumnShown,
} from './contractor-columns';
import { contractorKanban } from './contractor-board';
import { boardResponsibleQuery, contractorSummaryQuery } from './contractor-data';

/** «Все», «Мои контрагенты», «Должники» (с долгом за обслуживание; при «Плате за обслуживание»). */
export type ContractorTab = 'all' | 'mine' | 'debtors';

type Filters = Readonly<Record<string, ListFilterValue>>;

const enumIs = (f: Filters, key: string, val: string) => {
  const x = f[key];
  return x?.type === 'enum' && x.vals.length === 1 && x.vals[0] === val;
};

/**
 * Фильтры плашек (прототип renderCps, `pl.onclick`): плашка ставит один фильтр вместо прежних; нажатая
 * ещё раз — снимает. «С просроченными отчётами» — «Просрочено» от 1.
 */
const PLATE_FILTERS: Record<string, Filters> = {
  noresp: { responsible: { type: 'enum', vals: [''] } },
  over: { overdue: { type: 'num', from: 1, to: null } },
  nogk: { gkedSet: { type: 'enum', vals: ['no'] } },
  rwarn: { regimeWarn: { type: 'enum', vals: ['yes'] } },
  sfq: { socfundAsk: { type: 'enum', vals: ['yes'] } },
  kpin: { kpiMissing: { type: 'enum', vals: ['yes'] } },
  // «Договор заканчивается» (доработки 26.12.2026, П10; прототип v223 `cend`).
  cend: { contractSoon: { type: 'enum', vals: ['yes'] } },
  pau: { service: { type: 'enum', vals: ['paused'] } },
  one: { kind: { type: 'enum', vals: ['oneoff'] } },
  arc: { service: { type: 'enum', vals: ['archived'] } },
  // «В архиве с долгом» (версия 223, П1; прототип renderCps `arcd`): долг — от тыйына.
  arcd: {
    service: { type: 'enum', vals: ['archived'] },
    debt: { type: 'num', from: 1, to: null },
  },
  nofee: { feeSet: { type: 'enum', vals: ['no'] } },
};

const plateOn = (f: Filters, id: string): boolean => {
  if (id === 'over') {
    const x = f.overdue;
    return x?.type === 'num' && x.from === 1 && x.to == null;
  }
  const want = PLATE_FILTERS[id];
  if (!want) return false;
  // «В архиве» не горит, когда выбрана «В архиве с долгом».
  if (id === 'arc' && f.debt) return false;
  return Object.entries(want).every(([k, v]) =>
    v.type === 'enum' ? enumIs(f, k, v.vals[0]!) : f[k]?.type === v.type,
  );
};

/**
 * «Контрагенты» → «Все», «Мои контрагенты» или «Должники» (ТЗ «Контрагенты»: вкладки, плашки, столбцы,
 * «Без ГКЭД», «Тариф под вопросом», закрепление; прототип modules/contractors.js, `renderCps`):
 * плашки-итоги (клик ставит фильтр, «Должники» — открывает вкладку), общий список с поиском,
 * фильтрами, группировкой и «В Excel». Без ответственного
 * — оранжевым, приостановленные и архивные — приглушённо; архивные видны, только если фильтр
 * «Статус обслуживания» их включает (плашка «В архиве»). Строка открывает карточку; галочки —
 * «Назначить ответственного», «Включить страницу», «В архив». На телефоне — плитки; номер телефона —
 * ссылкой «Позвонить» и кнопкой WhatsApp.
 */
export function ContractorsList({ tab }: { tab: ContractorTab }) {
  const t = useT();
  const router = useRouter();
  const contractorParam = useSearchParams().get('contractor');
  const gridKey: GridKey = `cps.${tab}`;
  const labels = useGridLabels('cp.count');
  const { search, clearSearch, access, acting } = useShell();
  const fee = access.feature('fee') && access.can('fee');
  const kpi = access.feature('indicators') && access.can('kpiView');
  const free = access.feature('taxpay') && access.can('money');
  const cps = useContractorActions();
  // Сумма или «Указать» — ссылка на «Стоимость обслуживания: <контрагент>» (доработки 10.12.2026, блок 1,
  // пункт 1; прототип `feeSetOk`): права «Видеть плату» и «Менять журнал тарифов».
  const setRate = feeSetOk(access.feature('fee'), (p) => access.can(p)) ? cps.setRate : undefined;
  // Аудит полей (доработки 20.12.2026, П5): какие столбцы-счётчики есть — по функциям и правам, как на сервере.
  const auditTasks = access.feature('tasks');
  const auditProjects = access.feature('projects') && access.can('projView');
  const auditFiles = access.feature('files') && access.can('filesView');
  const auditPage = access.feature('cppage');
  const columns = useMemo(
    () =>
      contractorColumns(t, {
        acting,
        fee,
        kpi,
        free,
        setRate,
        audit: { tasks: auditTasks, projects: auditProjects, files: auditFiles, page: auditPage },
      }),
    [t, acting, fee, kpi, free, setRate, auditTasks, auditProjects, auditFiles, auditPage],
  );
  const view = useViewSettings(gridKey);
  const stats = useModuleStats('cps');
  const summary = useQuery(contractorSummaryQuery);
  const kpiSummary = useQuery({ ...missingSummaryQuery, enabled: kpi });
  const s = summary.data;
  const extra = useMemo(() => ({ tab }), [tab]);
  const fetchPage = useCallback<FetchListPage<ContractorRow>>(async (params) => {
    const res = await api.api.contractors.$get({ query: params });
    if (!res.ok) throw await apiFailure(res);
    return ContractorList.parse(await res.json());
  }, []);
  const loadValues = useCallback(
    async (col: string, q?: string) => {
      const res = await api.api.contractors.values.$get({
        query: q ? { col, q, tab } : { col, tab },
      });
      if (!res.ok) throw await apiFailure(res);
      return ListValues.parse(await res.json());
    },
    [tab],
  );
  // Столбцы сотрудников, видные и пустыми, — те, за кем закреплены контрагенты этой вкладки (прототип
  // `cpKanban`, `show.resp`).
  const boardStaff = useQuery(boardResponsibleQuery(tab));
  const kanban = contractorKanban<ContractorRow>(t, boardStaff.data ?? [], cps.drop);
  const defaultVisible = useMemo(
    () =>
      withActing(tab === 'debtors' ? DEBTORS_DEFAULT_VISIBLE : CONTRACTOR_DEFAULT_VISIBLE, acting),
    [tab, acting],
  );
  const defaultSort = tab === 'debtors' ? DEBTORS_DEFAULT_SORT : CONTRACTOR_DEFAULT_SORT;
  const list = useListPage({
    gridKey,
    columns,
    defaultVisible,
    settings: view.settings,
    defaultSort,
    search,
    enabled: view.ready,
    fetchPage,
    extra,
    kanban,
  });
  const { params, visible, filters, setFilters } = list;
  const sendExport = useCallback(
    () => api.api.contractors.export.$get({ query: { ...params, cols: visible.join(',') } }),
    [params, visible],
  );
  const exporter = useListExport(sendExport);
  // Ссылка «Открыть на сайте» из карточки контрагента в чате бота (поток Т, задача Т5): карточка
  // контрагента и адрес без `?contractor=`. Чужой или недоступный контрагент — карточка ответит сама.
  const openLinked = useEffectEvent((value: string) => {
    dropAddressParam('contractor');
    const id = linkedRecordId(value);
    if (id) openContractorCard({ id });
  });
  useEffect(() => {
    if (contractorParam) openLinked(contractorParam);
  }, [contractorParam]);
  const importer = useContractorImport();
  useContractorAddRequest({
    contractor: cps.newContractor,
    import: importer.open,
    regdocs: cps.regdocs,
  });

  // «Без стоимости обслуживания» (доработки 10.12.2026, блок 1, пункт 2; прототип `pl.onclick`, `nofee`):
  // фильтр «Ставка указана: Нет», скрытый столбец «Стоимость обслуживания» становится видимым, а после
  // загрузки страницы список прокручивается к первой ссылке «Указать».
  const [feeScroll, setFeeScroll] = useState(0);
  const feeScrolled = useRef(0);
  const goPlate = (id: string) => {
    const want = PLATE_FILTERS[id];
    if (!want) return;
    const off = plateOn(filters, id);
    setFilters(off ? {} : want);
    if (off) return;
    if (id === 'arcd') {
      const debt = withColumnShown(view.settings, defaultVisible, 'debt');
      if (debt) void view.save(debt);
    }
    if (id !== 'nofee') return;
    const shown = withColumnShown(view.settings, defaultVisible, 'fee');
    if (shown) void view.save(shown);
    setFeeScroll((n) => n + 1);
  };
  const pageRows = list.data?.items;
  useEffect(() => {
    if (!feeScroll || feeScrolled.current === feeScroll || !pageRows) return;
    feeScrolled.current = feeScroll;
    const first = document.querySelector(`[data-cps-list="${tab}"] [data-fee-set]`);
    first?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [feeScroll, pageRows, tab]);
  const plate = (p: Omit<PlateProps, 'on' | 'onClick'>): PlateProps => ({
    ...p,
    on: plateOn(filters, p.id),
    onClick: () => goPlate(p.id),
  });

  const plates: PlateProps[] = s
    ? [
        {
          id: 'all',
          icon: 'building',
          color: 'blue',
          label: t('cp.plate.active'),
          value: formatCount(s.active),
          sub: t(s.scopeAll ? 'cp.plate.active_all' : 'cp.plate.active_mine'),
          onClick: () => setFilters({}),
        },
        // «Замещаю» (версия 223, П4): контрагенты отсутствующих; выбраны — отметка снимает фильтр.
        ...(acting.length
          ? [
              {
                id: 'dep',
                icon: 'users',
                color: 'blue',
                label: t('staff.dep.col'),
                value: formatCount(s.acting),
                sub: actingUntil(acting, (x) => t('staff.dep.plate_until', x)),
                on: !!filters.acting,
                onClick: () =>
                  setFilters(
                    filters.acting
                      ? {}
                      : { acting: { type: 'enum', vals: acting.map((x) => x.id) } },
                  ),
              } satisfies PlateProps,
            ]
          : []),
        plate({
          id: 'noresp',
          icon: 'alert',
          color: s.noResponsible ? 'orange' : 'green',
          label: t('cp.plate.no_resp'),
          value: formatCount(s.noResponsible),
          sub: t(s.noResponsible ? 'cp.plate.no_resp_sub' : 'cp.plate.no_resp_ok'),
        }),
        plate({
          id: 'over',
          icon: 'clock',
          color: s.withOverdue ? 'red' : 'green',
          label: t('cp.plate.overdue'),
          value: formatCount(s.withOverdue),
        }),
        ...(s.debtors
          ? [
              {
                id: 'deb',
                icon: 'coins',
                color: s.debtors.count ? 'red' : 'green',
                label: t('cp.plate.debtors'),
                value: formatCount(s.debtors.count),
                sub: s.debtors.count ? formatSomWithUnit(s.debtors.sum) : t('cp.plate.debtors_ok'),
                on: tab === 'debtors',
                onClick: () => router.push(tabHref('cps', 'debtors')),
              } satisfies PlateProps,
            ]
          : []),
        ...(s.noFee
          ? [
              plate({
                id: 'nofee',
                icon: 'coins',
                color: 'yellow',
                label: t('cp.plate.no_fee'),
                value: formatCount(s.noFee),
                sub: t('cp.plate.no_fee_sub'),
              }),
            ]
          : []),
        plate({
          id: 'nogk',
          icon: 'alert',
          color: s.noGked ? 'yellow' : 'green',
          label: t('cp.plate.no_gked'),
          value: formatCount(s.noGked),
          sub: t(s.noGked ? 'cp.plate.no_gked_sub' : 'cp.plate.no_gked_ok'),
        }),
        // «Режим не подходит» (доработки 19.12.2026, П10; прототип v211 renderCps `rwarn`): только когда такие есть.
        ...(s.regimeWarn
          ? [
              plate({
                id: 'rwarn',
                icon: 'alert',
                color: 'yellow',
                label: t('cp.plate.regime_warn'),
                value: formatCount(s.regimeWarn),
                sub: t('cp.plate.regime_warn_sub'),
              }),
            ]
          : []),
        plate({
          id: 'sfq',
          icon: 'shield',
          color: s.socfundAsk ? 'yellow' : 'green',
          label: t('cp.plate.socfund'),
          value: formatCount(s.socfundAsk),
          sub: t(s.socfundAsk ? 'cp.plate.socfund_sub' : 'cp.plate.socfund_ok'),
        }),
        ...(s.kpiMissing !== null
          ? [
              plate({
                id: 'kpin',
                icon: 'gauge',
                color: s.kpiMissing ? (kpiSummary.data?.overdue ? 'red' : 'yellow') : 'green',
                label: t('cp.plate.kpi'),
                value: formatCount(s.kpiMissing),
                sub: t(s.kpiMissing ? 'cp.plate.kpi_sub' : 'cp.plate.kpi_ok'),
              }),
            ]
          : []),
        ...(s.contractSoon
          ? [
              plate({
                id: 'cend',
                icon: 'file',
                color: 'yellow',
                label: t('cp.plate.contract_soon'),
                value: formatCount(s.contractSoon),
                sub: t('cp.plate.contract_soon_sub'),
              }),
            ]
          : []),
        plate({
          id: 'pau',
          icon: 'pause',
          color: 'yellow',
          label: t('cp.plate.paused'),
          value: formatCount(s.paused),
        }),
        plate({
          id: 'one',
          icon: 'briefcase',
          color: 'purple',
          label: t('cp.plate.oneoff'),
          value: formatCount(s.oneoff),
        }),
        plate({
          id: 'arc',
          icon: 'archive',
          color: 'gray',
          label: t('cp.plate.archived'),
          value: formatCount(s.archived),
          sub: t('cp.plate.archived_sub'),
        }),
        ...(s.archivedDebtors?.count
          ? [
              plate({
                id: 'arcd',
                icon: 'coins',
                color: 'red',
                label: t('cp.plate.archived_debt'),
                value: formatCount(s.archivedDebtors.count),
                sub: formatSomWithUnit(s.archivedDebtors.sum),
              }),
            ]
          : []),
      ]
    : [];

  // В организации контрагентов нет совсем (при любой области, прототип `!CPS.length`) — первый вход на
  // любой вкладке; есть, а вкладка пуста — по вкладке.
  const first = !!s && s.orgEmpty;
  const emptyView = contractorsEmptyView(tab, first, {
    createCp: access.can('createCp'),
    cpImport: access.can('cpImport'),
  });
  const emptyActions = emptyView.actions.map((id) =>
    id === 'add'
      ? {
          id,
          icon: 'plus' as const,
          label: t(emptyView.addLabel),
          primary: true,
          onClick: () => cps.newContractor(),
        }
      : { id, icon: 'paste' as const, label: t('cp.import.open'), onClick: importer.open },
  );
  const empty = (
    <EmptyState
      icon="building"
      title={t(emptyView.title)}
      {...(emptyView.text ? { text: t('cp.empty.first_text') } : {})}
      {...(emptyActions.length ? { actions: emptyActions } : {})}
    />
  );

  return (
    <div className="flex flex-col gap-3.5" data-cps-list={tab}>
      {plates.length ? (
        <Plates shown={stats.shown}>
          {plates.map((p) => (
            <Plate key={p.id} {...p} />
          ))}
        </Plates>
      ) : null}
      <DataGrid
        columns={columns}
        audit={CONTRACTOR_AUDIT}
        defaultVisible={defaultVisible}
        defaultSort={defaultSort}
        settings={view.settings}
        onSettingsChange={view.save}
        onResetView={() => void view.reset()}
        data={view.ready ? list.data : undefined}
        onPageChange={list.setPage}
        error={list.error}
        errorText={list.errorText}
        errorTextOf={list.errorTextOf}
        onRetry={list.retry}
        filters={filters}
        onFiltersChange={setFilters}
        loadValues={loadValues}
        search={search}
        onClearSearch={clearSearch}
        onExport={access.can('export') ? () => void exporter.run() : undefined}
        exporting={exporter.exporting}
        empty={empty}
        rowKey={(r) => r.id}
        titleKey="name"
        kanban={kanban}
        rowTone={contractorTone}
        label={t('nav.counterparties')}
        labels={labels}
        actions={cps.actions}
        onOpen={(r) => openContractorCard(r)}
        bulk={cps.bulk}
      />
      {cps.dialogs}
      {importer.dialog}
    </div>
  );
}
