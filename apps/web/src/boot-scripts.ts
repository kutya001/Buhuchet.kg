/*
 * Строки `<script>` в разметке первой загрузки (заставка и лендинг). Отдельным модулем без 'use client':
 * их отпечатки SHA-256 стоят в политике CSP (`src/csp.ts`, аудит 06.12, Н-56), поэтому текст строк
 * знают и страница, и `proxy.ts`. Любая правка строки меняет отпечаток — политика пересчитывает его сама.
 */

/** После «Выйти» страница входа открывается без заставки (прототип: выход — сразу экран входа). */
export const INTRO_SKIP_KEY = 'bh_intro_skip';
/** Отметка «без заставки» действует столько, мс: только на переход, ради которого её поставили. */
const SKIP_MS = 10_000;
/**
 * Заставка — один раз за сеанс вкладки (прототип v133, оставлено в v143: `sessionStorage` «bu.intro»): после
 * неё ни новое открытие страницы, ни вход её не показывают.
 */
export const INTRO_SEEN_KEY = 'bh_intro_seen';
const SKIP_KEY = INTRO_SKIP_KEY;
const SEEN_KEY = INTRO_SEEN_KEY;

/**
 * Строка в начале заставки — до скриптов страницы: с какого мгновения заставка на экране (`buT0`), нажатие
 * или клавиша до загрузки скриптов (`buGo`); без заставки (класс `off`) — сразу после «Выйти», когда она в
 * этом сеансе уже была, и в браузере под управлением тестов (`navigator.webdriver`: сквозные тесты открывают сотни страниц, заставку проверяют
 * отдельно; docs/deviations.md п. О-52).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-52
export const INTRO_BOOT = `(function(s){var o=s&&s.parentNode,k='${SKIP_KEY}',n='${SEEN_KEY}',x=0,w=0;if(!o)return;o.buT0=performance.now();try{x=+sessionStorage.getItem(k)||0;sessionStorage.removeItem(k);w=sessionStorage.getItem(n)}catch(e){}if(Date.now()-x<${SKIP_MS}||navigator.webdriver||w){o.classList.add('off');return}try{sessionStorage.setItem(n,'1')}catch(e){}var g=function(){o.buGo=1};o.addEventListener('click',g);document.addEventListener('keydown',g,{once:true});o.buStop=function(){o.removeEventListener('click',g);document.removeEventListener('keydown',g)}})(document.currentScript)`;

/**
 * Строка в начале лендинга — до первой отрисовки: без «уменьшить движение» блоки ждут своей анимации
 * (класс `lp-anim`).
 */
export const LANDING_BOOT = `(function(){var l=document.currentScript&&document.currentScript.parentNode;if(l&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches&&'IntersectionObserver' in window)l.classList.add('lp-anim')})()`;

/**
 * Строка в `<head>` каждой страницы — до скриптов страницы: проверка схем Zod без `new Function`
 * (`jitless`). Иначе Zod при создании первой схемы пробует `new Function("")`, а политика CSP без
 * 'unsafe-eval' (Н-56) записывает это нарушением на каждой загрузке страницы. Zod читает настройку из
 * `globalThis.__zod_globalConfig` в момент загрузки — поэтому строкой до его скриптов.
 */
export const ZOD_BOOT = `globalThis.__zod_globalConfig=Object.assign(globalThis.__zod_globalConfig||{},{jitless:true})`;

/** Все такие строки: их отпечатки разрешает политика CSP. */
export const BOOT_SCRIPTS = [INTRO_BOOT, LANDING_BOOT, ZOD_BOOT] as const;
