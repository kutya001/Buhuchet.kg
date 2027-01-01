'use client';

import { FIRM_SETUP_STEPS } from '@buhuchet/domain';
import { buttonClass, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { firmSettingsQuery } from '../money-data';
import { SetupWizard } from './wizard';

/** «Настройка не закончена: осталось шагов N» — владельцу, пока пройдены не все шаги. */
export function SetupNote() {
  const t = useT();
  const owner = useShell().editor?.isOwner ?? false;
  const settings = useQuery({ ...firmSettingsQuery, enabled: owner }).data;
  const [open, setOpen] = useState(false);
  const left = settings ? FIRM_SETUP_STEPS.length - settings.steps.length : 0;
  return (
    <>
      {left > 0 ? (
        <Note>
          <span className="flex flex-wrap items-center gap-2.5" data-ma-setup="">
            <span className="min-w-0 flex-1">{t('ma.main.setup', { n: left })}</span>
            <button
              type="button"
              data-ma-setup-go=""
              className={buttonClass('default', 'sm')}
              onClick={() => setOpen(true)}
            >
              {t('ma.main.setup_go')}
            </button>
          </span>
        </Note>
      ) : null}
      <SetupWizard open={open} onClose={() => setOpen(false)} />
    </>
  );
}
