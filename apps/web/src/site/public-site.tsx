'use client';

import {
  SITE_COMPLAINT_REASONS,
  SITE_MESSAGE_MAX,
  type SiteComplaintReason,
} from '@buhuchet/domain';
import type { SitePublicPage, SiteSnapshot } from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  Field,
  Icon,
  inputClass,
  Modal,
  Note,
  PHONE_QUERY,
  useToast,
} from '@buhuchet/ui';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { api, callApi } from '../api-client';
import { useT } from '../l10n/provider';
import { siteButtonCaption, SiteView, type SiteRenderOrg, type TeamItem } from './render';
import { SiteMap } from './site-map';
import './site.css';

/*
 * Сайт организации для посетителя (доработки 20.12.2026, сайт П2, П7; прототип site-public.js: siteDraw,
 * siteClick, siteCallDlg, siteReportDlg, stAnimMount): опубликованная копия без входа и без кода. Меню «≡»
 * на телефоне, переход к блоку, «Позвонить» (на ПК — номер и «Скопировать», на телефоне — набор), ролик по
 * нажатию, «Скопировать адрес», «Пожаловаться». Анимации появления — один раз при прокрутке, при «уменьшить
 * движение» — сразу на месте; «Цифры» досчитываются. Картинки — свои адреса выдачи `/api/site/<адрес>/…`.
 */

/**
 * Обращения через сайт («Написать нам», «Кабинет клиента») — этап 2 плана стенда: до него формы на
 * странице посетителя не показываются, как при неоплате (docs/deviations.md п. О-213).
 */
const FORMS_READY = false;

export function PublicSite({ page }: { page: SitePublicPage }) {
  const t = useT();
  const toast = useToast();
  const root = useRef<HTMLDivElement>(null);
  const [play, setPlay] = useState<ReadonlySet<string>>(() => new Set());
  const [call, setCall] = useState<{ cap: string; tel: string } | null>(null);
  const [report, setReport] = useState(false);
  const slug = page.org.slug;
  const snap = page.snap as unknown as SiteSnapshot;
  const base = `/api/site/${encodeURIComponent(slug)}`;
  const covers = new Set(page.covers);
  const org: SiteRenderOrg = {
    ...page.org,
    // Руководитель в опубликованную копию не уходит: он нужен только новым блокам в редакторе.
    head: null,
    logo: page.org.logo ? `${base}/logo?v=${page.org.logo}` : null,
  };

  const copy = async (value: string, done: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(done, { icon: 'copy' });
    } catch {
      // Буфер обмена недоступен: текст виден на странице, его можно выделить.
    }
  };

  // Анимации появления и счётчики (`stAnimMount`): блок проявляется, когда доходит до экрана.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const blocks = [...el.querySelectorAll<HTMLElement>('.st-anim .st-av')];
    const nums = [...el.querySelectorAll<HTMLElement>('[data-st-cnt]')];
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frames: number[] = [];
    const count = (n: HTMLElement) => {
      if (n.dataset.done) return;
      n.dataset.done = '1';
      const total = Number(n.dataset.stCnt);
      const pre = n.dataset.pre ?? '';
      const post = n.dataset.post ?? '';
      const show = (v: number) => {
        n.textContent = `${pre}${v.toLocaleString('ru-RU')}${post}`;
      };
      if (reduce || !total) return show(total);
      const t0 = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / 1200);
        show(Math.round(total * (1 - (1 - k) ** 3)));
        if (k < 1) frames.push(requestAnimationFrame(step));
      };
      frames.push(requestAnimationFrame(step));
    };
    if (reduce || typeof IntersectionObserver !== 'function') {
      for (const b of blocks) b.classList.add('st-vis');
      nums.forEach(count);
      return () => frames.forEach(cancelAnimationFrame);
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add('st-vis');
          e.target.querySelectorAll<HTMLElement>('[data-st-cnt]').forEach(count);
          io.unobserve(e.target);
        }
      },
      { threshold: 0.12 },
    );
    for (const b of blocks) io.observe(b);
    nums.filter((n) => !n.closest('.st-av')).forEach(count);
    return () => {
      io.disconnect();
      frames.forEach(cancelAnimationFrame);
    };
  }, []);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const burger = target.closest<HTMLElement>('[data-st-burger]');
    if (burger) {
      const head = burger.closest('.st-head');
      const on = !head?.classList.contains('st-mopen');
      head?.classList.toggle('st-mopen', on);
      burger.setAttribute('aria-expanded', String(on));
      return;
    }
    const x = target.closest<HTMLElement>(
      '[data-st-go],[data-st-write],[data-st-call],[data-st-play],[data-st-copy],[data-st-report],a[href="#"]',
    );
    if (!x) return;
    const d = x.dataset;
    if (x.tagName === 'A' && (x.getAttribute('href') === '#' || d.stGo)) e.preventDefault();
    if (d.stGo) {
      x.closest('.st-head')?.classList.remove('st-mopen');
      document
        .getElementById(`sb-${d.stGo}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (d.stWrite != null) {
      root.current
        ?.querySelector('.st-k-write')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (d.stCall && d.tel) {
      if (window.matchMedia(PHONE_QUERY).matches) {
        window.location.href = d.tel;
        return;
      }
      const b = snap.btns.find((y) => y.id === d.stCall);
      setCall({ cap: b ? siteButtonCaption(b, t) : t('site.btn.call'), tel: d.tel });
      return;
    }
    if (d.stPlay) {
      const key = d.stPlay;
      setPlay((p) => new Set(p).add(key));
      return;
    }
    if (d.stCopy) {
      void copy(d.stCopy, t('site.pub.addr_copied'));
      return;
    }
    if (d.stReport != null) setReport(true);
  };

  const shapes = page.shapes;
  return (
    <div ref={root} className="site-pub" onClick={onClick}>
      <SiteView
        snap={snap}
        org={org}
        t={t}
        mode="pub"
        formsOff={page.formsOff || !FORMS_READY}
        play={play}
        photo={(id) =>
          id && shapes[id] ? { url: `${base}/photo/${id}`, shape: shapes[id] } : null
        }
        memberPhoto={(blockId, i, item: TeamItem) =>
          item.empPh ? `${base}/team/${encodeURIComponent(blockId)}/${i}` : null
        }
        cover={(vid) => (covers.has(vid) ? `${base}/yt/${vid}` : null)}
        Map={SiteMap}
      />
      <CallDialog
        call={call}
        onClose={() => setCall(null)}
        onCopy={(tel) => {
          void copy(tel.replace(/^tel:/, ''), t('site.pub.phone_copied'));
          setCall(null);
        }}
      />
      <ComplaintDialog slug={slug} open={report} onClose={() => setReport(false)} />
    </div>
  );
}

/** «Позвонить» на ПК (`siteCallDlg`): номер крупно и «Скопировать». */
function CallDialog({
  call,
  onClose,
  onCopy,
}: {
  call: { cap: string; tel: string } | null;
  onClose: () => void;
  onCopy: (tel: string) => void;
}) {
  const t = useT();
  const number = call ? call.tel.replace(/^tel:/, '') : '';
  return (
    <Modal
      open={!!call}
      onClose={onClose}
      title={call?.cap ?? ''}
      size="narrow"
      noMax
      footer={
        <button
          type="button"
          className={buttonClass('cta')}
          onClick={() => call && onCopy(call.tel)}
        >
          <Icon name="copy" size="sm" />
          {t('site.pub.copy')}
        </button>
      }
    >
      <div className="py-2 text-center text-[22px] font-semibold">
        <a className="font-mono text-ink" href={call?.tel ?? '#'} data-st-tel="">
          {number}
        </a>
      </div>
    </Modal>
  );
}

/** «Пожаловаться на сайт» (`siteReportDlg`, П7): причина, текст до 1 000 знаков, не больше 3 в час. */
function ComplaintDialog({
  slug,
  open,
  onClose,
}: {
  slug: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState<SiteComplaintReason | null>(null);
  const [text, setText] = useState('');
  const [trap, setTrap] = useState('');
  const [errors, setErrors] = useState<{ why?: string; text?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReason(null);
    setText('');
    setTrap('');
    setErrors({});
    setDone(false);
  }, [open]);

  const send = async () => {
    const value = text.trim();
    const next = {
      why: reason ? undefined : t('site.cmp.need_why'),
      text: value.length > SITE_MESSAGE_MAX ? t('site.cmp.too_long') : undefined,
    };
    setErrors(next);
    if (next.why || next.text || !reason) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api.site[':slug'].complaint.$post({
        param: { slug },
        json: { reason, text: value, ...(trap ? { website: trap } : {}) },
      }),
    );
    setBusy(false);
    if (res.ok) return setDone(true);
    setErrors({
      form: res.error.code === 'complaint_rate' ? t('site.cmp.rate') : t('site.cmp.fail'),
    });
  };

  if (done) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title={t('site.cmp.done')}
        size="narrow"
        footer={
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('site.cmp.ok')}
          </button>
        }
      >
        <Note tone="ok">{t('site.cmp.done_text')}</Note>
      </Modal>
    );
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('site.cmp.title')}
      sub={`www.buhuchet.kg/${slug}`}
      kind="form"
      size="mid"
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void send()}
            data-st-cmp-send=""
          >
            {t('site.cmp.send')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-st-cmp="">
        <input
          type="text"
          name="website"
          className="st-hp"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={trap}
          onChange={(e) => setTrap(e.target.value)}
        />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-[12px] font-semibold text-muted">
            {t('site.cmp.why')}
            <span aria-hidden="true" className="text-danger">
              {' *'}
            </span>
          </legend>
          {SITE_COMPLAINT_REASONS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-2 text-[13.5px]">
              <input
                type="radio"
                name="st-cmp-why"
                value={r}
                className={CHECKBOX_CLASS}
                checked={reason === r}
                onChange={() => setReason(r)}
              />
              <span>{t(`site.cmp.why.${r}`)}</span>
            </label>
          ))}
          {errors.why ? (
            <div role="alert" className="text-[12px] text-danger">
              {errors.why}
            </div>
          ) : null}
        </fieldset>
        <Field
          id="st-cmp-text"
          label={t('site.cmp.text')}
          hint={t('site.cmp.hint')}
          error={errors.text}
          full
        >
          {(control) => (
            <textarea
              {...control}
              rows={4}
              maxLength={SITE_MESSAGE_MAX + 100}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className={inputClass({ multiline: true })}
            />
          )}
        </Field>
        {errors.form ? <Note tone="bad">{errors.form}</Note> : null}
      </div>
    </Modal>
  );
}
