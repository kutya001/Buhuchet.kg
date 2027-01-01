import { withPayAccess } from '@buhuchet/db';
import { hasPermission, monthOf, paySolo } from '@buhuchet/domain';
import { PaySoloView } from '@buhuchet/shared';
import { payMethod, type PayMethod } from './common';

/*
 * Предупреждение при выдаче «Видеть деньги и отчёты фирмы» (docs/deviations.md п. О-256, прототип v229 `maSolo`): получатель один —
 * по общей сумме видно, сколько он получает. Отвечаем только тому, кто может выдать это право; имя — только с
 * «Видеть зарплату всех». Книга читается под `withPayAccess`, сумм в ответе нет.
 */
export const soloMethods: readonly PayMethod[] = [
  payMethod({
    method: 'get',
    path: '/solo',
    summary: 'Единственный получатель зарплаты или стажёрских',
    right: 'grant',
    out: PaySoloView,
    run: (tx, req) =>
      withPayAccess(tx, async () => {
        const book = await req.book();
        const last = [...book.sheets].sort((a, b) => a.month.localeCompare(b.month)).at(-1);
        const now = book.inMonth(monthOf(req.today)).flatMap((p) => {
          const term = book.termNow(p);
          return term ? [{ personId: p.id, name: p.name, kind: term.kind }] : [];
        });
        const named = hasPermission(req.subject, 'payView');
        return {
          items: paySolo([now, (last?.rows ?? []).filter((r) => r.gross > 0)]).map((x) => ({
            kind: x.kind,
            name: named ? x.name : null,
          })),
        };
      }),
  }),
];
