'use client';

import { Box } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../l10n/provider';
import { mySlipsQuery } from './data';
import { Dot, monthTitle, Row, som } from './parts';
import { PayWindowsProvider } from './windows';
import { usePayWin } from './wins';

/** Сколько листков видно в профиле (прототип — 12). */
const SHOWN = 12;

/** «Расчётные листки» в «Моём профиле»: свои утверждённые месяцы (П10, П13; прототип v229 `maSlipsHtml`). */
export function MySlipsBox() {
  return (
    <PayWindowsProvider>
      <Slips />
    </PayWindowsProvider>
  );
}

function Slips() {
  const t = useT();
  const win = usePayWin();
  const { data } = useQuery({ ...mySlipsQuery, retry: false });
  if (!data?.items.length) return null;
  return (
    <div data-pay-my-slips="">
      <Box title={t('pay.w.my_slips')}>
        {data.items.slice(0, SHOWN).map((s) => (
          <Row
            key={s.month}
            name={s.month}
            title={monthTitle(s.month)}
            hint={s.left > 0 ? t('pay.w.slip_left', { sum: som(s.left) }) : t('pay.w.slip_paid')}
            lead={<Dot icon="file" on />}
            onOpen={() => win.open({ w: 'slip', month: s.month })}
          >
            <b className="whitespace-nowrap tabular-nums">{som(s.net)}</b>
          </Row>
        ))}
        <div className="pt-2 text-[12px] text-muted">{t('pay.w.slips_hint')}</div>
      </Box>
    </div>
  );
}
