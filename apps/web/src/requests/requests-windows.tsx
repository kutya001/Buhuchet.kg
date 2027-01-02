'use client';

import { MyRequestsDialog } from './my-requests';
import { AdminRequestCardWindow, OrgRequestCard } from './request-card';
import { DictPickDialog, RequestFormDialog } from './request-form';
import { closeRequestWindow, openRequestForm, type RequestsState } from './requests-store';

/** Окна запросов: отдельная часть скрипта, её загружает `shell/lazy-windows.tsx`. */
export function RequestsWindows({ s, admin }: { s: RequestsState; admin: boolean }) {
  const pickWhere = s.pick?.data.where ?? null;
  return (
    <>
      {s.mine ? (
        <MyRequestsDialog
          key={`rq-mine-${s.mine.n}`}
          open={s.mine.open}
          onClose={() => closeRequestWindow('mine')}
          plate={s.mine.data.plate}
        />
      ) : null}
      {s.pick ? (
        <DictPickDialog
          key={`rq-pick-${s.pick.n}`}
          open={s.pick.open}
          onClose={() => closeRequestWindow('pick')}
          onPick={(formId) => {
            closeRequestWindow('pick');
            openRequestForm('dict', { formId, where: pickWhere });
          }}
        />
      ) : null}
      {s.form ? (
        <RequestFormDialog
          key={`rq-form-${s.form.n}`}
          open={s.form.open}
          onClose={() => closeRequestWindow('form')}
          kind={s.form.data.kind}
          pre={s.form.data.pre}
          where={s.form.data.pre.where ?? null}
        />
      ) : null}
      {s.card ? (
        admin ? (
          <AdminRequestCardWindow
            key={`rq-card-${s.card.n}`}
            id={s.card.data.id}
            open={s.card.open}
            onClose={() => closeRequestWindow('card')}
          />
        ) : (
          <OrgRequestCard
            key={`rq-card-${s.card.n}`}
            id={s.card.data.id}
            open={s.card.open}
            onClose={() => closeRequestWindow('card')}
          />
        )
      ) : null}
    </>
  );
}
