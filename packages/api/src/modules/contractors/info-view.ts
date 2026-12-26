import { infoOf, type ContractorRecord } from '@buhuchet/db';
import type { ContractorInfo } from '@buhuchet/domain';

/** Сведения «Действует с» из карточки, прочитанной для ответа. */
export const recordInfo = (r: ContractorRecord): ContractorInfo =>
  infoOf({
    formCode: r.form.code,
    regimeCode: r.regime?.code ?? null,
    regime2Code: r.regime2?.code ?? null,
    taxOfficeCode: r.taxOffice?.code ?? null,
    bizSize: r.bizSize,
    benefits: r.benefits,
  });
