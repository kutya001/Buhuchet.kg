'use client';

import { FEATURE_REQUIRES, type Feature } from '@buhuchet/domain';
import { buttonClass, Hint, Icon, Pill, Popover } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { kbArticlesQuery } from '../kb/kb-data';
import { useKb } from '../kb/kb-provider';
import { useOpenableVideo } from '../kb/video/video-help';
import { useVideo } from '../kb/video/video-window';
import { useT } from '../l10n/provider';
import { useShell } from '../shell/context';

/** Настройки со своим «?»: функции учётной политики и то, что включается в «Настройках». */
export type HelpedSetting = Feature | 'ai' | 'api' | 'dash';

interface HelpDef {
  /** Видео по порядку предпочтения: показывается первое доступное. */
  videos: readonly string[];
  article: string;
  /** Сколько шагов `fh.<код>.how…` после включения. */
  how: number;
  /** Сколько шагов `fh.<код>.use…`, если у включённой функции они другие. */
  use?: number;
  /** Включается в «Настройках» сразу, без «Изменить» и «Сохранить»: название и переключатель. */
  now?: { title: string; label: string };
}

/** Прототип v229 `FHELP`; статьи — `kbUi.features[].art`. */
const HELP: Readonly<Record<HelpedSetting, HelpDef>> = {
  tasks: { videos: ['vd-b-tasks', 'vd-tasks'], article: 'a13', how: 2 },
  calendar: { videos: ['vd-reports'], article: 'a8', how: 2 },
  fee: { videos: ['vd-b-fee'], article: 'a10', how: 2 },
  taxpay: { videos: ['vd-b-money', 'vd-fin'], article: 'a9', how: 2 },
  accounts: { videos: ['vd-b-money'], article: 'a9', how: 1 },
  telegram: { videos: ['vd-b-me'], article: 'a18', how: 2 },
  files: { videos: ['vd-b-files'], article: 'a14', how: 2 },
  finops: { videos: ['vd-fin', 'vd-b-money'], article: 'a11', how: 2 },
  projects: { videos: ['vd-b-projects'], article: 'a12', how: 2 },
  indicators: { videos: ['vd-b-kpi', 'vd-kpi'], article: 'a_kpi', how: 2 },
  cppage: { videos: [], article: 'a7', how: 2 },
  site: { videos: ['vd-site'], article: 'a_site', how: 2 },
  mgmt: { videos: ['vd-ma-on', 'vd-b-mgmt'], article: 'a_ma1', how: 3, use: 2 },
  ai: {
    videos: ['vd-claude'],
    article: 'a_ai',
    how: 2,
    now: { title: 'ai.org.title', label: 'ai.org.label' },
  },
  api: {
    videos: ['vd-dm'],
    article: 'a_dm',
    how: 2,
    now: { title: 'dm.api.title', label: 'dm.api.label' },
  },
  dash: {
    videos: ['vd-dm'],
    article: 'a_dm',
    how: 2,
    now: { title: 'dm.dl.title', label: 'dm.dl.switch' },
  },
};

interface FeatureHelpProps {
  feature: HelpedSetting;
  /** Включена ли функция сейчас. */
  on: boolean;
  /** Включённые функции — чтобы сказать «Сначала включите …». */
  features?: Readonly<Record<Feature, boolean>>;
  /** «Учётная политика» уже открыта для правки: шаг «Нажмите «Изменить»» не нужен. */
  editing?: boolean;
  /** «Посмотреть на примере» у выключенной функции. */
  onExample?: () => void;
  /** К чему стоит «?», если это не сама функция: «Журнал ИИ», «Мой ИИ». */
  place?: string;
}

/**
 * «?» у функции (доработки 02.01.2027, Ф4, Ф5; прототип v229 `fhBtn`, `fhPop`): что даёт, как подключить
 * по шагам (у включённой — как пользоваться), «Видео», «Посмотреть на примере» и «Вся инструкция».
 */
export function FeatureHelp(props: FeatureHelpProps) {
  const t = useT();
  const { feature, place } = props;
  const label = t('fh.label', { name: place ?? titleOf(t, feature) });
  return (
    <Popover
      label={label}
      padded
      className="relative inline-flex align-middle font-normal"
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          // В строке с переключателем (`label`) нажатие на «?» не переключает её.
          onClick={(e) => {
            e.preventDefault();
            toggle();
          }}
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={id}
          title={t('fh.title')}
          data-feature-help={feature}
          className="relative ml-0.5 inline-grid h-[22px] w-[22px] flex-none cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted transition-[background-color,color] duration-100 before:absolute before:-inset-[11px] before:content-[''] hover:bg-row-hover hover:text-ink max-md:h-6 max-md:w-6"
        >
          <Icon name="help" size="sm" />
        </button>
      )}
    >
      {(close) => <HelpBody {...props} close={close} />}
    </Popover>
  );
}

type Translate = ReturnType<typeof useT>;

const titleOf = (t: Translate, feature: HelpedSetting): string => {
  const now = HELP[feature].now;
  return t((now ? now.title : `org.feature.${feature}`) as 'org.feature.tasks');
};

/** Шаги словаря `fh.<код>.how1…` или `fh.<код>.use1…`. */
const stepsOf = (t: Translate, feature: HelpedSetting, kind: 'how' | 'use', n: number): string[] =>
  Array.from({ length: n }, (_, i) => t(`fh.${feature}.${kind}${i + 1}` as 'fh.tasks.how1'));

/** Шаги до включения: кто включает и что нажать. */
function turnOn(
  t: Translate,
  { feature, features, editing }: FeatureHelpProps,
  owner: boolean,
): string[] {
  if (!owner) return [t('fh.by_owner')];
  const { now } = HELP[feature];
  if (now) return [t('fh.turn_on_now', { name: t(now.label as 'ai.org.label') })];
  const needs = FEATURE_REQUIRES[feature as Feature]?.find((f) => features && !features[f]);
  return [
    ...(editing ? [] : [t('fh.edit')]),
    ...(needs ? [t('fh.first', { name: titleOf(t, needs) })] : []),
    t('fh.turn_on', { name: titleOf(t, feature) }),
  ];
}

function HelpBody(props: FeatureHelpProps & { close: () => void }) {
  const t = useT();
  const kb = useKb();
  const player = useVideo();
  const owner = useShell().editor?.isOwner ?? false;
  const { feature, on, onExample, close } = props;
  const def = HELP[feature];
  const video = useOpenableVideo(def.videos);
  const article = useQuery(kbArticlesQuery).data?.some((a) => a.id === def.article);
  const steps = on
    ? stepsOf(t, feature, def.use ? 'use' : 'how', def.use ?? def.how)
    : [...turnOn(t, props, owner), ...stepsOf(t, feature, 'how', def.how)];
  const button = `${buttonClass('default', 'sm')} max-md:flex-auto max-md:justify-center`;
  return (
    // Нажатие на текст окошка внутри строки переключателя (`label`) не переключает её.
    <div
      data-feature-help-pop={feature}
      onClick={(e) => e.preventDefault()}
      className="flex max-w-[340px] cursor-default flex-col gap-2.5 text-left text-[13.5px] leading-normal font-normal whitespace-normal text-ink max-md:max-w-none"
    >
      <h4 className="m-0 flex flex-wrap items-center gap-1.5 text-[13.5px] font-[650]">
        {titleOf(t, feature)}
        {on ? (
          <Pill tone="ok" size="sm">
            {t('fh.on')}
          </Pill>
        ) : null}
      </h4>
      <div>
        {t((def.now ? `fh.${feature}.text` : `org.feature.${feature}.benefit`) as 'fh.ai.text')}
      </div>
      <div>
        <b className="text-[12.5px] text-muted">{t(on ? 'fh.use' : 'fh.how')}</b>
        <ol className="mt-1 mb-0 flex list-decimal flex-col gap-1 pl-5">
          {steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </div>
      {def.now && !on ? <Hint>{t(`fh.${feature}.off` as 'fh.ai.off')}</Hint> : null}
      <div className="flex flex-wrap gap-1.5">
        {video ? (
          <button
            type="button"
            data-feature-help-video={video.id}
            className={button}
            onClick={() => {
              close();
              player.open(video.id);
            }}
          >
            <Icon name="film" size="sm" />
            {t('shell.help_video')}
          </button>
        ) : null}
        {onExample && !on ? (
          <button
            type="button"
            data-feature-help-example=""
            className={button}
            onClick={() => {
              close();
              onExample();
            }}
          >
            <Icon name="eye" size="sm" />
            {t('ma.on.example')}
          </button>
        ) : null}
        {article ? (
          <button
            type="button"
            data-feature-help-article=""
            className={button}
            onClick={() => {
              close();
              kb.openArticle({ id: def.article });
            }}
          >
            <Icon name="book" size="sm" />
            {t('shell.help_all')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
