'use client';

import type { OrgPolicy } from '@buhuchet/shared';
import { Box, CheckRow, ConfirmDialog, Hint } from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { orgDashLinksQuery } from '../dm/links-data';
import { useT } from '../l10n/provider';
import { FeatureHelp } from './feature-help';

/**
 * «Моя организация» → «Настройки» → «Дашборды по ссылке» (доработки 11.12.2026: дашборды, блок 5,
 * пункт 10; прототип v207 `dlBox`, `dlMount`): показывать ли дашборды «Витрины данных» по ссылке с
 * кодом. Сначала выключен; меняет только владелец, в демо-организации — никто. Выключение при
 * действующих ссылках — сначала вопрос с их числом (число перечитывается в момент нажатия, как у
 * «Внешнего доступа по API»). Сохраняется сразу — `save` (поле `dashLinks` учётной политики с её
 * версией, запись в историю организации).
 */
export function DashLinksBox({
  policy,
  own,
  busy,
  save,
}: {
  policy: OrgPolicy;
  own: boolean;
  busy: boolean;
  save: (on: boolean) => Promise<void>;
}) {
  const t = useT();
  const client = useQueryClient();
  const info = useQuery(orgDashLinksQuery());
  const [ask, setAsk] = useState(0);
  const [checking, setChecking] = useState(false);
  const demo = info.data?.demo ?? false;
  const live = info.data?.live ?? 0;
  const off = !own || busy || demo || !info.data || checking;

  const toggle = async (on: boolean) => {
    if (on) return void save(true);
    setChecking(true);
    // Не перечиталось (сеть) — решает прежнее число: при ссылках на экране вопрос всё равно будет.
    const n = await client
      .fetchQuery({ ...orgDashLinksQuery(), staleTime: 0 })
      .then((d) => d.live)
      .catch(() => live)
      .finally(() => setChecking(false));
    if (n > 0) return setAsk(n);
    void save(false);
  };

  return (
    <div data-dash-links="">
      <Box title={t('dm.dl.title')}>
        <CheckRow
          data-dash-links-switch=""
          checked={policy.dashLinks}
          disabled={off}
          onChange={(on) => void toggle(on)}
          label={t('dm.dl.switch')}
          tip={<FeatureHelp feature="dash" on={policy.dashLinks} />}
        >
          <Hint>
            {t(demo ? 'dm.dl.demo' : own ? 'dm.dl.owner' : 'dm.dl.not_owner')}
            {live > 0 ? t('dm.dl.live', { n: live }) : null}
          </Hint>
        </CheckRow>
      </Box>
      <ConfirmDialog
        open={ask > 0}
        onClose={() => setAsk(0)}
        title={t('dm.dl.off_title')}
        text={t('dm.dl.off_text', { n: ask })}
        ok={t('dm.dl.off_ok')}
        danger
        onConfirm={() => void save(false)}
      />
    </div>
  );
}
