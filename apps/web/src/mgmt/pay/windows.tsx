'use client';

import type { YearMonth } from '@buhuchet/domain';
import { useRouter } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { tabHref } from '../../shell/modules';

/** Заглушка до слияния с потоком «Зарплата»: открывает вкладку. */
export function usePayWindows(): {
  sheet: (month: YearMonth) => void;
  payOut: (month: YearMonth) => void;
  payTax: (o: { tax: 'soc' | 'tax'; month: YearMonth; left: number }) => void;
  over: (o: { personId: string; month: YearMonth }) => void;
  dialogs: ReactNode;
} {
  const router = useRouter();
  return useMemo(() => {
    const go = () => router.push(tabHref('ma', 'pay'));
    return { sheet: go, payOut: go, payTax: go, over: go, dialogs: null };
  }, [router]);
}
