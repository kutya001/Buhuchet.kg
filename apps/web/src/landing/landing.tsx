'use client';

import type { LandingDicts } from '@buhuchet/api/web';
import { LeadDocsLead, type LandingVideo } from '@buhuchet/shared';
import {
  buttonClass,
  Icon,
  iconButtonClass,
  linkButtonClass,
  Modal,
  useToast,
  type IconName,
} from '@buhuchet/ui';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { api, callApi } from '../api-client';
import { LANDING_BOOT } from '../boot-scripts';
import { useGuestVideo } from '../kb/video/video-window';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { toggleTheme } from '../shell/browser';
import { BrandIntro, skipNextIntro, usePageLoad } from '../shell/brand-intro';
import { parseMaxPrefs } from '../shell/prefs';
import { UiProviders } from '../shell/ui-providers';
import { BgSpiral, LandLogo } from './landing-art';
import type { DemoScreen } from './landing-data';
import { reducedMotion, startLandingFx, type LandingFx } from './landing-fx';
import { DEMO_HREF, LandingMain, type RegisterHandle } from './landing-sections';
import {
  LeadDocsForm,
  LeadRegisterForm,
  LeadSentBox,
  LeadShortForm,
  type LeadDocsTarget,
  type LeadFill,
  type LeadSent,
} from './lead-form';
import './landing.css';
import './landing-page.css';

/*
 * Лендинг buhuchet.kg для гостей (ТЗ «Лендинг — buhuchet.kg для гостей»; прототип v215 modules/landing.js):
 * заставка с логотипом при каждом открытии (`BrandIntro`), шапка, блоки страницы (`LandingMain`), подвал и
 * окно заявки. Все тексты — словарь, группа «Лендинг» (правятся в «Локализации»); числа и цены — из
 * действующих справочников платформы, окно «Как это выглядит» — из демо-данных на момент сборки.
 * «Посмотреть демо» открывает /demo — собранный файл прототипа; «Войти» — страницу входа. Запросы страницы к
 * серверу — заявка, её документы и запуск видео.
 */

export interface LandingProps {
  screen: DemoScreen;
  dicts: Pick<LandingDicts, 'numbers' | 'prices' | 'codes'>;
  /** Видео лендинга по порядку («На лендинге», порядок на лендинге). */
  videos: readonly LandingVideo[];
  /** Сегодня по Бишкеку (YYYY-MM-DD): год в подвале. */
  today: string;
  /** Тестовый стенд: полоса «Тестовый стенд: данные демонстрационные». */
  stand: boolean;
  /**
   * Номер версии платформы для подвала («Версия N», прототип v91). Считает сервер: в код страницы
   * браузера файл данных лендинга целиком не попадает.
   */
  version: string;
  /** Ссылка администратора `/docs/<ключ>` — сразу открыть второй шаг заявки; '' — ключ неправильного вида. */
  docsKey?: string;
}

/** «Войти» открывает страницу входа без заставки (прототип landLogin — сразу экран входа, `skipNextIntro`). */
const LOGIN_HREF = '/login';

const CTA = buttonClass('cta');
const BTN = buttonClass();

const NAV = [
  ['features', 'land.nav.features'],
  ['price', 'land.nav.price'],
  ['start', 'land.nav.start'],
  ['security', 'land.nav.security'],
  ['faq', 'land.nav.faq'],
] as const;

/** Контакты из словаря; пустой контакт на странице не показывается (ТЗ «Тексты и контакты»). */
function contacts(t: Translate): { href: string; icon: IconName; text: string; external?: true }[] {
  const phone = t('land.c.phone').trim();
  const tg = t('land.c.tg').trim();
  const email = t('land.c.email').trim();
  return [
    ...(phone
      ? [{ href: `tel:${phone.replace(/[^\d+]/g, '')}`, icon: 'phone' as const, text: phone }]
      : []),
    ...(tg
      ? [
          {
            href: `https://t.me/${encodeURIComponent(tg.replace(/^@/, ''))}`,
            icon: 'tg' as const,
            text: tg,
            external: true as const,
          },
        ]
      : []),
    ...(email ? [{ href: `mailto:${email}`, icon: 'mail' as const, text: email }] : []),
  ];
}

export function Landing(props: LandingProps) {
  return (
    <UiProviders initialMax={parseMaxPrefs(undefined)}>
      <LandingPage {...props} />
    </UiProviders>
  );
}

function LandingPage({ screen, dicts, videos, today, stand, version, docsKey }: LandingProps) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const versionText = t('land.foot.ver', { версия: version });
  const guest = useGuestVideo(videos);
  const [menu, setMenu] = useState(false);
  const [consent, setConsent] = useState(false);
  const [fab, setFab] = useState(false);
  // Окно заявки: короткая форма, второй шаг с документами (`docs`) или «Спасибо!» (`sent`).
  const [leadOpen, setLeadOpen] = useState(false);
  const [sent, setSent] = useState<LeadSent | null>(null);
  const [docs, setDocs] = useState<LeadDocsTarget | null>(null);
  const [fill, setFill] = useState<LeadFill | null>(null);
  const shortSent = (done: LeadSent) => {
    setSent(done);
    setFill(done.fill ?? null);
  };
  const register = useRef<RegisterHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  // Строка BOOT — в разметке с сервера, при загрузке страницы.
  const boot = usePageLoad();
  const fx = useRef<LandingFx | null>(null);
  const burger = useRef<HTMLButtonElement>(null);
  const { codes } = dicts;

  const go = (id: string) => {
    setMenu(false);
    document
      .getElementById(`lp-${id}`)
      ?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };
  const openLead = useCallback(() => {
    setMenu(false);
    setLeadOpen(true);
  }, []);
  /** Второй шаг: поля документов у него и у «Зарегистрироваться» одни — та форма сворачивается и очищается. */
  const openDocs = useCallback((target: LeadDocsTarget) => {
    register.current?.close();
    setDocs(target);
    setLeadOpen(true);
  }, []);
  /** Ключ ссылки больше не нужен в адресе: документы отправлены, отложены или ссылка не действует. */
  const dropDocsKey = useCallback(() => {
    if (window.location.pathname.startsWith('/docs/'))
      window.history.replaceState(window.history.state, '', '/');
  }, []);
  const closeLead = () => {
    setLeadOpen(false);
    setDocs(null);
    dropDocsKey();
  };
  const docsClosed = useCallback(() => {
    setDocs(null);
    setSent(null);
    dropDocsKey();
    toast(t('err.lead_docs_closed'), { icon: 'alert' });
  }, [dropDocsKey, t, toast]);

  // /#lead (так «Оставить заявку» из демо-версии открывает лендинг) — сразу окно заявки.
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash !== '#lead') return;
      window.history.replaceState(window.history.state, '', window.location.pathname);
      window.setTimeout(openLead, 60);
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [openLead]);

  // Ссылка администратора: чья заявка, спрашивает браузер — попытки считаются по адресу человека.
  useEffect(() => {
    if (docsKey === undefined) return;
    let stopped = false;
    const open = async () => {
      if (!docsKey) return docsClosed();
      const res = await callApi(() => api.api.leads.docs.open.$post({ json: { key: docsKey } }));
      if (stopped) return;
      if (res.ok) openDocs({ key: docsKey, ...LeadDocsLead.parse(res.data) });
      else if (res.error.code === 'lead_docs_closed') docsClosed();
      else toast(errorText(res.error), { icon: 'alert', bad: true });
    };
    void open();
    return () => {
      stopped = true;
    };
    // Один запрос на открытие страницы.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docsKey]);

  // На телефоне после первого экрана внизу закреплена «Оставить заявку» (над блоком заявки её нет).
  useEffect(() => {
    const hero = document.getElementById('lp-hero');
    const lead = document.getElementById('lp-lead');
    if (!hero || !lead || !('IntersectionObserver' in window)) return;
    const seen: Record<string, boolean> = { 'lp-hero': true, 'lp-lead': false };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen[e.target.id] = e.isIntersecting;
        setFab(!seen['lp-hero'] && !seen['lp-lead']);
      },
      { threshold: 0 },
    );
    io.observe(hero);
    io.observe(lead);
    return () => io.disconnect();
  }, []);

  /*
   * Движение страницы. Блоки оживают, когда заставка с логотипом (общая, `BrandIntro`) улетит в шапку,
   * без заставки — сразу.
   */
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const effects = startLandingFx(el, {
      texts: {
        spiralStates: t('land.sp.states'),
        lookDone: t('land.look.done'),
        inWork: t('status.report.in_progress'),
        submitted: t('status.report.submitted'),
      },
    });
    fx.current = effects;
    el.classList.add('lp-js');
    return () => {
      effects.stop();
      fx.current = null;
    };
  }, [t]);
  const revealBlocks = useCallback(() => fx.current?.reveal(), []);

  const openConsent = useCallback(() => setConsent(true), []);
  const openVideo = useRef(guest.open);
  useEffect(() => {
    openVideo.current = guest.open;
  });
  const onVideo = useCallback((id: string) => openVideo.current(id), []);
  const registerForm = useCallback(
    () => <RegisterBox codes={codes} onSent={setSent} onConsent={openConsent} />,
    [codes, openConsent],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && menu) {
      setMenu(false);
      burger.current?.focus();
    }
  };
  const toTop = () => {
    setMenu(false);
    window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };

  const navButtons = NAV.map(([id, key]) => (
    <button key={id} type="button" onClick={() => go(id)}>
      {t(key)}
    </button>
  ));
  const docsKeyOfSent = sent?.docsKey;
  // Одна и та же разметка, пока не сменились тексты: содержимое страницы рисуется один раз (`LandingMain`).
  const contactLinks = useMemo(
    () =>
      contacts(t).map((c) => (
        <a
          key={c.icon}
          href={c.href}
          {...(c.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          <Icon name={c.icon} className="ic" />
          <span>{c.text}</span>
        </a>
      )),
    [t],
  );

  return (
    <div ref={root} className="land" onKeyDown={onKeyDown} suppressHydrationWarning>
      {boot ? <script dangerouslySetInnerHTML={{ __html: LANDING_BOOT }} /> : null}
      <BrandIntro onReveal={revealBlocks} />
      {/* Спираль логотипа на фоне: выходит из знака в шапке, при прокрутке поворачивается */}
      <BgSpiral />
      {guest.overlay}
      {stand ? <div className="lp-test">{t('land.test')}</div> : null}
      {/* Шапка */}
      <header className="lp-head">
        <div className="lp-wrap lp-head-in">
          <button
            type="button"
            className="lp-logo"
            onClick={toTop}
            aria-label={t('land.aria.home')}
          >
            <LandLogo />
            <span>
              <span className="lp-bn">Buhuchet.kg</span>
              <span className="lp-bs">{t('land.brand.sub')}</span>
            </span>
          </button>
          <nav className="lp-nav" aria-label={t('land.aria.nav')}>
            {navButtons}
          </nav>
          <div className="lp-head-r">
            <a href={DEMO_HREF} className={`${linkButtonClass()} lp-demo-l lp-hide-m`}>
              {t('land.nav.demo')}
            </a>
            <button
              type="button"
              className={`${iconButtonClass()} lp-theme`}
              aria-label={t('land.btn.theme')}
              title={t('land.btn.theme')}
              onClick={(e) => toggleTheme(e.currentTarget)}
            >
              <span className="bu-light-only inline-grid">
                <Icon name="moon" />
              </span>
              <span className="bu-dark-only">
                <Icon name="sun" />
              </span>
            </button>
            <a href={LOGIN_HREF} className={`${BTN} lp-hb`} onClick={skipNextIntro}>
              {t('land.btn.login')}
            </a>
            <button type="button" className={`${CTA} lp-hb lp-hide-m`} onClick={openLead}>
              {t('land.btn.lead')}
            </button>
            <button
              ref={burger}
              type="button"
              className={`${iconButtonClass()} lp-burger`}
              aria-expanded={menu}
              aria-controls="lp-menu"
              aria-label={t('land.btn.menu')}
              onClick={() => setMenu((m) => !m)}
            >
              <Icon name={menu ? 'x' : 'menu'} />
            </button>
          </div>
        </div>
        <div className="lp-menu" id="lp-menu" hidden={!menu}>
          <nav aria-label={t('land.aria.nav')}>{navButtons}</nav>
          <button type="button" className={`${CTA} lp-wide`} onClick={openLead}>
            {t('land.btn.lead')}
          </button>
          <a href={DEMO_HREF} className={`${BTN} lp-wide`}>
            {t('land.btn.demo')}
          </a>
        </div>
      </header>
      <LeadFillContext value={fill}>
        <LandingMain
          screen={screen}
          dicts={dicts}
          videos={videos}
          contacts={contactLinks}
          registerRef={register}
          onLead={openLead}
          onVideo={onVideo}
          registerForm={registerForm}
        />
      </LeadFillContext>
      {/* Подвал */}
      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-in">
          <span>
            <b>{t('land.foot.name')}</b>
            <br />
            {t('land.foot.copy', { год: today.slice(0, 4) })}
            {/* Текст версии очищен в «Локализации» — версии в подвале нет (как в прототипе). */}
            {versionText ? (
              <>
                {' · '}
                <span className="lp-ver">{versionText}</span>
              </>
            ) : null}
          </span>
          {contactLinks.length > 0 ? <span className="lp-foot-l">{contactLinks}</span> : null}
          <span className="lp-foot-l">
            <a href={LOGIN_HREF} className={linkButtonClass()} onClick={skipNextIntro}>
              {t('land.btn.login')}
            </a>
            <button type="button" className={linkButtonClass()} onClick={() => setConsent(true)}>
              {t('land.consent.title')}
            </button>
            {/* Страница о Google Диске (доработки 08.12.2026, П6; прототип v203 `data-lp-privacy`). */}
            <a href="/privacy" data-lp-privacy="" className={linkButtonClass()}>
              {t('land.privacy.link')}
            </a>
          </span>
        </div>
      </footer>
      <div className="lp-fab" hidden={!fab}>
        <button type="button" className={CTA} onClick={openLead}>
          {t('land.btn.lead')}
        </button>
      </div>
      {/* Окно заявки: на телефоне — шторкой, как остальные окна */}
      <Modal
        open={leadOpen}
        onClose={closeLead}
        noMax
        size={docs ? 'mid' : 'narrow'}
        title={t(docs ? 'land.docs.title' : 'land.lead.title')}
        sub={docs ? t('land.docs.sub') : sent ? undefined : t('land.lead.sub')}
      >
        <div id="lp-fbox" data-short={docs ? undefined : ''}>
          {docs ? (
            <LeadDocsForm
              key={docs.key}
              target={docs}
              onSent={(done) => {
                setSent(done);
                setDocs(null);
                dropDocsKey();
              }}
              onLater={() => {
                setSent((was) => was ?? { ...docs, tg: null, docsKey: docs.key, withDocs: false });
                setDocs(null);
                dropDocsKey();
              }}
              onClosed={docsClosed}
            />
          ) : sent ? (
            <LeadSentBox
              sent={sent}
              onDocs={
                docsKeyOfSent
                  ? () => openDocs({ key: docsKeyOfSent, name: sent.name, phone: sent.phone })
                  : undefined
              }
            />
          ) : (
            <LeadShortForm codes={codes} onSent={shortSent} onConsent={openConsent} />
          )}
        </div>
      </Modal>
      <Modal
        open={consent}
        onClose={() => setConsent(false)}
        kind="message"
        title={t('land.consent.title')}
        footer={
          <button type="button" className={CTA} onClick={() => setConsent(false)}>
            {t('land.consent.ok')}
          </button>
        }
      >
        <p className="m-0 leading-[1.55]">{t('land.consent.text')}</p>
        {t('land.consent.docs') ? (
          <p className="m-0 mt-2.5 leading-[1.55]">{t('land.consent.docs')}</p>
        ) : null}
      </Modal>
    </div>
  );
}

/** Короткая заявка для «Зарегистрироваться»: форма живёт внутри страницы, которая рисуется один раз. */
const LeadFillContext = createContext<LeadFill | null>(null);

/** «Зарегистрироваться»: форма, а после отправки на её месте — «Документы получены…». */
function RegisterBox({
  codes,
  onSent,
  onConsent,
}: {
  codes: LandingProps['dicts']['codes'];
  onSent: (sent: LeadSent) => void;
  onConsent: () => void;
}) {
  const [sent, setSent] = useState<LeadSent | null>(null);
  const fill = useContext(LeadFillContext);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent)
      box.current?.scrollIntoView({
        behavior: reducedMotion() ? 'auto' : 'smooth',
        block: 'center',
      });
  }, [sent]);
  return (
    <div ref={box}>
      {sent ? (
        <LeadSentBox sent={sent} />
      ) : (
        <LeadRegisterForm
          codes={codes}
          fill={fill}
          onConsent={onConsent}
          onSent={(done) => {
            setSent(done);
            onSent(done);
          }}
        />
      )}
    </div>
  );
}
