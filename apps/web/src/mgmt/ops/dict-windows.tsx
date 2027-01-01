'use client';

import {
  FIRM_CATEGORY_NAME_MAX,
  FIRM_NAME_MAX,
  FIRM_NOTE_MAX,
  formatDateRu,
  formatSom,
  formatSomWithUnit,
  monthLabel,
} from '@buhuchet/domain';
import { isRecordChanged, type FirmSupplierCard } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  FormGrid,
  Icon,
  iconButtonClass,
  KeyValues,
  MiniTable,
  Modal,
  Note,
  Plate,
  Plates,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { OpHistoryFold } from '../../finance/op-window-parts';
import { useT } from '../../l10n/provider';
import {
  createCategory,
  createSupplier,
  editCategory,
  editSupplier,
  firmSupplierQuery,
  useMgmtRefresh,
  type CategoryListRow,
} from '../money-data';
import { ExpenseStatusPill } from './expense-windows';
import {
  firmHistoryItems,
  FirmFormModal,
  TextField,
  useFirmFail,
  WindowState,
  type FieldErrors,
} from './parts';
import type { MoneyWindows } from './windows';

/* Поставщик и статья расходов (прототип v229 maSupDlg, maSupCard, maCatDlg). */

/** Поля поставщика для окна «Изменить». */
export type SupplierDraft = Pick<
  FirmSupplierCard,
  'id' | 'version' | 'name' | 'inn' | 'phone' | 'requisites' | 'note'
>;

export function SupplierDialog({
  supplier,
  open,
  onClose,
}: {
  supplier?: SupplierDraft;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const id = useId();
  const [st, setSt] = useState({
    name: supplier?.name ?? '',
    inn: supplier?.inn ?? '',
    phone: supplier?.phone ?? '',
    requisites: supplier?.requisites ?? '',
    note: supplier?.note ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors<'name' | 'inn'>>({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [changed, setChanged] = useState(false);
  const fail = useFirmFail({ firm_supplier_exists: 'name' } as const, setErrors);
  const set = (patch: Partial<typeof st>) => {
    setSt((s) => ({ ...s, ...patch }));
    setDirty(true);
    setErrors({});
  };
  const save = async () => {
    const found: FieldErrors<'name' | 'inn'> = {};
    if (!st.name.trim()) found.name = t('ma.sup.name_bad');
    if (st.inn.trim() && !/^\d{14}$/.test(st.inn.trim())) found.inn = t('ma.sup.inn_bad');
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    const res = await (supplier
      ? editSupplier(supplier.id, { ...st, version: supplier.version })
      : createSupplier(st));
    setBusy(false);
    if (!res.ok) {
      if (isRecordChanged(res.error)) return setChanged(true);
      return fail(res.error);
    }
    refresh();
    onClose();
    toast(t('ma.sup.saved'), { icon: 'check' });
  };
  return (
    <FirmFormModal
      title={t(supplier ? 'ma.sup.edit' : 'ma.sup.new')}
      sub={t('ma.sup.form_sub')}
      open={open}
      onClose={onClose}
      ok={t('btn.save')}
      busy={busy || changed}
      dirty={dirty}
      onOk={save}
    >
      {changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={() => {
            refresh();
            onClose();
          }}
        />
      ) : null}
      <FormGrid>
        <TextField
          id={id}
          name="name"
          label={t('ma.sup.name')}
          value={st.name}
          required
          full
          maxLength={FIRM_NAME_MAX}
          error={errors.name}
          onChange={(name) => set({ name })}
        />
        <TextField
          id={id}
          name="inn"
          label={t('ma.sup.inn')}
          value={st.inn}
          maxLength={14}
          error={errors.inn}
          onChange={(inn) => set({ inn })}
        />
        <TextField
          id={id}
          name="phone"
          type="tel"
          label={t('ma.sup.phone')}
          value={st.phone}
          maxLength={60}
          onChange={(phone) => set({ phone })}
        />
        <TextField
          id={id}
          name="requisites"
          label={t('ma.sup.rq')}
          value={st.requisites}
          full
          maxLength={FIRM_NOTE_MAX}
          onChange={(requisites) => set({ requisites })}
        />
        <TextField
          id={id}
          name="note"
          label={t('ma.f.note')}
          value={st.note}
          full
          maxLength={FIRM_NOTE_MAX}
          onChange={(note) => set({ note })}
        />
      </FormGrid>
    </FirmFormModal>
  );
}

export function SupplierCardDialog({
  id,
  open,
  onClose,
  windows,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
  windows: MoneyWindows;
}) {
  const t = useT();
  const toast = useToast();
  const query = useQuery(firmSupplierQuery(id));
  const s = query.data;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={s?.name ?? t('ma.exp.supplier')}
      sub={t('ma.sup.card_sub')}
      footer={
        <>
          {s?.canEdit ? (
            <>
              <button
                type="button"
                data-ma-edit=""
                className={buttonClass()}
                onClick={() => windows.editSupplier(s)}
              >
                {t('ma.edit')}
              </button>
              <button
                type="button"
                data-ma-bill=""
                className={buttonClass()}
                onClick={() => windows.expense({ supplierId: s.id, unpaid: true })}
              >
                {t('ma.sup.bill')}
              </button>
            </>
          ) : null}
          <div className="flex-1" />
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('ma.done')}
          </button>
        </>
      }
    >
      {!s ? (
        <WindowState error={query.error} />
      ) : (
        <div data-ma-supplier={id} className="flex min-w-0 flex-col gap-3.5">
          <Plates shown static>
            <Plate
              id="debt"
              icon="hourglass"
              color="orange"
              label={t('ma.sup.pl.debt')}
              value={formatSom(s.debt)}
              unit={t('report.plate.som')}
            />
            <Plate
              id="over"
              icon="alert"
              color={s.overdue ? 'red' : 'green'}
              label={t('ma.sup.pl.over')}
              value={formatSom(s.overdue)}
              unit={t('report.plate.som')}
            />
            <Plate
              id="advance"
              icon="wallet"
              color="blue"
              label={t('ma.sup.pl.adv')}
              value={formatSom(s.advance)}
              unit={t('report.plate.som')}
            />
          </Plates>
          {s.client ? (
            <Note tone="info">
              {s.client.debt === null
                ? t('ma.sup.client', { name: s.client.name })
                : t('ma.sup.client_debt', {
                    name: s.client.name,
                    amount: formatSomWithUnit(s.client.debt),
                  })}
            </Note>
          ) : null}
          <Box>
            <KeyValues
              items={[
                { id: 'inn', label: t('ma.sup.inn'), value: s.inn || '—', mono: true },
                { id: 'phone', label: t('ma.sup.phone'), value: s.phone || '—' },
                {
                  id: 'rq',
                  label: t('ma.sup.rq'),
                  value: s.requisites ? (
                    <span className="inline-flex items-center gap-1.5">
                      {s.requisites}
                      <button
                        type="button"
                        data-ma-copy=""
                        aria-label={t('ma.sup.rq_copy')}
                        className={iconButtonClass('sm')}
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(s.requisites)
                            .then(() => toast(t('ma.sup.rq_copied'), { icon: 'copy' }))
                        }
                      >
                        <Icon name="copy" size="sm" />
                      </button>
                    </span>
                  ) : (
                    '—'
                  ),
                },
                { id: 'note', label: t('ma.f.note'), value: s.note || '—' },
              ]}
            />
          </Box>
          <Box title={t('ma.sup.bills')}>
            <MiniTable
              label={t('ma.sup.bills')}
              empty={t('ma.sup.bills_none')}
              onOpen={(key) => windows.expenseCard(key)}
              columns={[
                { key: 'month', label: t('ma.sup.b.month') },
                { key: 'cat', label: t('ma.sup.b.cat') },
                { key: 'pay', label: t('ma.sup.b.pay') },
                { key: 'due', label: t('ma.sup.b.due') },
                { key: 'sum', label: t('ma.sup.b.sum'), numeric: true },
                { key: 'left', label: t('ma.sup.b.left'), numeric: true },
              ]}
              rows={s.expenses.map((e) => ({
                key: e.id,
                cells: {
                  month: monthLabel(e.month),
                  cat: e.category,
                  pay: (
                    <ExpenseStatusPill t={t} size="sm" status={e.overdue ? 'overdue' : e.status} />
                  ),
                  due: e.dueOn ? formatDateRu(e.dueOn) : '—',
                  sum: formatSom(e.amount),
                  left: formatSom(e.left),
                },
              }))}
            />
          </Box>
          <OpHistoryFold
            t={t}
            items={firmHistoryItems(t, s.history)}
            created={{ name: s.audit.createdBy, at: s.audit.createdAt }}
            updated={{ name: s.audit.updatedBy, at: s.audit.updatedAt }}
          />
        </div>
      )}
    </Modal>
  );
}

/** «Новая статья расходов» и «Переименовать статью». */
export function CategoryDialog({
  category,
  open,
  onClose,
}: {
  category?: CategoryListRow;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const refresh = useMgmtRefresh();
  const id = useId();
  const [name, setName] = useState(category?.name ?? '');
  const [errors, setErrors] = useState<FieldErrors<'name'>>({});
  const [busy, setBusy] = useState(false);
  const fail = useFirmFail({ firm_category_exists: 'name' } as const, setErrors);
  const save = async () => {
    if (!name.trim()) return setErrors({ name: t('ma.sup.name_bad') });
    setBusy(true);
    const res = await (category
      ? editCategory(category.id, { version: category.version, name: name.trim() })
      : createCategory(name.trim()));
    setBusy(false);
    if (!res.ok) return fail(res.error);
    refresh();
    onClose();
    toast(t('ma.cat.saved'), { icon: 'check' });
  };
  return (
    <FirmFormModal
      title={t(category ? 'ma.cat.rename_title' : 'ma.cat.new')}
      size="narrow"
      open={open}
      onClose={onClose}
      ok={t('btn.save')}
      busy={busy}
      onOk={save}
    >
      <FormGrid>
        <TextField
          id={id}
          name="name"
          label={t('ma.sup.name')}
          value={name}
          required
          full
          maxLength={FIRM_CATEGORY_NAME_MAX}
          error={errors.name}
          onChange={(v) => {
            setName(v);
            setErrors({});
          }}
        />
      </FormGrid>
    </FirmFormModal>
  );
}
