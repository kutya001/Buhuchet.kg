'use client';

import {
  bishkekDate,
  formatMomentRu,
  SITE_ANIMATIONS,
  SITE_FONTS,
  SITE_MODES,
  SITE_OFF_REASON_MAX,
  SITE_RADII,
  SITE_STYLES,
  siteAnimationOf,
  siteModeOf,
  type ListSort,
  type SiteBlockKind,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  AdminSites,
  SiteTheme,
  type AdminSiteComplaint,
  type AdminSiteItem,
} from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  DataGrid,
  EmptyState,
  Field,
  Icon,
  inputClass,
  Modal,
  Note,
  Pill,
  Segments,
  useToast,
  type ActionEntry,
  type GridColumn,
} from '@buhuchet/ui';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { localGridPage, type LocalColumn } from '../../admin/subs-model';
import { api, apiFailure, callApi } from '../../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { useErrorText, useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { useGridLabels } from '../../lists/grid-labels';
import { useListPage, type FetchListPage } from '../../lists/use-list-page';
import { useViewSettings } from '../../lists/view-settings';
import { dropAddressParam } from '../../record-link';
import { useShell } from '../../shell/context';
import { blockName } from '../editor/model';
import {
  adminSiteState,
  adminSiteTone,
  complaintReasonText,
  newTemplateCode,
  TEMPLATE_KINDS,
  templateBlocks,
  templateKind,
  templateWidth,
} from './admin-model';
import '../site.css';

/*
 * Админка → «Организации» → «Сайты организаций» (доработки 20.12.2026, сайт П5, П7; прототип
 * admin/site-admin.js `renderSitesAdm`): «Сайты» — снять с публикации с причиной и разрешить снова; «Жалобы»
 * посетителей — «Нарушения нет» или снять сайт; «Шаблоны» — новый шаблон без правки программы. Текст обращений
 * посетителей администратор не видит — только их число. «Сменить адрес» — прежний адрес сайта 90 дней ведёт на
 * новый; «Выключить «Написать нам»» — сайт открыт, обращений не принимает.
 */

type Part = 'sites' | 'cmp' | 'tpl';
type Template = AdminSites['templates'][number];

const adminSitesQuery = queryOptions({
  queryKey: ['admin', 'sites'],
  queryFn: async () => {
    const res = await api.api.admin.sites.$get();
    if (!res.ok) throw await apiFailure(res);
    return AdminSites.parse(await res.json());
  },
});

const siteAddress = (slug: string) => `buhuchet.kg/${slug}`;
const momentText = (v: string | null) => (v ? formatMomentRu(new Date(v)) : '');
const momentSort = (v: string | null) => (v ? Date.parse(v) : 0);

/** Списки вкладки берут данные из одного ответа: страницу собирает браузер. */
function useLocalList<Row>(
  gridKey: 'orgs.sites' | 'orgs.sitecmp' | 'orgs.sitetpl',
  columns: GridColumn<Row>[],
  rowsOf: (d: AdminSites) => Row[],
  sortValue: Record<string, (r: Row) => number>,
  defaultSort: ListSort,
) {
  const client = useQueryClient();
  const view = useViewSettings(gridKey);
  const { search, clearSearch } = useShell();
  const local = useMemo<LocalColumn<Row>[]>(
    () => columns.map((c) => ({ key: c.key, text: c.text, sortValue: sortValue[c.key] })),
    [columns, sortValue],
  );
  const fetchPage = useCallback<FetchListPage<Row>>(
    async (params) => {
      const data = await client.fetchQuery({ ...adminSitesQuery, staleTime: 5_000 });
      return localGridPage(rowsOf(data), params, local);
    },
    [client, local, rowsOf],
  );
  const list = useListPage({
    gridKey,
    columns,
    audit: false,
    defaultVisible: columns.map((c) => c.key),
    settings: view.settings,
    defaultSort,
    search,
    enabled: view.ready,
    fetchPage,
  });
  return { view, list, search, clearSearch };
}

/** После правки: ответ вкладки заново, списки перечитать. */
function useAdminSitesRefresh() {
  const client = useQueryClient();
  return useCallback(async () => {
    await client.invalidateQueries({ queryKey: adminSitesQuery.queryKey });
    await client.invalidateQueries({ queryKey: ['list', 'orgs.sites'] });
    await client.invalidateQueries({ queryKey: ['list', 'orgs.sitecmp'] });
    await client.invalidateQueries({ queryKey: ['list', 'orgs.sitetpl'] });
  }, [client]);
}

export function AdminSitesTab() {
  const t = useT();
  const [part, setPart] = useState<Part>('sites');
  // Строка колокольчика «Жалоба на сайт» (прототип `open: {k: 'site_adm', id: 'cmp'}`): часть «Жалобы» и адрес
  // без `?part=`.
  const partParam = useSearchParams().get('part');
  const [seenPart, setSeenPart] = useState<string | null>(null);
  if (partParam !== seenPart) {
    setSeenPart(partParam);
    if (partParam === 'cmp' || partParam === 'tpl' || partParam === 'sites') setPart(partParam);
  }
  useEffect(() => {
    if (partParam) dropAddressParam('part');
  }, [partParam]);
  const data = useQuery(adminSitesQuery);
  const fresh = data.data?.complaints.filter((c) => c.status === 'new').length ?? 0;
  return (
    <div className="flex flex-col gap-3" data-admin-sites="">
      <div className="flex flex-wrap items-center gap-2.5">
        <Segments<Part>
          label={t('site.sa.part')}
          options={[
            { value: 'sites', label: t('site.sa.p.sites') },
            {
              value: 'cmp',
              label: fresh ? `${t('site.sa.p.cmp')} · ${fresh}` : t('site.sa.p.cmp'),
            },
            { value: 'tpl', label: t('site.sa.p.tpl') },
          ]}
          value={part}
          onChange={setPart}
        />
        <span className="text-[12.5px] text-muted">{t(`site.sa.h.${part}`)}</span>
      </div>
      {part === 'sites' ? <SitesPart /> : part === 'cmp' ? <ComplaintsPart /> : <TemplatesPart />}
    </div>
  );
}

/* ═════════════ Сайты ═════════════ */

function siteColumns(t: Translate, today: string): GridColumn<AdminSiteItem>[] {
  return [
    {
      key: 'name',
      label: t('site.sa.c.org'),
      type: 'text',
      width: 240,
      text: (x) => x.name,
      cell: (x) => <span className="font-semibold">{x.name}</span>,
    },
    {
      key: 'slug',
      label: t('site.sa.c.slug'),
      type: 'text',
      width: 200,
      text: (x) => siteAddress(x.slug),
      cell: (x) => <span className="font-mono">{siteAddress(x.slug)}</span>,
    },
    {
      key: 'pub',
      label: t('site.sa.c.pub'),
      type: 'datetime',
      width: 150,
      text: (x) => momentText(x.publishedAt),
      cell: (x) =>
        x.publishedAt ? (
          <span className="tabular-nums">{momentText(x.publishedAt)}</span>
        ) : (
          <span className="text-faint">—</span>
        ),
    },
    {
      key: 'views',
      label: t('site.sa.c.views'),
      type: 'int',
      width: 120,
      numeric: true,
      text: (x) => String(x.views30),
    },
    {
      key: 'cmp',
      label: t('site.sa.c.cmp'),
      type: 'int',
      width: 90,
      numeric: true,
      text: (x) => String(x.complaints),
      cell: (x) =>
        x.complaints ? (
          <Pill tone="bad" size="sm">
            {x.complaints}
          </Pill>
        ) : (
          '0'
        ),
    },
    {
      key: 'ap',
      label: t('site.sa.c.ap'),
      type: 'int',
      width: 120,
      numeric: true,
      text: (x) => String(x.appeals30),
    },
    {
      key: 'state',
      label: t('site.sa.c.state'),
      type: 'enum',
      width: 210,
      text: (x) => t(`site.sa.st.${adminSiteState(x, today)}`),
      cell: (x) => {
        const st = adminSiteState(x, today);
        return (
          <span className="flex flex-col items-start gap-0.5">
            <Pill tone={adminSiteTone(st)} size="sm">
              {t(`site.sa.st.${st}`)}
            </Pill>
            {x.writesOff ? (
              <span className="text-[11.5px] text-muted">{t('site.sa.wroff')}</span>
            ) : null}
          </span>
        );
      },
    },
  ];
}

const SITE_SORT: Record<string, (x: AdminSiteItem) => number> = {
  pub: (x) => momentSort(x.publishedAt),
  views: (x) => x.views30,
  cmp: (x) => x.complaints,
  ap: (x) => x.appeals30,
};
const sitesOf = (d: AdminSites) => d.sites;

function SitesPart() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useAdminSitesRefresh();
  const today = bishkekDate(new Date());
  const columns = useMemo(() => siteColumns(t, today), [t, today]);
  const labels = useGridLabels('site.sa.count');
  const sort: ListSort = { key: 'pub', dir: 'desc' };
  const { view, list, search, clearSearch } = useLocalList(
    'orgs.sites',
    columns,
    sitesOf,
    SITE_SORT,
    sort,
  );
  const [off, setOff] = useState<DialogSlot<AdminSiteItem> | null>(null);
  const [slug, setSlug] = useState<DialogSlot<AdminSiteItem> | null>(null);

  const writes = async (x: AdminSiteItem) => {
    const res = await callApi(() =>
      api.api.admin.sites[':orgId'].writes.$post({
        param: { orgId: x.orgId },
        json: { off: !x.writesOff },
      }),
    );
    await refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    toast(t(x.writesOff ? 'site.sa.wr_on.done' : 'site.sa.wr_off.done'), { icon: 'check' });
  };

  const allow = async (x: AdminSiteItem) => {
    const res = await callApi(() =>
      api.api.admin.sites[':orgId'].off.$post({
        param: { orgId: x.orgId },
        json: { reason: null },
      }),
    );
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    await refresh();
    toast(t('site.sa.allow.done'), { icon: 'check' });
  };

  const actions = (x: AdminSiteItem): ActionEntry[] => {
    const st = adminSiteState(x, today);
    return [
      ...(st === 'pub'
        ? [
            {
              id: 'open',
              label: t('site.sa.a.open'),
              icon: 'eye' as const,
              run: () => window.open(`/${x.slug}`, '_blank', 'noopener'),
            },
          ]
        : []),
      {
        id: 'slug',
        label: t('site.sa.a.slug'),
        icon: 'edit',
        run: () => setSlug(openSlot(x)),
      },
      x.offReason
        ? { id: 'allow', label: t('site.sa.a.allow'), icon: 'check', run: () => void allow(x) }
        : {
            id: 'off',
            label: t('site.sa.a.off'),
            icon: 'ban',
            danger: true,
            disabled: !x.publishedAt,
            run: () => setOff(openSlot(x)),
          },
      {
        id: 'writes',
        label: t(x.writesOff ? 'site.sa.a.wr_on' : 'site.sa.a.wr_off'),
        icon: x.writesOff ? 'send' : 'ban',
        run: () => void writes(x),
      },
    ];
  };

  return (
    <>
      <DataGrid
        columns={columns}
        defaultVisible={columns.map((c) => c.key)}
        defaultSort={sort}
        settings={view.settings}
        onSettingsChange={view.save}
        onResetView={() => void view.reset()}
        data={view.ready ? list.data : undefined}
        onPageChange={list.setPage}
        error={list.error}
        errorText={list.errorText}
        errorTextOf={list.errorTextOf}
        onRetry={list.retry}
        search={search}
        onClearSearch={clearSearch}
        empty={<EmptyState icon="globe" title={t('grid.empty')} />}
        rowKey={(x) => x.orgId}
        titleKey="name"
        label={t('site.sa.p.sites')}
        labels={labels}
        actions={actions}
      />
      {off ? (
        <OffDialog
          key={`site-off-${off.n}`}
          site={off.data}
          open={off.open}
          onClose={() => setOff(closeSlot)}
        />
      ) : null}
      {slug ? (
        <SlugDialog
          key={`site-slug-${slug.n}`}
          site={slug.data}
          open={slug.open}
          onClose={() => setSlug(closeSlot)}
        />
      ) : null}
    </>
  );
}

/** «Сменить адрес организации» (`sadmSlugDlg`): та же проверка адреса, что в «Основном». */
function SlugDialog({
  site,
  open,
  onClose,
}: {
  site: AdminSiteItem;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useAdminSitesRefresh();
  const [value, setValue] = useState(site.slug);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const next = value.trim().toLowerCase();
    if (next === site.slug) return onClose();
    setBusy(true);
    try {
      const res = await callApi(() =>
        api.api.admin.sites[':orgId'].slug.$put({
          param: { orgId: site.orgId },
          json: { slug: next },
        }),
      );
      if (!res.ok) {
        if (res.status === 400) setErr(errorText(res.error));
        else toast(errorText(res.error), { bad: true, icon: 'alert' });
        return;
      }
      await refresh();
      onClose();
      toast(t('site.sa.slug.done'), { icon: 'check' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      noMax
      title={t('site.sa.slug.title')}
      sub={site.name}
      dirty={value !== site.slug}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('danger')}
            disabled={busy}
            onClick={() => void save()}
            data-site-slug-ok=""
          >
            {t('site.sa.a.slug')}
          </button>
        </>
      }
    >
      <Field
        id="site-slug"
        label={t('site.sa.slug.f')}
        hint={t('site.sa.slug.hint')}
        error={err || undefined}
        required
        full
      >
        {(control) => (
          <input
            {...control}
            className={`${inputClass({ full: true })} font-mono`}
            maxLength={30}
            autoCapitalize="off"
            spellCheck={false}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setErr('');
            }}
          />
        )}
      </Field>
    </Modal>
  );
}

/** «Снять сайт с публикации?» с причиной (`sadmOffDlg`): причину увидят владельцы организации. */
function OffDialog({
  site,
  open,
  onClose,
  onDone,
}: {
  site: Pick<AdminSiteItem, 'orgId' | 'name' | 'slug'>;
  open: boolean;
  onClose: () => void;
  onDone?: () => Promise<void> | void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useAdminSitesRefresh();
  const [why, setWhy] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const reason = why.trim();
    if (!reason) {
      setErr(t('site.sa.off.need'));
      return;
    }
    setBusy(true);
    try {
      const res = await callApi(() =>
        api.api.admin.sites[':orgId'].off.$post({ param: { orgId: site.orgId }, json: { reason } }),
      );
      if (!res.ok) {
        toast(errorText(res.error), { bad: true, icon: 'alert' });
        return;
      }
      await onDone?.();
      await refresh();
      onClose();
      toast(t('site.sa.off.done'), { icon: 'ban' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      noMax
      title={t('site.sa.off.title')}
      sub={`${site.name} · ${siteAddress(site.slug)}`}
      dirty={!!why.trim()}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('danger')}
            disabled={busy}
            onClick={() => void save()}
            data-site-off-ok=""
          >
            {t('site.sa.a.off')}
          </button>
        </>
      }
    >
      <Field id="site-off-why" label={t('site.sa.off.why')} error={err} full>
        {(control) => (
          <textarea
            {...control}
            className={inputClass({ multiline: true, full: true })}
            rows={3}
            maxLength={SITE_OFF_REASON_MAX}
            placeholder={t('site.sa.off.ph')}
            value={why}
            onChange={(e) => {
              setWhy(e.target.value);
              setErr('');
            }}
          />
        )}
      </Field>
    </Modal>
  );
}

/* ═════════════ Жалобы ═════════════ */

function complaintColumns(t: Translate): GridColumn<AdminSiteComplaint>[] {
  const stText = (x: AdminSiteComplaint) =>
    t(x.status === 'new' ? 'site.sa.cmp.new' : 'site.sa.cmp.done');
  return [
    {
      key: 'at',
      label: t('site.sa.c.at'),
      type: 'datetime',
      width: 140,
      text: (x) => momentText(x.createdAt),
      cell: (x) => <span className="tabular-nums">{momentText(x.createdAt)}</span>,
    },
    { key: 'org', label: t('site.sa.c.org'), type: 'text', width: 220, text: (x) => x.orgName },
    {
      key: 'slug',
      label: t('site.sa.c.slug'),
      type: 'text',
      width: 180,
      text: (x) => siteAddress(x.slug),
      cell: (x) => <span className="font-mono">{siteAddress(x.slug)}</span>,
    },
    {
      key: 'why',
      label: t('site.sa.c.why'),
      type: 'enum',
      width: 220,
      text: (x) => complaintReasonText(t, x.reason),
    },
    { key: 'text', label: t('site.sa.c.text'), type: 'text', width: 280, text: (x) => x.body },
    {
      key: 'st',
      label: t('site.sa.c.st'),
      type: 'enum',
      width: 140,
      text: stText,
      cell: (x) => (
        <span className="flex flex-col items-start gap-0.5">
          <Pill tone={x.status === 'new' ? 'info' : 'plain'} size="sm">
            {stText(x)}
          </Pill>
          {x.resolution ? <span className="text-[11.5px] text-muted">{x.resolution}</span> : null}
        </span>
      ),
    },
  ];
}

const CMP_SORT: Record<string, (x: AdminSiteComplaint) => number> = {
  at: (x) => momentSort(x.createdAt),
};
const complaintsOf = (d: AdminSites) => d.complaints;

function ComplaintsPart() {
  const t = useT();
  const columns = useMemo(() => complaintColumns(t), [t]);
  const labels = useGridLabels('site.sa.cmp_count');
  const sort: ListSort = { key: 'at', dir: 'desc' };
  const { view, list, search, clearSearch } = useLocalList(
    'orgs.sitecmp',
    columns,
    complaintsOf,
    CMP_SORT,
    sort,
  );
  const [card, setCard] = useState<DialogSlot<AdminSiteComplaint> | null>(null);
  return (
    <>
      <DataGrid
        columns={columns}
        defaultVisible={columns.map((c) => c.key)}
        defaultSort={sort}
        settings={view.settings}
        onSettingsChange={view.save}
        onResetView={() => void view.reset()}
        data={view.ready ? list.data : undefined}
        onPageChange={list.setPage}
        error={list.error}
        errorText={list.errorText}
        errorTextOf={list.errorTextOf}
        onRetry={list.retry}
        search={search}
        onClearSearch={clearSearch}
        empty={<EmptyState icon="chat" title={t('grid.empty')} />}
        rowKey={(x) => x.id}
        titleKey="why"
        rowTone={(x) => (x.status === 'new' ? undefined : 'muted')}
        label={t('site.sa.p.cmp')}
        labels={labels}
        actions={(x) => [
          { id: 'view', label: t('site.sa.a.view'), icon: 'eye', run: () => setCard(openSlot(x)) },
        ]}
        onOpen={(x) => setCard(openSlot(x))}
      />
      {card ? (
        <ComplaintDialog
          key={`site-cmp-${card.n}`}
          c={card.data}
          open={card.open}
          onClose={() => setCard(closeSlot)}
        />
      ) : null}
    </>
  );
}

/** Жалоба (`sadmCmpOpen`): текст, «Открыть сайт», «Снять с публикации» или «Нарушения нет». */
function ComplaintDialog({
  c,
  open,
  onClose,
}: {
  c: AdminSiteComplaint;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useAdminSitesRefresh();
  const data = useQuery(adminSitesQuery);
  const site = data.data?.sites.find((s) => s.orgId === c.orgId);
  const [off, setOff] = useState<DialogSlot<null> | null>(null);
  const [busy, setBusy] = useState(false);
  const fresh = c.status === 'new';

  const done = async (resolution: string, quiet = false) => {
    setBusy(true);
    try {
      const res = await callApi(() =>
        api.api.admin['site-complaints'][':id'].done.$post({
          param: { id: c.id },
          json: { resolution },
        }),
      );
      if (!res.ok) {
        toast(errorText(res.error), { bad: true, icon: 'alert' });
        return;
      }
      await refresh();
      onClose();
      if (!quiet) toast(t('site.sa.cmp.done_toast'), { icon: 'check' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="mid"
        title={complaintReasonText(t, c.reason)}
        sub={`${c.orgName} · ${siteAddress(c.slug)} · ${momentText(c.createdAt)}`}
        footer={
          <>
            <a
              className={buttonClass('default')}
              href={`/${c.slug}`}
              target="_blank"
              rel="noopener"
            >
              <Icon name="eye" size="sm" />
              {t('site.sa.a.open')}
            </a>
            <div className="flex-1" />
            {fresh && site && !site.offReason && site.publishedAt ? (
              <button
                type="button"
                className={buttonClass('danger')}
                disabled={busy}
                onClick={() => setOff(openSlot(null))}
              >
                <Icon name="ban" size="sm" />
                {t('site.sa.a.off')}
              </button>
            ) : null}
            {fresh ? (
              <button
                type="button"
                className={buttonClass('cta')}
                disabled={busy}
                onClick={() => void done(t('site.sa.cmp.res_ok'))}
                data-site-cmp-ok=""
              >
                <Icon name="check" size="sm" />
                {t('site.sa.cmp.ok')}
              </button>
            ) : null}
          </>
        }
      >
        <p className="m-0 whitespace-pre-wrap">{c.body || t('site.sa.cmp.none')}</p>
        {c.resolution ? (
          <p className="m-0 text-[12.5px] text-muted">
            {t('site.sa.cmp.res', { res: c.resolution })}
          </p>
        ) : null}
      </Modal>
      {off && site ? (
        <OffDialog
          key={`cmp-off-${off.n}`}
          site={site}
          open={off.open}
          onClose={() => setOff(closeSlot)}
          onDone={() => done(t('site.sa.cmp.res_off'), true)}
        />
      ) : null}
    </>
  );
}

/* ═════════════ Шаблоны ═════════════ */

function templateColumns(t: Translate): GridColumn<Template>[] {
  const blocksText = (x: Template) =>
    x.blocks
      .map((b) => {
        const k = templateKind(b);
        if (!k) return '';
        const w = templateWidth(b);
        const name = blockName(t, k);
        return w < 12
          ? `${name} (${[9, 8, 6, 4, 3].includes(w) ? t(`site.w.${w}` as UiTextKey) : t('site.w.n', { n: w })})`
          : name;
      })
      .filter(Boolean)
      .join(', ');
  const accent = (x: Template) => (typeof x.theme.accent === 'string' ? x.theme.accent : '');
  return [
    {
      key: 'name',
      label: t('site.sa.c.tpl'),
      type: 'text',
      width: 180,
      text: (x) => x.name,
      cell: (x) => <span className="font-semibold">{x.name}</span>,
    },
    {
      key: 'desc',
      label: t('site.sa.c.desc'),
      type: 'text',
      width: 260,
      text: (x) => x.description,
    },
    { key: 'blocks', label: t('site.sa.c.blocks'), type: 'text', width: 340, text: blocksText },
    {
      key: 'acc',
      label: t('site.sa.c.acc'),
      type: 'text',
      width: 90,
      text: accent,
      cell: (x) => (
        <span className="se-swc sm" style={{ background: accent(x) }} aria-label={accent(x)} />
      ),
    },
    {
      key: 'act',
      label: t('site.sa.c.state'),
      type: 'enum',
      width: 120,
      text: (x) => t(x.active ? 'site.sa.tpl.on' : 'site.sa.tpl.off'),
    },
  ];
}

const TPL_SORT: Record<string, (x: Template) => number> = {};
const templatesOf = (d: AdminSites) => [...d.templates].sort((a, b) => a.sort - b.sort);

function TemplatesPart() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useAdminSitesRefresh();
  const data = useQuery(adminSitesQuery);
  const all = data.data?.templates ?? [];
  const columns = useMemo(() => templateColumns(t), [t]);
  const labels = useGridLabels('site.sa.tpl_count');
  const sort: ListSort = { key: 'name', dir: 'asc' };
  const { view, list, search, clearSearch } = useLocalList(
    'orgs.sitetpl',
    columns,
    templatesOf,
    TPL_SORT,
    sort,
  );
  const [edit, setEdit] = useState<DialogSlot<Template | null> | null>(null);

  const toggle = async (x: Template) => {
    const res = await callApi(() =>
      api.api.admin['site-templates'].$put({ json: templateBody(x, { active: !x.active }) }),
    );
    if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
    await refresh();
    toast(t('site.sa.tpl.saved'), { icon: 'check' });
  };

  return (
    <div className="flex flex-col gap-2.5">
      <DataGrid
        columns={columns}
        defaultVisible={columns.map((c) => c.key)}
        defaultSort={sort}
        settings={view.settings}
        onSettingsChange={view.save}
        onResetView={() => void view.reset()}
        data={view.ready ? list.data : undefined}
        onPageChange={list.setPage}
        error={list.error}
        errorText={list.errorText}
        errorTextOf={list.errorTextOf}
        onRetry={list.retry}
        search={search}
        onClearSearch={clearSearch}
        empty={<EmptyState icon="layers" title={t('grid.empty')} />}
        rowKey={(x) => x.code}
        titleKey="name"
        rowTone={(x) => (x.active ? undefined : 'muted')}
        label={t('site.sa.p.tpl')}
        labels={labels}
        actions={(x) => [
          {
            id: 'edit',
            label: t('site.sa.a.edit'),
            icon: 'edit',
            run: () => setEdit(openSlot<Template | null>(x)),
          },
          ...(x.code === 'std'
            ? []
            : [
                {
                  id: 'toggle',
                  label: t(x.active ? 'site.sa.a.disable' : 'site.sa.a.enable'),
                  icon: x.active ? ('ban' as const) : ('check' as const),
                  run: () => void toggle(x),
                },
              ]),
        ]}
        onOpen={(x) => setEdit(openSlot<Template | null>(x))}
      />
      <div>
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={() => setEdit(openSlot<Template | null>(null))}
          data-site-tpl-add=""
        >
          <Icon name="plus" size="sm" />
          {t('site.sa.tpl.add')}
        </button>
      </div>
      {edit ? (
        <TemplateDialog
          key={`site-tpl-${edit.n}`}
          tpl={edit.data}
          all={all}
          open={edit.open}
          onClose={() => setEdit(closeSlot)}
        />
      ) : null}
    </div>
  );
}

const DEFAULT_THEME: SiteTheme = {
  accent: '#2563eb',
  mode: 'white',
  font: 'inter',
  radius: 'm',
  anim: 'up',
};
const NEW_BLOCKS: SiteBlockKind[] = ['hero', 'about', 'services', 'contacts'];

const themeOf = (x: Template | null): SiteTheme => {
  const parsed = SiteTheme.safeParse(x?.theme);
  return parsed.success ? parsed.data : DEFAULT_THEME;
};

/** Тело записи шаблона: поля как есть, правка по версии. */
function templateBody(x: Template, patch: Partial<{ active: boolean }> = {}) {
  const theme = themeOf(x);
  const style = (SITE_STYLES as readonly string[]).includes(x.style)
    ? (x.style as (typeof SITE_STYLES)[number])
    : 'std';
  return {
    code: x.code,
    name: x.name,
    description: x.description,
    style,
    theme: {
      accent: theme.accent,
      mode: theme.mode,
      font: theme.font,
      radius: theme.radius,
      anim: theme.anim,
    },
    blocks: templateBlocks(
      x.blocks,
      x.blocks.map(templateKind).filter((k): k is SiteBlockKind => !!k),
    ),
    active: patch.active ?? x.active,
    sort: x.sort,
    version: x.version,
  };
}

/** Шаблон (`sadmTplDlg`): название, описание, блоки по порядку, цвет, тема, анимация, шрифт, скругление, стиль. */
function TemplateDialog({
  tpl,
  all,
  open,
  onClose,
}: {
  tpl: Template | null;
  all: readonly Template[];
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useAdminSitesRefresh();
  const start = themeOf(tpl);
  const [name, setName] = useState(tpl?.name ?? '');
  const [desc, setDesc] = useState(tpl?.description ?? '');
  const [picked, setPicked] = useState<SiteBlockKind[]>(() =>
    tpl ? tpl.blocks.map(templateKind).filter((k): k is SiteBlockKind => !!k) : NEW_BLOCKS,
  );
  const [accent, setAccent] = useState(start.accent);
  const [mode, setMode] = useState(siteModeOf(start));
  const [anim, setAnim] = useState(siteAnimationOf(start));
  const [font, setFont] = useState(start.font);
  const [radius, setRadius] = useState(start.radius);
  const [style, setStyle] = useState<(typeof SITE_STYLES)[number]>(
    (SITE_STYLES as readonly string[]).includes(tpl?.style ?? '')
      ? (tpl!.style as (typeof SITE_STYLES)[number])
      : 'std',
  );
  const [errs, setErrs] = useState<{ name?: string; blocks?: string }>({});
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const n = name.trim();
    const kinds = TEMPLATE_KINDS.filter((k) => picked.includes(k));
    const dup = all.some((y) => y.code !== tpl?.code && y.name.toLowerCase() === n.toLowerCase());
    const next = {
      name: !n ? t('site.sa.tpl.name_need') : dup ? t('site.sa.tpl.name_dup') : undefined,
      blocks: kinds.length ? undefined : t('site.sa.tpl.blocks_need'),
    };
    setErrs(next);
    if (next.name || next.blocks) return;
    setBusy(true);
    try {
      const res = await callApi(() =>
        api.api.admin['site-templates'].$put({
          json: {
            code: tpl?.code ?? newTemplateCode(Date.now()),
            name: n,
            description: desc.trim(),
            style,
            theme: { accent, mode, font, radius, anim },
            blocks: templateBlocks(tpl?.blocks ?? [], kinds),
            active: tpl?.active ?? true,
            sort: tpl?.sort ?? Math.min(1000, Math.max(0, ...all.map((y) => y.sort)) + 10),
            version: tpl?.version ?? null,
          },
        }),
      );
      if (!res.ok) {
        toast(errorText(res.error), { bad: true, icon: 'alert' });
        return;
      }
      await refresh();
      onClose();
      toast(t('site.sa.tpl.saved'), { icon: 'check' });
    } finally {
      setBusy(false);
    }
  };

  const select = <V extends string>(
    id: string,
    label: string,
    value: V,
    options: readonly V[],
    labelOf: (v: V) => string,
    set: (v: V) => void,
  ) => (
    <Field id={id} label={label}>
      {(control) => (
        <select
          {...control}
          className={inputClass()}
          value={value}
          onChange={(e) => set(e.target.value as V)}
        >
          {options.map((v) => (
            <option key={v} value={v}>
              {labelOf(v)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={tpl ? t('site.sa.tpl.title', { name: tpl.name }) : t('site.sa.tpl.new')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void save()}
            data-site-tpl-ok=""
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="site-tpl-name" label={t('site.sa.tpl.name')} error={errs.name} full>
          {(control) => (
            <input
              {...control}
              className={inputClass({ full: true })}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field id="site-tpl-desc" label={t('site.sa.tpl.desc')} full>
          {(control) => (
            <input
              {...control}
              className={inputClass({ full: true })}
              maxLength={200}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          )}
        </Field>
        <Field
          id="site-tpl-blocks"
          label={t('site.sa.tpl.blocks')}
          hint={t('site.sa.tpl.blocks_hint')}
          error={errs.blocks}
          full
        >
          <div className="se-tblk">
            {TEMPLATE_KINDS.map((k) => (
              <CheckRow
                key={k}
                kind="check"
                compact
                checked={picked.includes(k)}
                onChange={(on) => setPicked((p) => (on ? [...p, k] : p.filter((x) => x !== k)))}
                label={blockName(t, k)}
                data-tb={k}
              />
            ))}
          </div>
        </Field>
        <Field id="site-tpl-accent" label={t('site.sa.tpl.accent')}>
          {(control) => (
            <input
              {...control}
              type="color"
              value={accent}
              onChange={(e) => setAccent(e.target.value)}
            />
          )}
        </Field>
        {select(
          'site-tpl-mode',
          t('site.sa.tpl.mode'),
          mode,
          SITE_MODES,
          (v) => t(`site.mode.${v}`),
          setMode,
        )}
        {select(
          'site-tpl-anim',
          t('site.sa.tpl.anim'),
          anim,
          SITE_ANIMATIONS,
          (v) => t(`site.anim.${v}`),
          setAnim,
        )}
        {select(
          'site-tpl-font',
          t('site.sa.tpl.font'),
          font,
          SITE_FONTS,
          (v) => t(`site.font.${v}`),
          setFont,
        )}
        {select(
          'site-tpl-radius',
          t('site.sa.tpl.radius'),
          radius,
          SITE_RADII,
          (v) => t(`site.rad.${v}`),
          setRadius,
        )}
        {select(
          'site-tpl-style',
          t('site.sa.tpl.style'),
          style,
          SITE_STYLES,
          (v) => t(`site.style.${v}` as UiTextKey),
          setStyle,
        )}
      </div>
      {tpl && !tpl.active ? <Note tone="warn">{t('site.sa.tpl.off')}</Note> : null}
    </Modal>
  );
}
