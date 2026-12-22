'use client';

import {
  formatMomentRu,
  SITE_ACCENTS,
  SITE_ANIMATIONS,
  SITE_FONTS,
  SITE_ICONS,
  SITE_LIMITS,
  SITE_MODES,
  SITE_RADII,
  SITE_STYLES,
  siteAnimationOf,
  siteModeOf,
  sitePointOf,
  siteProblems,
  type SitePoint,
  type SiteSnapLike,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  SiteHistory,
  type SiteHistoryEvent,
  type SiteSnapshot,
  type SiteTemplate,
  type SiteTheme,
} from '@buhuchet/shared';
import {
  Hint,
  buttonClass,
  CHECKBOX_CLASS,
  CheckRow,
  Field,
  Icon,
  inputClass,
  linkButtonClass,
  Modal,
  Note,
  Pill,
  Segments,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { api, callApi } from '../../api-client';
import { useErrorText } from '../../l10n/provider';
import { tabHref } from '../../shell/modules';
import { useShell } from '../../shell/context';
import { complaintReasonText, siteSlugText } from '../admin/admin-model';
import { SiteIcon, SiteView } from '../render';
import { SiteMap } from '../site-map';
import { useEditor } from './editor-context';
import { applyTemplate, buttonCaption, problemText } from './model';

/*
 * Окна конструктора (доработки 20.12.2026, сайт П3–П6; прототип v212–v214 site-editor.js: `siteTplDlg`,
 * `siteThemeDlg`, `siteSetDlg`, `siteHistDlg`, `sitePubDlg`, `siteReadyDlg`, `siteIconDlg`, `seTeamEmpDlg`,
 * `siteMapDlg`).
 */

/** Адрес сайта: тот же, что в ссылках на страницы контрагентов. */
export function siteLink(slug: string): { shown: string; href: string } {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return { shown: `${origin.replace(/^https?:\/\//, '')}/${slug}`, href: `${origin}/${slug}` };
}

/** «Выберите шаблон» (первый вход) или «Шаблон сайта»: карточки с видом, просмотр, «Применить». */
export function TemplateDialog({ first, onClose }: { first: boolean; onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const cur = ed.snap.tpl;
  const tpls = ed.state.templates;
  const [pick, setPick] = useState(cur);
  const orgSeed = { name: ed.org.name, head: ed.org.head };
  const previews = useMemo(
    () => new Map(tpls.map((x) => [x.code, applyTemplate(ed.snap, x, orgSeed)] as const)),
    // Просмотры строятся по черновику на момент открытия окна.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tpls],
  );
  const chosen = tpls.find((x) => x.code === pick) ?? tpls[0];
  const view = (snap: SiteSnapshot, mobile = false) => (
    <SiteView
      snap={snap}
      org={ed.org}
      t={t}
      mode="prev"
      mobile={mobile}
      photo={ed.photo}
      memberPhoto={() => null}
      cover={() => null}
    />
  );
  const apply = () => {
    onClose();
    if (!chosen || (chosen.code === cur && !first)) return;
    ed.change((d) => applyTemplate(d, chosen, orgSeed), 'tpl');
    ed.toast(t('site.ed.tpl.applied', { name: chosen.name }));
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="wide"
      title={first ? t('site.ed.tpl.first') : t('site.ed.tpl.title')}
      sub={first ? t('site.ed.tpl.first_sub') : t('site.ed.tpl.sub')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {first ? t('site.ed.tpl.keep') : t('btn.cancel')}
          </button>
          <button type="button" className={buttonClass('cta')} data-se-tpl-ok="" onClick={apply}>
            {t('site.ed.tpl.apply')}
          </button>
        </>
      }
    >
      <div className="se-tpls">
        {tpls.map((x) => (
          // Карточка — не <button>: внутри просмотр сайта со своими кнопками (кнопка в кнопке — неверный HTML).
          <div
            key={x.code}
            role="button"
            tabIndex={0}
            className={`se-tc${pick === x.code ? ' on' : ''}`}
            aria-pressed={pick === x.code}
            data-tp={x.code}
            onClick={() => setPick(x.code)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              setPick(x.code);
            }}
          >
            <div className="se-tmini" aria-hidden="true" inert>
              {view(previews.get(x.code)!)}
            </div>
            <b>{x.name}</b>
            <span className="text-[12px] text-muted">{x.description}</span>
            {cur === x.code ? (
              <Pill size="sm" tone="info">
                {t('site.ed.tpl.now')}
              </Pill>
            ) : null}
          </div>
        ))}
      </div>
      {chosen ? (
        <>
          <h4 className="mt-4 mb-2">{t('site.ed.tpl.prev', { name: chosen.name })}</h4>
          <div className="se-tbig" inert>
            {view(previews.get(chosen.code)!, ed.mobile)}
          </div>
        </>
      ) : null}
    </Modal>
  );
}

/** «Оформление»: шаблон, цвет, тема, стиль, анимация, шрифт, скругление (`siteThemeDlg`). */
export function ThemeDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const th = ed.snap.theme;
  const tpl = ed.state.templates.find((x) => x.code === ed.snap.tpl);
  const set = (fn: (x: SiteTheme) => void, key: string) =>
    ed.change((d) => {
      fn(d.theme);
    }, key);
  const mode = siteModeOf(th as SiteSnapLike['theme']);
  const anim = siteAnimationOf(th as SiteSnapLike['theme']);
  return (
    <Modal
      open
      onClose={onClose}
      size="mid"
      title={t('site.ed.theme')}
      sub={t('site.ed.th.sub')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('site.ed.th.done')}
          </button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field id="th-tpl" label={t('site.ed.th.tpl')} hint={t('site.ed.th.tpl_hint')} full>
          <div className="se-thtpl flex">
            <span className="grow">«{tpl?.name ?? ed.snap.tpl}»</span>
            <button
              type="button"
              className={buttonClass('default', 'sm')}
              onClick={() => {
                onClose();
                ed.open({ k: 'tpl', first: false });
              }}
            >
              <Icon name="layers" size="sm" />
              {t('site.ed.th.tpl_change')}
            </button>
          </div>
        </Field>
        <Field id="th-acc" label={t('site.ed.th.accent')} full>
          <div className="se-sw">
            {SITE_ACCENTS.map((c) => (
              <button
                key={c}
                type="button"
                className={`se-swc${th.accent === c ? ' on' : ''}`}
                style={{ background: c }}
                aria-label={t('site.ed.th.color', { c })}
                aria-pressed={th.accent === c}
                onClick={() => set((x) => void (x.accent = c), 'acc')}
              />
            ))}
            <label className="se-swc se-own relative" title={t('site.ed.th.own')}>
              <input
                type="color"
                value={th.accent}
                aria-label={t('site.ed.th.own')}
                onChange={(e) => set((x) => void (x.accent = e.target.value), 'acc')}
              />
              <Icon name="plus" size="sm" />
            </label>
          </div>
        </Field>
        <Field id="th-mode" label={t('site.ed.th.mode')} full>
          <div className="se-modes">
            {SITE_MODES.map((k) => (
              <button
                key={k}
                type="button"
                className={`se-mode st-m-${k}${mode === k ? ' on' : ''}`}
                aria-pressed={mode === k}
                onClick={() => set((x) => void (x.mode = k), 'mode')}
              >
                <span className="se-mdot" style={{ '--sa': th.accent } as React.CSSProperties}>
                  <i />
                  <i />
                  <i />
                </span>
                <b>{t(`site.mode.${k}`)}</b>
                <span>{t(`site.mode.d.${k}`)}</span>
              </button>
            ))}
          </div>
        </Field>
        <Field id="th-style" label={t('site.ed.th.style')} hint={t('site.ed.th.style_hint')} full>
          <select
            id="th-style"
            className={inputClass()}
            value={th.style ?? tpl?.style ?? 'std'}
            onChange={(e) =>
              set((x) => void (x.style = e.target.value as SiteTheme['style']), 'style')
            }
          >
            {SITE_STYLES.map((k) => (
              <option key={k} value={k}>
                {t(`site.style.${k}` as UiTextKey)}
              </option>
            ))}
          </select>
        </Field>
        <Field id="th-anim" label={t('site.ed.th.anim')} hint={t('site.ed.th.anim_hint')} full>
          <div className="se-anims">
            {SITE_ANIMATIONS.map((k) => (
              <button
                key={k}
                type="button"
                className={`se-an${anim === k ? ' on' : ''}`}
                aria-pressed={anim === k}
                onClick={() => set((x) => void (x.anim = k), 'anim')}
              >
                <span className={`se-anp st-anp-${k}`}>
                  <i />
                </span>
                {t(`site.anim.${k}`)}
              </button>
            ))}
          </div>
        </Field>
        <Field id="th-font" label={t('site.ed.th.font')} full>
          <div className="se-fonts">
            {SITE_FONTS.map((k) => (
              <button
                key={k}
                type="button"
                className={`se-font st-f-${k}${th.font === k ? ' on' : ''}`}
                aria-pressed={th.font === k}
                onClick={() => set((x) => void (x.font = k), 'font')}
              >
                <b>{t('site.ed.font_sample')}</b>
                <span>{t(`site.font.${k}`)}</span>
              </button>
            ))}
          </div>
        </Field>
        <Field id="th-rad" label={t('site.ed.th.radius')} full>
          <Segments
            label={t('site.ed.th.radius')}
            options={SITE_RADII.map((k) => ({ value: k, label: t(`site.rad.${k}`) }))}
            value={th.radius}
            onChange={(v) => set((x) => void (x.radius = v), 'rad')}
          />
        </Field>
      </div>
    </Modal>
  );
}

/** «Настройки сайта»: адрес, «Показывать в поиске», заголовок, описание и картинка для поиска (`siteSetDlg`). */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const errorText = useErrorText();
  const router = useRouter();
  const { access } = useShell();
  const s = ed.state;
  const [search, setSearch] = useState(s.searchOn);
  const [title, setTitle] = useState(ed.snap.seo.title);
  const [desc, setDesc] = useState(ed.snap.seo.desc);
  const [img, setImg] = useState<string | null>(ed.snap.seo.img);
  const [busy, setBusy] = useState(false);
  // «Кому приходят обращения» (П8): не выбрано никого особо — владельцы.
  const start = useMemo(
    () => s.recipients ?? s.people.filter((p) => p.owner).map((p) => p.id),
    [s.recipients, s.people],
  );
  const [rc, setRc] = useState<ReadonlySet<string>>(() => new Set(start));
  const [rcErr, setRcErr] = useState('');
  const link = siteLink(s.org.slug);
  const preview = ed.photo(img);

  const save = async () => {
    const chosen = s.people.filter((p) => rc.has(p.id)).map((p) => p.id);
    if (!chosen.length) return setRcErr(t('site.ed.set.rc_need'));
    const rcChanged = chosen.length !== start.length || chosen.some((id) => !start.includes(id));
    setBusy(true);
    try {
      if (search !== s.searchOn || rcChanged) {
        if (!(await ed.flush())) return;
        const res = await callApi(() =>
          api.api.org.site.settings.$put({
            json: { version: ed.version(), searchOn: search, recipients: chosen },
          }),
        );
        if (!res.ok) {
          ed.toast(errorText(res.error), true);
          return;
        }
        ed.saved((res.data as { version: number }).version, {
          searchOn: search,
          recipients: chosen,
        });
      }
      ed.change((d) => {
        d.seo = { title: title.trim(), desc: desc.trim(), img: img ?? null };
      }, 'seo');
      onClose();
      ed.toast(t('site.ed.set.saved'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      kind="form"
      title={t('site.ed.set.title')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {ed.ro ? t('btn.close') : t('btn.cancel')}
          </button>
          {ed.ro ? null : (
            <button
              type="button"
              className={buttonClass('cta')}
              disabled={busy}
              onClick={() => void save()}
            >
              {t('btn.save')}
            </button>
          )}
        </>
      }
    >
      <fieldset className="se-fs" disabled={ed.ro}>
        <div className="grid gap-3.5">
          <Field id="ss-url" label={t('site.ed.set.url')} hint={t('site.ed.set.url_hint')} full>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{link.shown}</span>
              {access.can('org') ? (
                <button
                  type="button"
                  className={linkButtonClass()}
                  onClick={() => {
                    onClose();
                    router.push(tabHref('org', 'main'));
                  }}
                >
                  {t('site.ed.set.slug')}
                </button>
              ) : null}
            </div>
          </Field>
          <CheckRow
            checked={search}
            onChange={setSearch}
            label={t('site.ed.set.search')}
            data-ss-search=""
          >
            <Hint>{t('site.ed.set.search_d')}</Hint>
          </CheckRow>
          <Field
            id="ss-t"
            label={t('site.ed.set.seo_t')}
            hint={t('site.ed.set.seo_t_hint', { name: s.org.name })}
            full
          >
            {(control) => (
              <input
                {...control}
                className={inputClass()}
                value={title}
                maxLength={SITE_LIMITS.seoTitle}
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </Field>
          <Field id="ss-d" label={t('site.ed.set.seo_d')} hint={t('site.ed.set.seo_d_hint')} full>
            {(control) => (
              <textarea
                {...control}
                className={inputClass({ multiline: true })}
                rows={2}
                value={desc}
                maxLength={SITE_LIMITS.seoText}
                onChange={(e) => setDesc(e.target.value)}
              />
            )}
          </Field>
          <Field id="ss-img" label={t('site.ed.set.seo_img')} full>
            <div className="se-phf">
              {preview ? (
                <div className={`st-img st-${preview.shape} se-phmini`}>
                  <img src={preview.url} alt="" />
                </div>
              ) : (
                <span className="text-[12.5px] text-muted">{t('site.ed.set.seo_img_none')}</span>
              )}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => ed.open({ k: 'shelf', pick: setImg })}
                >
                  <Icon name="image" size="sm" />
                  {t('site.ed.ph.shelf')}
                </button>
                {preview ? (
                  <button
                    type="button"
                    className={buttonClass('ghost', 'sm')}
                    onClick={() => setImg(null)}
                  >
                    <Icon name="x" size="sm" />
                    {t('site.ed.ph.x')}
                  </button>
                ) : null}
              </div>
            </div>
          </Field>
          <Field
            id="ss-rc"
            label={t('site.ed.set.rc')}
            hint={t('site.ed.set.rc_hint')}
            error={rcErr || undefined}
            full
          >
            <div className="flex flex-col gap-1.5" data-ss-rc="">
              {s.people.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-2 text-[13.5px]">
                  <input
                    type="checkbox"
                    className={CHECKBOX_CLASS}
                    checked={rc.has(p.id)}
                    onChange={(e) => {
                      const next = new Set(rc);
                      if (e.target.checked) next.add(p.id);
                      else next.delete(p.id);
                      setRc(next);
                      setRcErr('');
                    }}
                  />
                  <span>
                    {p.name}
                    {p.tg ? null : (
                      <span className="text-[12px] text-muted"> · {t('site.ed.set.rc_no_tg')}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </Field>
        </div>
      </fieldset>
    </Modal>
  );
}

/** «История сайта»: опубликованные версии («Вернуть в черновик») и события (`siteHistDlg`). */
export function HistoryDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const errorText = useErrorText();
  const s = ed.state;
  const events = useQuery({
    queryKey: ['org', 'site', 'history'],
    queryFn: async () => {
      const res = await callApi(() => api.api.org.site.history.$get());
      if (!res.ok) throw new Error(errorText(res.error));
      return SiteHistory.parse(res.data).events;
    },
    staleTime: 0,
  });
  const tplName = (code: string) => s.templates.find((x) => x.code === code)?.name ?? code;
  const back = async (id: string) => {
    const res = await callApi(() => api.api.org.site.versions[':id'].$get({ param: { id } }));
    if (!res.ok) {
      ed.toast(errorText(res.error), true);
      return;
    }
    const snap = (res.data as { snapshot: SiteSnapshot }).snapshot;
    onClose();
    ed.change(() => structuredClone(snap), 'ver');
    ed.toast(t('site.ed.hist.done'));
  };
  const evText = (e: SiteHistoryEvent) => {
    switch (e.action) {
      case 'site_publish':
        return e.first
          ? t('site.ed.hist.e.pub_first', { url: e.reason ?? '' })
          : t('site.ed.hist.e.pub');
      case 'site_off':
        return t('site.ed.hist.e.off', { why: e.reason ?? '' });
      case 'site_on':
        return t('site.ed.hist.e.on');
      case 'site_review':
        return t('site.ed.hist.e.review');
      case 'site_complaint':
        return t('site.ed.hist.e.cmp', { why: complaintReasonText(t, e.reason ?? '') });
      case 'site_writes_off':
        return t('site.ed.hist.e.wr_off');
      case 'site_writes_on':
        return t('site.ed.hist.e.wr_on');
      case 'site_slug':
        return siteSlugText(t, e.slug, e.reason);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t('site.ed.hist.title')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('default')} onClick={onClose}>
            {t('btn.close')}
          </button>
        </>
      }
    >
      <h4 className="mb-2">{t('site.ed.hist.vers')}</h4>
      {s.versions.length ? (
        <div className="se-vers">
          {s.versions.map((v, i) => (
            <div key={v.id} className="se-ver">
              <span className="grow">
                <b>{formatMomentRu(new Date(v.publishedAt))}</b>
                {v.by ? ` · ${v.by}` : ''}
                {i === 0 && s.publishedAt ? (
                  <>
                    {' '}
                    <Pill size="sm" tone="ok">
                      {t('site.ed.hist.live')}
                    </Pill>
                  </>
                ) : null}
                <br />
                <span className="text-[12px] text-muted">
                  {t('site.ed.hist.ver', { tpl: tplName(v.tpl), n: v.blocks })}
                </span>
              </span>
              {ed.ro ? null : (
                <button
                  type="button"
                  className={buttonClass('default', 'sm')}
                  onClick={() => void back(v.id)}
                >
                  <Icon name="refresh" size="sm" />
                  {t('site.ed.hist.back')}
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted">{t('site.ed.hist.none')}</p>
      )}
      <h4 className="mt-4 mb-2">{t('site.ed.hist.ev')}</h4>
      {events.data?.length ? (
        <div className="se-ev">
          {events.data.map((e, i) => (
            <div key={i}>
              <span className="text-muted tabular-nums">{formatMomentRu(new Date(e.at))}</span>{' '}
              {evText(e)}
              {/* Жалоба — без автора (посетитель сайта), как в прототипе. */}
              {e.action === 'site_complaint' ? null : (
                <span className="text-muted"> · {e.by ?? t('site.ed.hist.admin')}</span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted">
          {events.isLoading ? t('site.ed.loading') : t('site.ed.hist.ev_none')}
        </p>
      )}
    </Modal>
  );
}

/** «Опубликовать сайт?»: адрес, чего не хватает, «Правила размещения» перед первой публикацией (`sitePubDlg`). */
export function PublishDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const errorText = useErrorText();
  const router = useRouter();
  const { access } = useShell();
  const s = ed.state;
  const first = !s.publishedAt;
  const [rules, setRules] = useState(false);
  const [rulesErr, setRulesErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const link = siteLink(s.org.slug);
  const problems = siteProblems(
    ed.snap as unknown as SiteSnapLike,
    ed.org,
    new Set(s.photos.map((p) => p.id)),
    (b) => buttonCaption(b, t),
  );
  const publish = async () => {
    if (!s.rulesOk && !rules) {
      setRulesErr(true);
      return;
    }
    setBusy(true);
    try {
      if (!(await ed.flush())) return;
      const res = await callApi(() =>
        api.api.org.site.publish.$post({
          json: { version: ed.version(), ...(s.rulesOk ? {} : { rules: true }) },
        }),
      );
      if (!res.ok) {
        ed.toast(errorText(res.error), true);
        return;
      }
      await ed.reload({ keepDraft: true });
      onClose();
      ed.open({ k: 'ready', first });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      kind="form"
      title={first ? t('site.ed.pub.first') : t('site.ed.pub.title')}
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
            data-se-pub-ok=""
            onClick={() => void publish()}
          >
            <Icon name="globe" size="sm" />
            {first ? t('site.ed.publish') : t('site.ed.publish_ch')}
          </button>
        </>
      }
    >
      <div className="grid gap-3.5">
        <Field id="sp-url" label={t('site.ed.set.url')} full>
          <div className="flex flex-wrap items-center gap-2">
            <b className="font-mono">{link.shown}</b>
            {access.can('org') ? (
              <button
                type="button"
                className={linkButtonClass()}
                onClick={() => {
                  onClose();
                  router.push(tabHref('org', 'main'));
                }}
              >
                {t('site.ed.pub.slug')}
              </button>
            ) : null}
          </div>
        </Field>
        {problems.length ? (
          <Note tone="warn">
            <b>{t('site.ed.pub.probs')}</b>
            <ul className="se-probs">
              {problems.map((p, i) => (
                <li key={i}>{problemText(p, t, ed.org)}</li>
              ))}
            </ul>
            {t('site.ed.pub.anyway')}
          </Note>
        ) : (
          <Note tone="ok">{t('site.ed.pub.ok')}</Note>
        )}
        {s.rulesOk ? null : (
          <Field
            id="sp-rules"
            label=""
            error={rulesErr ? t('site.ed.pub.rules_need') : undefined}
            full
          >
            <label className="flex items-start gap-2.5">
              <input
                id="sp-rules"
                type="checkbox"
                className={`${CHECKBOX_CLASS} mt-0.5`}
                checked={rules}
                onChange={(e) => {
                  setRules(e.target.checked);
                  setRulesErr(false);
                }}
              />
              <span className="grow">
                <b>{t('site.ed.pub.rules')}</b>
                <span className="mt-0.5 block text-[12px] text-muted">
                  {t('site.ed.pub.rules_text')}
                </span>
              </span>
            </label>
          </Field>
        )}
      </div>
    </Modal>
  );
}

/** «Ссылка готова»: адрес, «Скопировать», «Открыть» (`siteReadyDlg`). */
export function ReadyDialog({ first, onClose }: { first: boolean; onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const link = siteLink(ed.state.org.slug);
  return (
    <Modal
      open
      onClose={onClose}
      noMax
      title={t('site.ed.ready')}
      sub={first ? t('site.ed.ready_first') : t('site.ed.ready_ch')}
      footer={
        <>
          <div className="flex-1" />
          <button
            type="button"
            className={buttonClass('default')}
            onClick={() => {
              void navigator.clipboard
                .writeText(link.href)
                .then(() => ed.toast(t('site.ed.ready_copied')))
                .catch(() => undefined);
            }}
          >
            <Icon name="copy" size="sm" />
            {t('site.ed.ready_copy')}
          </button>
          <a
            className={buttonClass('cta')}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
          >
            <Icon name="eye" size="sm" />
            {t('site.ed.ready_open')}
          </a>
        </>
      }
    >
      <div className="se-ready">
        <span className="font-mono">{link.shown}</span>
      </div>
    </Modal>
  );
}

/** «Значок»: векторные значки программы (`siteIconDlg`). */
export function IconDialog({
  cur,
  done,
  onClose,
}: {
  cur: string;
  done: (v: string) => void;
  onClose: () => void;
}) {
  const ed = useEditor();
  const t = ed.t;
  const pick = (v: string) => {
    onClose();
    done(v);
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="mid"
      title={t('site.ed.ico.title')}
      sub={t('site.ed.ico.sub')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={() => pick('')}>
            {t('site.ed.ico.none')}
          </button>
          <div className="flex-1" />
          <button type="button" className={buttonClass('default')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
        </>
      }
    >
      <div className="se-icons">
        {SITE_ICONS.map((k) => (
          <button
            key={k}
            type="button"
            className={`se-ico${cur === k ? ' on' : ''}`}
            aria-label={t('site.ed.ico.one', { name: k })}
            aria-pressed={cur === k}
            data-ico={k}
            onClick={() => pick(k)}
          >
            <SiteIcon name={k} />
          </button>
        ))}
      </div>
    </Modal>
  );
}

/** «Добавить из сотрудников» в «Команду»: имя и должность на момент добавления (`seTeamEmpDlg`). */
export function TeamDialog({ block, onClose }: { block: string; onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const b = ed.block(block);
  const items = b?.k === 'team' ? b.items : [];
  const have = new Set(items.map((x) => x.emp).filter(Boolean));
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const list = ed.state.team;
  const add = () => {
    const ids = [...sel];
    if (!ids.length) {
      ed.toast(t('site.ed.em.need'), true);
      return;
    }
    if (ids.length > SITE_LIMITS.items - items.length) {
      ed.toast(t('site.ed.em.max', { n: SITE_LIMITS.items }), true);
      return;
    }
    onClose();
    ed.change((d) => {
      const x = d.blocks.find((y) => y.id === block);
      if (x?.k !== 'team') return;
      for (const id of ids) {
        const e = list.find((m) => m.id === id);
        if (e) {
          x.items.push({
            name: e.name.slice(0, SITE_LIMITS.short),
            role: e.role.slice(0, SITE_LIMITS.short),
            photo: null,
            emp: e.id,
          });
        }
      }
    }, 'emp');
    ed.toast(t('site.ed.em.added', { n: ids.length }));
  };
  return (
    <Modal
      open
      onClose={onClose}
      kind="form"
      title={t('site.ed.em.title')}
      sub={t('site.ed.em.sub')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button type="button" className={buttonClass('cta')} onClick={add}>
            {t('site.ed.em.ok')}
          </button>
        </>
      }
    >
      {list.length ? (
        <>
          <div className="se-emps">
            {list.map((e) => {
              const already = have.has(e.id);
              return (
                <label
                  key={e.id}
                  className={`flex items-start gap-2.5 py-1.5${already ? ' dis' : ''}`}
                >
                  <input
                    type="checkbox"
                    className={`${CHECKBOX_CLASS} mt-0.5`}
                    disabled={already}
                    checked={already || sel.has(e.id)}
                    data-em={e.id}
                    onChange={(ev) =>
                      setSel((cur) => {
                        const next = new Set(cur);
                        if (ev.target.checked) next.add(e.id);
                        else next.delete(e.id);
                        return next;
                      })
                    }
                  />
                  <span className="grow">
                    <b>{e.name}</b>
                    <span className="block text-[12px] text-muted">
                      {e.role}
                      {already ? ` · ${t('site.ed.em.has')}` : ''}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="mt-2 text-[12px] text-muted">{t('site.ed.em.consent')}</p>
        </>
      ) : (
        <p className="text-muted">{t('site.ed.em.none')}</p>
      )}
    </Modal>
  );
}

/** «Указать на карте»: нажатие ставит метку, «Сохранить» (`siteMapDlg`). */
export function MapDialog({ block, onClose }: { block: string; onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const b = ed.block(block);
  const start =
    b && (b.k === 'map' || b.k === 'contacts')
      ? sitePointOf(ed.snap as unknown as SiteSnapLike, b)
      : null;
  const [pt, setPt] = useState<SitePoint | null>(start ? { ...start } : null);
  const save = () => {
    if (!pt) return;
    onClose();
    ed.change((d) => {
      const x = d.blocks.find((y) => y.id === block);
      if (x?.k !== 'map' && x?.k !== 'contacts') return;
      x.pt = { ...pt };
      // Второй блок с картой без своей точки получает ту же — адрес у организации один.
      const other = d.blocks.find(
        (y) => (y.k === 'map' || y.k === 'contacts') && y.id !== block && !y.pt,
      );
      if (other && (other.k === 'map' || other.k === 'contacts')) other.pt = { ...pt };
    }, 'mpt');
    ed.toast(t('site.ed.mp.saved'));
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="mid"
      title={t('site.ed.mp.title')}
      sub={t('site.ed.mp.sub')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button type="button" className={buttonClass('cta')} disabled={!pt} onClick={save}>
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="se-map">
        <SiteMap
          pt={pt}
          mode="edit"
          label={t('site.ed.mp.title')}
          onPick={setPt}
          zoom={pt ? 17 : 13}
        />
      </div>
      <p className="mt-2 text-[12px] text-muted">
        {pt ? `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}` : t('site.ed.mp.none')}
      </p>
    </Modal>
  );
}

export type { SiteTemplate };
