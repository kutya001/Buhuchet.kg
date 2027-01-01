import {
  addPayAbsence,
  addPayPremium,
  approvePaySheet,
  cancelPayFix,
  cancelPayOut,
  cancelPayrollTax,
  cancelWithhold,
  createPayList,
  createPaySheet,
  deletePayAbsence,
  deletePayList,
  deletePayPremium,
  deletePaySheet,
  dismissPayPerson,
  editPayList,
  editPaySheet,
  extendInternship,
  markTimesheet,
  payPayList,
  payPayrollTax,
  recalcPaySheet,
  savePayDay,
  savePayOpening,
  savePayTerms,
  savePayWorker,
  setSickAmounts,
  startPayFix,
  withholdOverpaid,
  type PayPremiumInput,
} from '@buhuchet/db';
import {
  PayAbsenceCreate,
  PayCreated,
  PayDaySave,
  PayDismiss,
  PayFixStart,
  PayInternExtend,
  PayListCreate,
  PayListPay,
  PayListUpdate,
  PayMonthParam,
  PayOpeningSave,
  PayPremiumCreate,
  PayReason,
  PaySaved,
  PaySheetApprove,
  PaySheetCreate,
  PaySheetUpdate,
  PaySickSave,
  PayTaxPay,
  PayTermsSave,
  PayTermsSaved,
  PayTimesheetSave,
  PayVersion,
  PayWithhold,
  PayWorkerSave,
  PayWorkerUpdate,
} from '@buhuchet/shared';
import { payMethod, type PayMethod } from './common';
import { noticeSlips } from './notices';
import { IdParam } from './read';

/*
 * Запись зарплаты: всё — с правом «Рассчитывать зарплату». Закрытый месяц, устаревшая версия, повтор с тем же
 * ключом, история — в слое данных (`packages/db/src/mgmt/payroll`).
 */

const ok = { ok: true } as const;

const sheets: readonly PayMethod[] = [
  payMethod({
    method: 'post',
    path: '/sheets',
    summary: 'Создать документ начисления: месяц — самый ранний без документа или выбранный',
    right: 'run',
    body: PaySheetCreate,
    out: PayCreated,
    created: true,
    run: (tx, req, { body }) => createPaySheet(tx, req, body.month),
  }),
  payMethod({
    method: 'put',
    path: '/sheets/{id}',
    summary: 'Месяц, дата и настройка документа',
    right: 'run',
    params: IdParam,
    body: PaySheetUpdate,
    out: PaySaved,
    run: async (tx, req, { params, body: { version, ...edit } }) => {
      await editPaySheet(tx, req, params.id, version, edit);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/sheets/{id}/recalculate',
    summary: '«Пересчитать»',
    right: 'run',
    params: IdParam,
    out: PaySaved,
    run: async (tx, req, { params }) => {
      await recalcPaySheet(tx, req, params.id);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/sheets/{id}/approve',
    summary: '«Утвердить» или «Записать исправление»: только показанные суммы',
    right: 'run',
    params: IdParam,
    body: PaySheetApprove,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await noticeSlips(tx, req, await approvePaySheet(tx, req, params.id, body));
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/sheets/{id}/fix',
    summary: '«Исправить» утверждённый документ',
    right: 'run',
    params: IdParam,
    body: PayFixStart,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await startPayFix(tx, req, params.id, body.version, body.reason);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/sheets/{id}/fix/cancel',
    summary: '«Отменить исправление»',
    right: 'run',
    params: IdParam,
    body: PayVersion,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await cancelPayFix(tx, req, params.id, body.version);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/sheets/{id}/delete',
    summary: 'Удалить черновик документа',
    right: 'run',
    params: IdParam,
    body: PayVersion,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await deletePaySheet(tx, req, params.id, body.version);
      return ok;
    },
  }),
];

const payouts: readonly PayMethod[] = [
  payMethod({
    method: 'post',
    path: '/lists',
    summary: 'Создать ведомость: зарплата за самый ранний невыплаченный месяц, иначе аванс',
    right: 'run',
    body: PayListCreate,
    out: PayCreated,
    created: true,
    run: (tx, req, { body }) => createPayList(tx, req, req.t, body),
  }),
  payMethod({
    method: 'put',
    path: '/lists/{id}',
    summary: 'Изменить ведомость: вид, месяц, счёт, дата, доля, строки',
    right: 'run',
    params: IdParam,
    body: PayListUpdate,
    out: PaySaved,
    run: async (tx, req, { params, body: { version, ...edit } }) => {
      await editPayList(tx, req, req.t, params.id, version, edit);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/lists/{id}/pay',
    summary: '«Выплатить»: каждому сотруднику — своя операция',
    right: 'run',
    params: IdParam,
    body: PayListPay,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await payPayList(tx, req, req.t, params.id, body);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/lists/{id}/delete',
    summary: 'Удалить ведомость без выплат',
    right: 'run',
    params: IdParam,
    body: PayVersion,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await deletePayList(tx, req, params.id, body.version);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/outs/{id}/cancel',
    summary: '«Отменить выплату» одного сотрудника',
    right: 'run',
    params: IdParam,
    body: PayReason,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await cancelPayOut(tx, req, params.id, body.reason);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/taxes',
    summary: 'Записать уплату взносов или подоходного налога',
    right: 'run',
    body: PayTaxPay,
    out: PayCreated,
    created: true,
    run: (tx, req, { body }) => payPayrollTax(tx, req, req.t, body),
  }),
  payMethod({
    method: 'post',
    path: '/taxes/{id}/cancel',
    summary: 'Отменить уплату налога или взносов',
    right: 'run',
    params: IdParam,
    body: PayReason,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await cancelPayrollTax(tx, req, params.id, body.reason);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/withholdings',
    summary: '«Удержать лишнее»: до 20 % суммы на руки, по причинам закона (ТК ст. 96)',
    right: 'run',
    body: PayWithhold,
    out: PayCreated,
    created: true,
    run: (tx, req, { body }) => withholdOverpaid(tx, req, body),
  }),
  payMethod({
    method: 'post',
    path: '/withholdings/{id}/cancel',
    summary: 'Отменить удержание, пока месяц открыт',
    right: 'run',
    params: IdParam,
    out: PaySaved,
    run: async (tx, req, { params }) => {
      await cancelWithhold(tx, req, params.id);
      return ok;
    },
  }),
];

const people: readonly PayMethod[] = [
  payMethod({
    method: 'post',
    path: '/workers',
    summary: 'Новый работник без входа',
    right: 'run',
    body: PayWorkerSave,
    out: PayCreated,
    created: true,
    run: (tx, req, { body }) => savePayWorker(tx, req, null, body),
  }),
  payMethod({
    method: 'put',
    path: '/workers/{id}',
    summary: 'Имя и реквизиты работника без входа',
    right: 'run',
    params: IdParam,
    body: PayWorkerUpdate,
    out: PayCreated,
    run: (tx, req, { params, body: { version, ...input } }) =>
      savePayWorker(tx, req, { id: params.id, version }, input),
  }),
  payMethod({
    method: 'put',
    path: '/people/{id}/terms',
    summary: 'Условия оплаты с даты или «Принять на работу»',
    right: 'run',
    params: IdParam,
    body: PayTermsSave,
    out: PayTermsSaved,
    run: (tx, req, { params, body }) => savePayTerms(tx, req, params.id, body),
  }),
  payMethod({
    method: 'post',
    path: '/people/{id}/internship',
    summary: '«Продлить стажировку»',
    right: 'run',
    params: IdParam,
    body: PayInternExtend,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await extendInternship(tx, req, params.id, body.until, body.seen);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/people/{id}/dismissal',
    summary: '«Уволить»: последний день и компенсация отпуска',
    right: 'run',
    params: IdParam,
    body: PayDismiss,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await dismissPayPerson(tx, req, params.id, body);
      return ok;
    },
  }),
  payMethod({
    method: 'put',
    path: '/people/{id}/opening',
    summary: 'Остаток отпуска и средний заработок или начисленное с начала года',
    right: 'run',
    params: IdParam,
    body: PayOpeningSave,
    out: PaySaved,
    run: async (tx, req, { params, body: { version, ...input } }) => {
      await savePayOpening(tx, req, params.id, version, input);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/premiums',
    summary: 'Премия или корректировка суммы',
    right: 'run',
    body: PayPremiumCreate,
    out: PayCreated,
    created: true,
    run: (tx, req, { body }) => addPayPremium(tx, req, body as PayPremiumInput),
  }),
  payMethod({
    method: 'post',
    path: '/premiums/{id}/delete',
    summary: 'Удалить премию или корректировку',
    right: 'run',
    params: IdParam,
    body: PayReason,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await deletePayPremium(tx, req, params.id, body.reason);
      return ok;
    },
  }),
  payMethod({
    method: 'post',
    path: '/absences',
    summary: 'Отпуск, больничный, без содержания',
    right: 'run',
    body: PayAbsenceCreate,
    out: PayCreated,
    created: true,
    run: (tx, req, { body: { sickAmount, ...input } }) =>
      addPayAbsence(tx, req, { ...input, amount: sickAmount }),
  }),
  payMethod({
    method: 'post',
    path: '/absences/{id}/delete',
    summary: 'Удалить отсутствие',
    right: 'run',
    params: IdParam,
    body: PayReason,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await deletePayAbsence(tx, req, params.id, body.reason);
      return ok;
    },
  }),
  payMethod({
    method: 'put',
    path: '/sick-amounts',
    summary: 'Суммы больничных, отмеченных в табеле',
    right: 'run',
    body: PaySickSave,
    out: PaySaved,
    run: async (tx, req, { body }) => {
      await setSickAmounts(tx, req, body.items);
      return ok;
    },
  }),
  payMethod({
    method: 'put',
    path: '/timesheets/{month}',
    summary: 'Отметки табеля: часы, отпуск, больничный, без содержания, по графику',
    right: 'run',
    params: PayMonthParam,
    body: PayTimesheetSave,
    out: PaySaved,
    run: async (tx, req, { params, body }) => {
      await markTimesheet(tx, req, params.month, body.marks);
      return ok;
    },
  }),
  payMethod({
    method: 'put',
    path: '/pay-day',
    summary: 'День выплаты зарплаты',
    right: 'run',
    body: PayDaySave,
    out: PaySaved,
    run: async (tx, req, { body }) => {
      await savePayDay(tx, body.payDay, req.today);
      return ok;
    },
  }),
];

export const writeMethods: readonly PayMethod[] = [...sheets, ...payouts, ...people];
