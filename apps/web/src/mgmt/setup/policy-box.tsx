'use client';

import { FIRM_SETUP_STEPS, formatDateRu, type FirmSetupStep } from '@buhuchet/domain';
import { Box, buttonClass, Hint, KeyValues, Modal, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useFeatureLesson } from '../../kb/kb-provider';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { firmSettingsQuery } from '../money-data';
import { GoRow } from '../ops/parts';
import { PayExample } from '../pay/setup-steps';
import { SettingsDialog } from './settings-dialog';
import { PrepNote, StepList } from './step-guide';
import { METHODS } from './use-setup';
import { SetupWizard } from './wizard';

/** Блок «Управленческий учёт» в «Учётной политике» (прототип v229 maPolBox). */
export function MgmtPolicyBox() {
  const t = useT();
  const owner = useShell().editor?.isOwner ?? false;
  const s = useQuery({ ...firmSettingsQuery, enabled: owner }).data;
  const [open, setOpen] = useState<'set' | 'wizard' | 'example' | null>(null);
  const close = () => setOpen(null);
  const left = s ? FIRM_SETUP_STEPS.length - s.steps.length : 0;
  return (
    <div data-ma-policy="">
      <Box title={t('ma.pol.title')}>
        {owner ? (
          s ? (
            <>
              <KeyValues
                items={[
                  { id: 'since', label: t('ma.set.since'), value: formatDateRu(`${s.month}-01`) },
                  {
                    id: 'methods',
                    label: t('ma.pol.methods'),
                    value: METHODS.filter((k) => s.methods[k].on)
                      .map((k) => t(`ma.met.${k}`))
                      .join(', '),
                  },
                  {
                    id: 'tariff',
                    label: t('ma.set.tariff'),
                    value: s.tariffs.find((x) => x.id === s.tariff)?.title ?? s.tariff,
                  },
                ]}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-ma-pol="set"
                  className={buttonClass('default', 'sm')}
                  onClick={() => setOpen('set')}
                >
                  {t('ma.pol.set')}
                </button>
                {left > 0 ? (
                  <button
                    type="button"
                    data-ma-pol="wizard"
                    className={buttonClass('default', 'sm')}
                    onClick={() => setOpen('wizard')}
                  >
                    {t('ma.pol.steps', { n: left })}
                  </button>
                ) : null}
                <button
                  type="button"
                  data-ma-pol="example"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => setOpen('example')}
                >
                  {t('ma.on.example')}
                </button>
              </div>
            </>
          ) : null
        ) : (
          <Hint>{t('ma.pol.owner')}</Hint>
        )}
      </Box>
      <SettingsDialog open={open === 'set'} onClose={close} />
      <SetupWizard open={open === 'wizard'} onClose={close} />
      <PayExample open={open === 'example'} onClose={close} />
    </div>
  );
}

/** Окно сразу после включения функции: шаги, урок, пример (прототип v229 maOnDlg). */
export function MgmtOnDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const learn = useFeatureLesson('mgmt');
  const [next, setNext] = useState<'wizard' | 'example' | null>(null);
  const [start, setStart] = useState<FirmSetupStep | null>(null);
  const passed = useQuery({ ...firmSettingsQuery, enabled: open }).data?.steps;
  const steps = (from: FirmSetupStep | null) => {
    setStart(from);
    setNext('wizard');
  };
  return (
    <>
      <Modal
        open={open && next === null}
        onClose={onClose}
        kind="message"
        size="mid"
        title={t('ma.on.title')}
        footer={
          <>
            <button type="button" className={buttonClass('ghost')} onClick={onClose}>
              {t('ma.on.later')}
            </button>
            <div className="grow" />
            <button
              type="button"
              data-ma-go="steps"
              className={buttonClass('cta')}
              onClick={() => steps(null)}
            >
              {t('ma.on.steps')}
            </button>
          </>
        }
      >
        <p className="m-0 text-muted">{t('ma.on.text')}</p>
        <StepList title={t('ma.on.will')} passed={passed} onGo={steps} />
        <PrepNote />
        <div data-ma-on="">
          <Box title={t('ma.on.look')}>
            {learn ? (
              <GoRow
                icon="grad"
                color="green"
                attr="lesson"
                title={t('ma.on.lesson')}
                hint={t('ma.on.lesson_x')}
                onClick={() => {
                  onClose();
                  learn();
                }}
              />
            ) : null}
            <GoRow
              icon="eye"
              color="yellow"
              attr="example"
              title={t('ma.on.example')}
              hint={t('ma.on.example_x')}
              onClick={() => setNext('example')}
            />
          </Box>
        </div>
      </Modal>
      <SetupWizard
        open={next === 'wizard'}
        start={start}
        onClose={() => {
          setNext(null);
          onClose();
        }}
      />
      <PayExample open={next === 'example'} onClose={() => setNext(null)} />
    </>
  );
}

/** До включения: что даёт, сколько займёт, пример (прототип v229 maPreDlg). */
export function MgmtPreDialog({
  open,
  onClose,
  onEnable,
}: {
  open: boolean;
  onClose: () => void;
  /** Включить сразу — владельцу и не посреди правки политики. */
  onEnable: (() => void) | null;
}) {
  const t = useT();
  const owner = useShell().editor?.isOwner ?? false;
  const [example, setExample] = useState(false);
  return (
    <>
      <Modal
        open={open && !example}
        onClose={onClose}
        kind="message"
        size="mid"
        title={t('ma.pol.title')}
        sub={t('ma.pre.sub')}
        footer={
          <>
            <button type="button" className={buttonClass('ghost')} onClick={onClose}>
              {t('ma.on.later')}
            </button>
            <div className="grow" />
            {onEnable ? (
              <button
                type="button"
                data-ma-pre-on=""
                className={buttonClass('cta')}
                onClick={() => {
                  onClose();
                  onEnable();
                }}
              >
                {t('ma.pre.on')}
              </button>
            ) : null}
          </>
        }
      >
        <p className="m-0 text-muted">{t('ma.pre.text')}</p>
        <Box title={t('ma.pre.get')}>
          <ul className="m-0 grid list-disc gap-1 pl-[18px] text-[13px] leading-normal">
            {(['money', 'profit', 'pay', 'debts'] as const).map((k) => (
              <li key={k}>
                <b>{t(`ma.pre.get_${k}`)}</b> {t(`ma.pre.get_${k}_x`)}
              </li>
            ))}
          </ul>
        </Box>
        <StepList title={t('ma.pre.ask')} />
        <PrepNote />
        <Note icon="lock">{t('ma.pre.safe')}</Note>
        <GoRow
          icon="coins"
          color="yellow"
          attr="example"
          title={t('ma.pre.example')}
          hint={t('ma.pre.example_x')}
          onClick={() => setExample(true)}
        />
        {onEnable ? null : <Note>{t(owner ? 'ma.pre.how' : 'ma.pre.owner')}</Note>}
      </Modal>
      <PayExample open={example} onClose={() => setExample(false)} />
    </>
  );
}
