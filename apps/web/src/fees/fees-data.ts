'use client';

import {
  ContractorFees,
  FeeImpactResult,
  FeeOffSaved,
  FeePaymentForm,
  FeeReminder,
  type FeeImpactRequest,
  type FeeOffRequest,
  type FeeOwnRequest,
  type FeePaymentRequest,
  type TariffDeleteRequest,
  type TariffEditRequest,
  type TariffRequest,
} from '@buhuchet/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { useMoneyRefresh } from '../money/tax-data';

/**
 * Данные платы за обслуживание (задача 2.21): вкладка «Обслуживание» карточки контрагента, окна «Новая
 * ставка», «Принять оплату за обслуживание» и «Напомнить в WhatsApp». После ставки, оплаты и
 * напоминания перечитываются вкладка, карточка (история, «Долг за обслуживание»), список контрагентов
 * (плашка «Должники», столбец долга), деньги и файлы.
 */

/** Вкладка «Обслуживание». */
export const contractorFeesQuery = (id: string) =>
  queryOptions({
    queryKey: ['fees', 'contractor', id],
    queryFn: async () => {
      const res = await api.api.contractors[':id'].fees.$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return ContractorFees.parse(await res.json());
    },
  });

/** Окно «Принять оплату за обслуживание»: неоплаченные месяцы и распределение по умолчанию. */
export const feePaymentFormQuery = (id: string) =>
  queryOptions({
    queryKey: ['fees', 'payment-form', id],
    queryFn: async () => {
      const res = await api.api.contractors[':id']['fee-payment-form'].$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return FeePaymentForm.parse(await res.json());
    },
    staleTime: 0,
  });

/** Окно «Напомнить в WhatsApp» о долге за обслуживание. */
export const feeReminderQuery = (id: string) =>
  queryOptions({
    queryKey: ['fees', 'reminder', id],
    queryFn: async () => {
      const res = await api.api.contractors[':id']['fee-reminder'].$get({ param: { id } });
      if (!res.ok) throw await apiFailure(res);
      return FeeReminder.parse(await res.json());
    },
    staleTime: 0,
  });

/**
 * «Что изменится» (доработки 10.12.2026, блок 2, пункт 2; блок 3): расчёт сервера по правке окна. Ключ —
 * сама правка; данные контрагента меняются — после сохранения перечитывается весь ключ `fees`.
 */
export const feeImpactQuery = (id: string, json: FeeImpactRequest) =>
  queryOptions({
    queryKey: ['fees', 'impact', id, JSON.stringify(json)],
    queryFn: async () => {
      const res = await api.api.contractors[':id']['fee-impact'].$post({ param: { id }, json });
      if (!res.ok) throw await apiFailure(res);
      return FeeImpactResult.parse(await res.json());
    },
    staleTime: 0,
    retry: false,
  });

/**
 * Окно «Без обслуживания в этом месяце» до «Сохранить» (доработки 10.12.2026, блок 3, пункт 1): сколько
 * отчётов получат «Не требуется» и задач отменится — сервер считает, ничего не записывая.
 */
export const feeOffPreviewQuery = (id: string, months: FeeOffRequest['months']) =>
  queryOptions({
    queryKey: ['fees', 'off-preview', id, JSON.stringify(months)],
    queryFn: async () => {
      // С «удалить» (доработки 11.12.2026, П3): `deleted` — сколько отчётов без движения можно удалить
      // галочкой, `notRequired` — остальные; без галочки «Не требуется» получат и те, и другие.
      const res = await api.api.contractors[':id']['fee-off'].$post({
        param: { id },
        json: { months, preview: true, reports: true, drop: true },
      });
      if (!res.ok) throw await apiFailure(res);
      return FeeOffSaved.parse(await res.json());
    },
    staleTime: 0,
    retry: false,
  });

/** Перечитать всё, что меняет плата за обслуживание. */
export function useFeesRefresh() {
  const client = useQueryClient();
  const money = useMoneyRefresh();
  return useCallback(() => {
    money();
    void client.invalidateQueries({ queryKey: ['fees'] });
  }, [client, money]);
}

/**
 * «Сохранить» в окне ставки: новая ставка или правка ставки этого месяца; ответ — изменилось ли что-то и
 * на сколько изменился долг.
 */
export function addTariff(id: string, json: TariffRequest) {
  return callApi(() => api.api.contractors[':id'].tariffs.$post({ param: { id }, json }));
}

/** «Сохранить» в окне «Изменить ставку» (прототип v86): ответ — изменилось ли что-то и долг. */
export function editTariff(id: string, tariffId: string, json: TariffEditRequest) {
  return callApi(() =>
    api.api.contractors[':id'].tariffs[':tariffId'].$put({ param: { id, tariffId }, json }),
  );
}

/** «Удалить ставку», которая ещё не начала действовать. */
export function deleteTariff(id: string, tariffId: string, json: TariffDeleteRequest) {
  return callApi(() =>
    api.api.contractors[':id'].tariffs[':tariffId'].delete.$post({ param: { id, tariffId }, json }),
  );
}

/** «Сохранить» в окнах «Без обслуживания…» и «Месяцы без обслуживания» (блок 3, пункт 1). */
export function markFeeOff(id: string, json: FeeOffRequest) {
  return callApi(() => api.api.contractors[':id']['fee-off'].$post({ param: { id }, json }));
}

/** «Сохранить» в окнах «Своя сумма за этот месяц» и «Вернуть сумму по ставке» (блок 3, пункт 2). */
export function markFeeOwn(id: string, json: FeeOwnRequest) {
  return callApi(() => api.api.contractors[':id']['fee-own'].$post({ param: { id }, json }));
}

/** «Принять оплату»: файлы окно загружает к оплате после ответа. */
export function createFeePayment(id: string, json: FeePaymentRequest) {
  return callApi(() => api.api.contractors[':id']['fee-payments'].$post({ param: { id }, json }));
}

/** «Открыть WhatsApp»: нажатие пишется в историю контрагента. */
export function logFeeReminder(id: string) {
  return callApi(() => api.api.contractors[':id']['fee-reminder'].$post({ param: { id } }));
}
