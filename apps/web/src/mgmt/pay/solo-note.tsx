'use client';

import type { PermissionId } from '@buhuchet/domain';
import { Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { paySoloQuery } from './data';

/**
 * Предупреждение под правом «Видеть деньги и отчёты фирмы» (прототип v229 `maSoloHtml`): роль не видит зарплату
 * всех, а получатель один — по общей сумме понятно, сколько он получает.
 */
export function PaySoloNote({ has }: { has: (right: PermissionId) => boolean }) {
  const t = useT();
  const { access } = useShell();
  const show =
    has('maView') &&
    !has('payView') &&
    access.feature('mgmt') &&
    access.can('staff') &&
    access.can('maView');
  const items = useQuery({ ...paySoloQuery, enabled: show }).data?.items ?? [];
  if (!show || !items.length) return null;
  return (
    <div data-ma-solo="">
      <Note tone="warn">
        {[
          ...items.map((x) =>
            x.name === null
              ? t(`ma.solo.${x.kind}_noname`)
              : t(`ma.solo.${x.kind}`, { name: x.name }),
          ),
          t('ma.solo.tail'),
        ].join(' ')}
      </Note>
    </div>
  );
}
