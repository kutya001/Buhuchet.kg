'use client';

import type { FirmSettingsView } from '@buhuchet/shared';
import { Box, useToast } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import { firmSettingsQuery, saveFirmSettings, useMgmtRefresh } from '../money-data';
import { FirmFormModal, useFirmFail } from '../ops/parts';
import { AccountsPart, MethodsPart, SincePart } from './setup-parts';
import { useSetup } from './use-setup';

/** «Настройки управленческого учёта»: начало, остатки, методы в одном окне (прототип v229 maSetDlg). */
export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const view = useQuery({ ...firmSettingsQuery, enabled: open }).data;
  return open && view ? <SettingsForm view={view} onClose={onClose} /> : null;
}

function SettingsForm({ view, onClose }: { view: FirmSettingsView; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const setup = useSetup(view);
  // Версия на момент открытия: чужая правка, пришедшая позже, не затирается молча.
  const [version] = useState(view.version);
  const [busy, setBusy] = useState(false);
  const fail = useFirmFail(
    // Отказ по дате начала — у поля месяца, по остаткам — сообщением (поля счетов при закрытом месяце закрыты).
    { month: 'month' } as const,
    (e) => setup.setErrors(e as Record<string, string>),
  );
  const save = async () => {
    const patch = setup.collect(['since', 'acc', 'met']);
    if (!patch) return;
    if (Object.keys(patch).length) {
      setBusy(true);
      const res = await saveFirmSettings({ version, ...patch });
      setBusy(false);
      if (!res.ok) return fail(res.error);
      refresh();
    }
    onClose();
    toast(t('ma.set.saved'), { icon: 'check' });
  };
  return (
    <FirmFormModal
      title={t('ma.set.title')}
      sub={t('ma.set.sub')}
      size="wide"
      open
      onClose={onClose}
      ok={t('btn.save')}
      busy={busy}
      onOk={save}
    >
      <Box title={t('ma.set.b.start')}>
        <SincePart setup={setup} />
      </Box>
      <Box title={t('ma.set.b.openings')}>
        <AccountsPart setup={setup} />
      </Box>
      <Box title={t('ma.set.b.methods')}>
        <MethodsPart setup={setup} />
      </Box>
    </FirmFormModal>
  );
}
