'use client';

import { formatDateRu, formatSomWithUnit, type FirmMoveKind } from '@buhuchet/domain';
import type { FirmOp, FirmPick } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Icon,
  inputClass,
  Modal,
  type IconName,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { firmPickQuery, type FirmPickWhat } from '../money-data';
import { GoRow, TotalLine, WindowState } from './parts';

/* «Приход» и «Расход»: сначала что именно, потом короткая форма (прототип v229 maOpDlg, maPick, maListDlg). */

/** Что произошло: выбор контрагента, услуги, счёта, бонуса, окна зарплаты или движение денег. */
export type OpChoice =
  | FirmPickWhat
  | 'exp'
  | 'pay'
  | 'adv'
  | 'tax'
  | Exclude<FirmMoveKind, 'tr'>;

function CloseFooter({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <button type="button" className={buttonClass('ghost')} onClick={onClose}>
      {t('ma.cancel')}
    </button>
  );
}

/** «Приход: что это?» и «Расход: что это?»: строки — только те, на которые есть право. */
export function OpChoiceDialog({
  dir,
  open,
  onClose,
  onPick,
}: {
  dir: 'in' | 'out';
  open: boolean;
  onClose: () => void;
  onPick: (choice: OpChoice) => void;
}) {
  const t = useT();
  const { access } = useShell();
  const edit = access.can('maEdit');
  const run = access.can('payRun');
  const bills = useQuery({
    ...firmPickQuery('bill'),
    enabled: open && dir === 'out' && edit,
  });
  const n = bills.data?.length;
  type Row = [OpChoice, IconName, string, string];
  const rows: Row[] =
    dir === 'in'
      ? [
          ...(access.feature('fee') && access.can('fee') && access.can('tariff')
            ? [['fee', 'building', t('ma.op.m.fee'), t('ma.op.m.fee_x')] as Row]
            : []),
          ...(access.can('projects')
            ? [['svc', 'briefcase', t('ma.op.m.svc'), t('ma.op.m.svc_x')] as Row]
            : []),
          ...(edit
            ? ([
                ['inc', 'coins', t('ma.op.m.inc'), t('ma.op.m.inc_x')],
                ['own+', 'user', t('ma.op.m.own_in'), t('ma.op.m.own_in_x')],
                ['loan+', 'landmark', t('ma.op.m.loan_in'), t('ma.op.m.loan_in_x')],
              ] as Row[])
            : []),
        ]
      : [
          ...(edit
            ? ([
                ['exp', 'coins', t('ma.op.m.exp'), t('ma.op.m.exp_x')],
                [
                  'bill',
                  'briefcase',
                  t('ma.op.m.bill'),
                  n === undefined ? '' : n ? t('ma.op.m.bill_x', { n }) : t('ma.op.m.bill_none'),
                ],
              ] as Row[])
            : []),
          ...(run
            ? ([
                ['pay', 'users', t('ma.op.m.pay'), t('ma.op.m.pay_x')],
                ['adv', 'wallet', t('ma.op.m.adv'), t('ma.op.m.adv_x')],
              ] as Row[])
            : []),
          ...(edit || run
            ? [['tax', 'landmark', t('ma.op.m.tax'), t('ma.op.m.tax_x')] as Row]
            : []),
          ...(access.can('bonus')
            ? [['bon', 'gift', t('ma.op.m.bon'), t('ma.op.m.bon_x')] as Row]
            : []),
          ...(edit
            ? ([
                ['own-', 'user', t('ma.op.m.own_out'), t('ma.op.m.own_out_x')],
                ['loan-', 'repeat', t('ma.op.m.loan_out'), t('ma.op.m.loan_out_x')],
              ] as Row[])
            : []),
        ];
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t(dir === 'in' ? 'ma.op.what_in' : 'ma.op.what_out')}
      footer={<CloseFooter onClose={onClose} />}
    >
      <div data-ma-choice={dir}>
        {rows.map(([key, icon, title, hint]) => (
          <GoRow
            key={key}
            attr={key}
            icon={icon}
            color={dir === 'in' ? 'green' : 'red'}
            title={title}
            hint={hint}
            onClick={() => {
              onClose();
              onPick(key);
            }}
          />
        ))}
      </div>
    </Modal>
  );
}

const PICK_TEXTS = {
  fee: ['ma.pick.fee', 'ma.pick.fee_sub', 'ma.pick.fee_none'],
  svc: ['ma.pick.svc', 'ma.pick.svc_sub', 'ma.pick.svc_none'],
  bill: ['ma.pick.bill', 'ma.pick.bill_sub', 'ma.pick.bill_none'],
  bon: ['ma.pick.bon', 'ma.pick.bon_sub', 'ma.pick.bon_none'],
} as const;
const norm = (s: string) => s.toLowerCase().replaceAll('ё', 'е');

/** Кто, за что, какой счёт, кому: нажали на строку — открылась её форма. */
export function PickDialog({
  what,
  open,
  onClose,
  onPick,
}: {
  what: FirmPickWhat;
  open: boolean;
  onClose: () => void;
  onPick: (row: FirmPick) => void;
}) {
  const t = useT();
  const query = useQuery({ ...firmPickQuery(what), enabled: open });
  const [q, setQ] = useState('');
  const [title, sub, none] = PICK_TEXTS[what];
  const hint = (x: FirmPick) =>
    x.kind === 'fee'
      ? t(x.sum > 0 ? 'ma.pick.fee_debt' : 'ma.pick.fee_ok')
      : x.kind === 'svc'
        ? t('ma.pick.svc_x', { name: x.sub })
        : x.kind === 'proj'
          ? t('ma.pick.proj_x', { name: x.sub })
          : x.kind === 'bill'
            ? x.due
              ? t('ma.pick.bill_x', { category: x.sub, date: formatDateRu(x.due) })
              : x.sub
            : '';
  const items = query.data ?? [];
  const shown = items.filter((x) => norm(`${x.title} ${x.sub}`).includes(norm(q.trim())));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t(title)}
      sub={t(sub)}
      footer={<CloseFooter onClose={onClose} />}
    >
      {!query.data ? (
        <WindowState error={query.error} />
      ) : (
        <div data-ma-pick={what} className="flex min-w-0 flex-col gap-2.5">
          {items.length > 8 ? (
            <input
              type="search"
              data-ma-find=""
              className={inputClass()}
              placeholder={t('ma.pick.find')}
              aria-label={t('ma.pick.find')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          ) : null}
          <div>
            {shown.map((x) => (
              <GoRow
                key={`${x.kind}:${x.id}`}
                attr={x.id}
                title={x.title}
                hint={hint(x)}
                sum={formatSomWithUnit(x.sum)}
                onClick={() => {
                  onClose();
                  onPick(x);
                }}
              />
            ))}
            {shown.length ? null : (
              <span className="text-faint">{t(items.length ? 'ma.list.empty' : none)}</span>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Одна операция без своей карточки (уплата налога): что, когда и с какого счёта (прототип maListDlg). */
export function OpInfoDialog({
  op,
  open,
  onClose,
}: {
  op: FirmOp;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <ListDialog
      title={op.title}
      sub={`${formatDateRu(op.date)} · ${op.account}`}
      open={open}
      onClose={onClose}
    >
      <Box>
        <TotalLine label={op.group} value={formatSomWithUnit(Math.abs(op.sum))} />
      </Box>
    </ListDialog>
  );
}

/** Окно-список: «Денег у фирмы», «Деньги клиентов на налоги». */
export function ListDialog({
  title,
  sub,
  open,
  onClose,
  children,
}: {
  title: string;
  sub?: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="mid"
      title={title}
      sub={sub}
      footer={
        <button type="button" className={`${buttonClass('cta')} ml-auto`} onClick={onClose}>
          <Icon name="check" size="sm" />
          {t('ma.done')}
        </button>
      }
    >
      {children}
    </Modal>
  );
}
