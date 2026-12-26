'use client';

import {
  formatCount,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  homePlateTarget,
  pluralForm,
  weekdayMondayFirst,
  type HomePlate,
  type UiTextKey,
} from '@buhuchet/domain';
import type { HomeSummary } from '@buhuchet/shared';
import {
  buttonClass,
  HelpTip,
  Icon,
  linkButtonClass,
  Note,
  Plate,
  Plates,
  Tag,
  type PlateProps,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { presetHref } from '../lists/preset';
import { useModuleStats } from '../lists/stats';
import { useReportActions } from '../reports/report-actions';
import { useShell } from '../shell/context';
import { tabHref } from '../shell/modules';
import { useTaskActions } from '../tasks/task-actions';
import { HomeCalendar } from './home-calendar';
import { homeSummaryQuery, useHomeRefreshOnSave } from './home-data';

/** «18 октября, воскресенье» (прототип: `MONTHS_G`, `DOW`). */
function todayText(t: Translate, today: string): string {
  return t('home.hello.date', {
    d: Number(today.slice(8, 10)),
    month: t(`rule.month_gen.${Number(today.slice(5, 7))}` as UiTextKey),
    dow: t(`pdicts.cal.dow.${weekdayMondayFirst(today)}` as UiTextKey),
  });
}

/**
 * Строка приветствия (прототип v139 `.hello`, решение заказчика 17.11.2026 «Меньше текста»): только
 * «Сегодня …»; у сотрудника, который видит не всю организацию, — метка «Только мои»; в выходной —
 * «выходной» с подсказкой «?», какая неделя показана. «Вы видите всю организацию» и дат недели нет:
 * даты — в плашке «На этой неделе». На ПК (замечания заказчика 29.11.2026 к v176) строки «Сегодня …» и
 * «выходной» нет — день недели, дата и время в верхней панели; остаётся только «Только мои».
 */
function Hello({ t, s }: { t: Translate; s: HomeSummary }) {
  return (
    <div
      data-home-hello=""
      className={`flex flex-wrap items-center gap-2.5 text-[13.5px] text-muted ${s.seeAll ? 'md:hidden' : ''}`}
    >
      <span className="md:hidden">
        {t('home.hello.today')} <b className="text-ink">{todayText(t, s.today)}</b>
      </span>
      {!s.seeAll && (
        <span data-home-own="">
          <Tag title={t('home.hello.own')}>{t('home.hello.own_tag')}</Tag>
        </span>
      )}
      {s.weekend && (
        <span className="inline-flex items-center gap-1 text-faint md:hidden" data-home-day-off="">
          {t('home.hello.day_off')}
          <HelpTip
            label={t('home.hello.day_off')}
            text={t('home.hello.day_off_tip', {
              from: formatDateRu(s.weekFrom).slice(0, 5),
              to: formatDateRu(s.weekTo).slice(0, 5),
            })}
          />
        </span>
      )}
    </div>
  );
}

/** Плашки «Сводки» по порядку прототипа; нет части — нет плашки. */
function platesOf(t: Translate, s: HomeSummary, repConfirm: boolean): PlateProps[] {
  const p = s.plates;
  const out: PlateProps[] = [];
  if (p.ovr)
    out.push({
      id: 'ovr',
      icon: 'alert',
      color: p.ovr.count ? 'red' : 'green',
      label: t('home.plate.ovr'),
      value: formatCount(p.ovr.count),
      sub: t(p.ovr.count ? 'home.plate.ovr_sub' : 'home.plate.ovr_none'),
    });
  if (p.ovp)
    out.push({
      id: 'ovp',
      icon: 'wallet',
      color: p.ovp.count ? 'red' : 'green',
      label: t('home.plate.ovp'),
      value: formatCount(p.ovp.count),
      sub: p.ovp.count
        ? t('home.plate.ovp_sub', { amount: formatSomWithUnit(p.ovp.left) })
        : t('home.plate.ovp_none'),
    });
  if (p.wks)
    out.push({
      id: 'wks',
      icon: 'send',
      color: 'yellow',
      label: t('home.plate.wks'),
      value: formatCount(p.wks.count),
      sub: t('home.plate.wks_sub', { date: formatDateRu(s.weekTo) }),
    });
  if (p.wkp)
    out.push({
      id: 'wkp',
      icon: 'coins',
      color: 'yellow',
      label: t('home.plate.wkp'),
      value: formatCount(p.wkp.count),
      sub: formatSomWithUnit(p.wkp.left),
    });
  if (p.wait)
    out.push({
      id: 'wait',
      icon: 'hourglass',
      color: 'blue',
      label: t('home.plate.wait'),
      value: formatCount(p.wait.count),
      sub: t(repConfirm ? 'home.plate.wait_mine' : 'home.plate.wait_sub'),
    });
  if (p.tpend)
    out.push({
      id: 'tpend',
      icon: 'hourglass',
      color: p.tpend.count ? 'purple' : 'green',
      label: t('home.plate.tpend'),
      value: formatCount(p.tpend.count),
      sub: t(p.tpend.count ? 'home.plate.tpend_sub' : 'home.plate.tpend_none'),
    });
  if (p.kmiss)
    out.push({
      id: 'kmiss',
      icon: 'gauge',
      color: p.kmiss.count ? (p.kmiss.overdue ? 'red' : 'yellow') : 'green',
      label: t('home.plate.kmiss'),
      value: formatCount(p.kmiss.count),
      sub: t(
        p.kmiss.count
          ? p.kmiss.overdue
            ? 'home.plate.kmiss_over'
            : 'home.plate.kmiss_soon'
          : 'home.plate.kmiss_none',
      ),
    });
  if (p.tsk)
    out.push({
      id: 'tsk',
      icon: 'task',
      color: 'purple',
      label: t('home.plate.tsk'),
      value: formatCount(p.tsk.count),
      sub: p.tsk.overdue
        ? t('home.plate.tsk_over', { n: formatCount(p.tsk.overdue) })
        : t('home.plate.tsk_sub'),
    });
  // Доработки 29.11.2026, п. 1 (прототип v177): «Должники по обслуживанию» — плашкой в общем ряду на две
  // колонки (длинная сумма) вместо блока внизу; сумма — целыми сомами, как `fmtM(…, false)` прототипа.
  if (s.debtors)
    out.push({
      id: 'deb',
      icon: 'wallet',
      color: s.debtors.count ? 'orange' : 'green',
      label: t('home.debtors.title'),
      value: formatSom(Math.round(s.debtors.sum / 100) * 100, 'auto'),
      unit: t('home.an.som'),
      sub: s.debtors.count
        ? t(`home.plate.deb_sub.${pluralForm(s.debtors.count)}`, {
            n: formatCount(s.debtors.count),
          }) +
          (s.debtors.archived
            ? t('home.plate.deb_archived', { n: formatCount(s.debtors.archived) })
            : '')
        : t('home.plate.deb_none'),
      wide: true,
    });
  return out;
}

/**
 * «Главная» → «Сводка» (ТЗ «Главная»; прототип modules/home.js, `renderHome`): строка приветствия;
 * организации без контрагентов — подсказка «Добавьте контрагентов…» и та же сводка с нулями, без
 * чек-листов и обучающих плашек; плашки (нажатие открывает список с тем же фильтром — в нём столько же
 * строк, сколько на плашке); «Должники по обслуживанию» — плашкой (прототип v177). Под плашками —
 * «Календарь» (доработки 29.11.2026, прототип v172–v175), под ним в ряд «Ждут моих действий» и
 * «Статистика» по выбранному в календаре. Что не разрешают права и функции, не приходит с сервера и не
 * показывается.
 */
export function HomeSummaryTab() {
  const t = useT();
  const router = useRouter();
  const { access } = useShell();
  const stats = useModuleStats('home');
  const summary = useQuery(homeSummaryQuery);
  const reports = useReportActions();
  const tasks = useTaskActions();
  useHomeRefreshOnSave();
  const s = summary.data;

  if (summary.isError) {
    return (
      <Note tone="bad" icon="alert">
        {t('home.load_error')}{' '}
        <button type="button" className={linkButtonClass()} onClick={() => void summary.refetch()}>
          {t('grid.retry')}
        </button>
      </Note>
    );
  }
  if (!s) return <div data-home-loading="" className="min-h-[200px]" aria-busy="true" />;

  const goPlate = (plate: HomePlate) => {
    const target = homePlateTarget(plate, {
      week: { from: s.weekFrom, to: s.weekTo },
      today: s.today,
      tasksAll: access.can('tasksAll'),
    });
    router.push(presetHref(target.module, target.tab, target.filters));
  };
  const plates = platesOf(t, s, access.can('repConfirm'));
  const canAddCp = access.can('createCp') || access.can('cpImport');

  return (
    <div data-home-summary="" className="flex flex-col gap-3.5">
      <Hello t={t} s={s} />
      {s.noContractors ? (
        <div data-home-empty="">
          <Note icon="building" center>
            <div className="flex flex-wrap items-center gap-[9px]">
              <span className="min-w-0 grow">{t('home.empty.text')}</span>
              {canAddCp ? (
                <button
                  type="button"
                  className={`${buttonClass('cta', 'sm')} shrink-0`}
                  onClick={() => router.push(tabHref('cps', 'all'))}
                >
                  <Icon name="plus" size="sm" />
                  {t('home.empty.go')}
                </button>
              ) : null}
            </div>
          </Note>
        </div>
      ) : null}
      {plates.length ? (
        <Plates shown={stats.shown}>
          {plates.map((p) => (
            <Plate
              key={p.id}
              {...p}
              onClick={() =>
                p.id === 'deb' ? router.push(tabHref('cps', 'debtors')) : goPlate(p.id as HomePlate)
              }
            />
          ))}
        </Plates>
      ) : null}
      <HomeCalendar
        today={s.today}
        openReport={(id) => reports.openCard({ id })}
        openTask={tasks.openById}
        newTask={(date) => tasks.newTask({ date })}
      />
      {reports.dialogs}
      {tasks.dialogs}
    </div>
  );
}
