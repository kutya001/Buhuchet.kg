'use client';

import { useDictsAddRequest } from '../dicts/dicts-add';
import { useTaxPick } from '../dicts/tax-pick';
import { useT } from '../l10n/provider';
import { useRequestOpeners } from '../requests/request-menu';
import { openRequestForm } from '../requests/requests-store';
import { ProdCalendar } from './prod-cal';
import { dayText, viewOf } from './prod-cal-data';

/**
 * «Справочники» → «Производственный календарь» (доработки 23.12.2026, П2; прототип v215
 * `renderProdCal`): просмотр и «Сообщить о неточности» с датой и видом дня (`pcalReq`).
 */
export function DictsCalendar() {
  const t = useT();
  const pick = useTaxPick();
  const asks = useRequestOpeners();
  useDictsAddRequest({ catalog: pick.open, request: asks.request, mine: asks.mine });
  return (
    <>
      <ProdCalendar
        onReport={(date, state) =>
          openRequestForm('dict', {
            formId: 'cal',
            values: {
              day: date ?? state.today,
              now: date ? dayText(t, viewOf(state), date, ': ') : '',
            },
          })
        }
      />
      {pick.dialog}
    </>
  );
}
