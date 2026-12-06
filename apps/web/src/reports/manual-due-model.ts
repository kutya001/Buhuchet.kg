/**
 * Срок разового отчёта в окне «Новый отчёт вручную» (аудит 06.12, Н-15): ответ сервера о сроке
 * подставляется, только если он на последний запрос и срок после запроса не меняли руками — иначе
 * медленный прежний ответ тихо затирал вписанный срок.
 */
export interface DueGuard {
  /** Новый запрос срока: его номер. */
  start(): number;
  /** Срок вписали руками: ответы на уже отправленные запросы не подставляются, новые — тоже. */
  touch(): void;
  /** Сменили вид отчёта: срок снова считается с сервера. */
  reset(): void;
  /** Подставить ли ответ на запрос `ticket`. */
  accept(ticket: number): boolean;
}

export function dueGuard(): DueGuard {
  let last = 0;
  let touched = false;
  return {
    start: () => ++last,
    touch: () => {
      touched = true;
      last++;
    },
    reset: () => {
      touched = false;
    },
    accept: (ticket) => !touched && ticket === last,
  };
}
