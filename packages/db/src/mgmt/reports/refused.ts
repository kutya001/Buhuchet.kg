import type { MgmtPlanRefusal } from '@buhuchet/domain';

/** Отказ правил календаря и плана: причина, код ответа и поле окна. */
export class MgmtPlanRefusedError extends Error {
  constructor(
    readonly reason: MgmtPlanRefusal,
    readonly status: 400 | 409,
    readonly field?: string,
  ) {
    super(`mgmt_plan_${reason}`);
    this.name = 'MgmtPlanRefusedError';
  }
}
