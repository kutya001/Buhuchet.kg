'use client';

import {
  FIRM_SETUP_STEPS,
  formatDateRu,
  monthLabel,
  type FirmSetupStep,
  type YearMonth,
  type UiTextKey,
} from '@buhuchet/domain';
import { Box, Fold, Icon, Note, PHONE_QUERY, useMediaQuery, type IconName } from '@buhuchet/ui';
import { useState, type ReactNode } from 'react';
import { useT } from '../../l10n/provider';

/* Пояснения к шагам настройки (доработки 02.01.2027, С4–С6; прототип v229 `maWzHtml`, `maStepsHtml`, `maPrepHtml`). */

const TODO: Record<FirmSetupStep, number> = {
  since: 2,
  acc: 3,
  met: 2,
  ppl: 2,
  who: 2,
  rec: 2,
  try: 3,
};
const key = (step: FirmSetupStep, part: string) => `ma.guide.${step}.${part}` as UiTextKey;

function Part({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[18px_minmax(0,1fr)] gap-2 text-[13px] leading-normal">
      <Icon name={icon} size="sm" className="mt-0.5 text-accent" />
      <div className="text-muted">
        <b className="block text-ink">{title}</b>
        {children}
      </div>
    </div>
  );
}

/** «Подробно об этом шаге»: что это, что сделать, пример, на что повлияет, если не уверены. */
export function StepGuide({
  step,
  month,
  passed,
}: {
  step: FirmSetupStep;
  /** Месяц начала учёта, `ГГГГ-ММ`. */
  month: YearMonth;
  passed: boolean;
}) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  // На телефоне пояснение пройденного шага свёрнуто: поля сразу под шагами.
  const [open, setOpen] = useState<boolean | null>(null);
  const params = { month: monthLabel(month), date: formatDateRu(`${month}-01`) };
  return (
    <Fold
      box
      data-ma-guide={step}
      title={t('ma.guide.title')}
      open={open ?? !(phone && passed)}
      onToggle={setOpen}
    >
      <Part icon="info" title={t('ma.guide.what')}>
        {t(key(step, 'what'))}
      </Part>
      <Part icon="check" title={t('ma.guide.do')}>
        <ol className="m-0 grid list-decimal gap-[3px] pl-5">
          {Array.from({ length: TODO[step] }, (_, i) => (
            <li key={i}>{t(key(step, `do${i + 1}`))}</li>
          ))}
        </ol>
      </Part>
      <Part icon="eye" title={t('ma.guide.example')}>
        {t(key(step, 'example'), params)}
      </Part>
      <Part icon="right" title={t('ma.guide.affects')}>
        {t(key(step, 'affects'))}
      </Part>
      <Part icon="help" title={t('ma.guide.unsure')}>
        {t(key(step, 'unsure'))}
      </Part>
    </Fold>
  );
}

/** Семь шагов строкой каждый; `onGo` — нажатие открывает настройку на этом шаге. */
export function StepList({
  title,
  passed = [],
  onGo,
}: {
  title: string;
  passed?: readonly string[];
  onGo?: (step: FirmSetupStep) => void;
}) {
  const t = useT();
  return (
    <Box title={title}>
      <div className="flex flex-col">
        {FIRM_SETUP_STEPS.map((s, i) => {
          const done = passed.includes(s);
          const row = (
            <>
              <span
                className={`inline-grid h-7 w-7 flex-none place-items-center rounded-full text-[12px] font-bold ${done ? 'bg-ok-bg text-ok' : 'bg-info-bg text-info'}`}
              >
                {done ? <Icon name="check" size="sm" /> : i + 1}
              </span>
              <span className="min-w-0 grow">
                <b className="block text-[13.5px] font-semibold">{t(`ma.wiz.${s}`)}</b>
                <span className="block text-[12px] text-muted">{t(key(s, 'short'))}</span>
              </span>
              {onGo ? <Icon name="right" size="sm" className="flex-none text-faint" /> : null}
            </>
          );
          const look =
            'flex min-h-11 w-full min-w-0 items-center gap-2.5 border-0 border-b border-line bg-transparent py-2 text-left text-ink last:border-b-0';
          return onGo ? (
            <button
              key={s}
              type="button"
              data-ma-step={s}
              onClick={() => onGo(s)}
              className={`${look} cursor-pointer hover:bg-row-hover focus-visible:bg-row-hover`}
            >
              {row}
            </button>
          ) : (
            <div key={s} data-ma-step={s} className={look}>
              {row}
            </div>
          );
        })}
      </div>
    </Box>
  );
}

/** «Что держать под рукой». */
export function PrepNote() {
  const t = useT();
  return (
    <Note icon="file">
      <b>{t('ma.prep.title')}</b> {t('ma.prep.list')} {t('ma.prep.skip')}
    </Note>
  );
}
