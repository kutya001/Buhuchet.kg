import { contractorInfoRows, getContractor, infoNames, type Tx } from '@buhuchet/db';
import {
  infoAt,
  infoDiff,
  infoKindsOf,
  infoValueText,
  monthOf,
  periodLabel,
  type IsoDate,
  type PeriodRef,
  type Translate,
} from '@buhuchet/domain';
import { recordInfo } from '../contractors/info-view';

/**
 * «Сведения контрагента за III квартал 2026: режим — …, сейчас …» в карточке отчёта прошлого периода (доработки
 * 26.12.2026, П5; прототип modules/cp-plan.js, `repInfoHtml`); '' — сведения не менялись.
 */
export async function reportInfoNote(
  tx: Tx,
  r: PeriodRef & { contractorId: string },
  today: IsoDate,
  t: Translate,
): Promise<string> {
  const month = monthOf(r.start);
  const rows = (await contractorInfoRows(tx, [r.contractorId])).get(r.contractorId) ?? [];
  if (!rows.some((x) => monthOf(x.month) > month)) return '';
  const c = await getContractor(tx, r.contractorId, { scope: undefined, today });
  if (!c) return '';
  const now = recordInfo(c);
  const was = infoAt(rows, now, month);
  const kinds = infoKindsOf(infoDiff(now, was));
  if (!kinds.length) return '';
  const names = await infoNames(tx, [now, was]);
  return t('since.report', {
    period: periodLabel(r, t),
    list: kinds
      .map((k) =>
        t('since.report.item', {
          kind: t(`since.kind.${k}`).replace(/^./, (x) => x.toLowerCase()),
          was: infoValueText(k, was, names, t),
          now: infoValueText(k, now, names, t),
        }),
      )
      .join('; '),
  });
}
