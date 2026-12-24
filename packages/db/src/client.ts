import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DbHandle {
  db: Db;
  /**
   * Сырой клиент postgres.js — только для служебных запросов (миграции, тесты): запросы шаблоном
   * `sql`…`` и `reserve()` защита `onePerConnection` не покрывает.
   */
  sql: postgres.Sql;
  close(): Promise<void>;
}

export interface DbOptions {
  max?: number;
  applicationName?: string;
  /**
   * Через сколько секунд простоя соединение закрывается (по умолчанию не закрывается): для
   * соединений, которые нужны не всё время, — следующий запрос откроет его заново.
   */
  idleTimeoutSeconds?: number;
  /**
   * Корневой сертификат сервера (PEM): соединение проверяет сертификат и имя сервера, как
   * sslmode=verify-full, и это главнее sslmode в адресе. Без него — как в адресе (обычно require:
   * шифрование без проверки сертификата).
   */
  caCert?: string | undefined;
  /**
   * Сообщения сервера (`RAISE NOTICE`, предупреждения): по умолчанию не выводятся; миграции печатают
   * итоги переносов данных в журнал стенда и выпуска (п. К-19).
   */
  onNotice?: ((notice: postgres.Notice) => void) | undefined;
}

/** Настройка запроса postgres.js, которой нет в его типах: зовётся при отправке, `false` — соединение занято. */
type ExecuteHook = { onexecute?: (connection: unknown) => unknown };

/**
 * Не больше одного запроса без ответа на соединение (вне транзакций). Когда свободных соединений нет,
 * postgres.js дописывает следующий запрос вслед за запросом без параметров, не дождавшись ответа. Пул
 * Supabase (Supavisor) в режиме транзакций после первого ответа отдаёт соединение базы другому, и второй
 * запрос не получает ответа никогда: главная страница висела до 300 с (24.12.2026, docs/decisions.md
 * п. О-109). Своё значение `onexecute` ставит сам postgres.js, открывая транзакцию, — его не трогаем;
 * внутри транзакции соединение базы закреплено, там дописывать можно.
 */
function onePerConnection(sql: postgres.Sql): void {
  const send = sql.unsafe as (query: string, args?: unknown[], options?: ExecuteHook) => unknown;
  const guarded: typeof send = (query, args = [], options = {}) => {
    // На таком параметре postgres.js отвечает ошибкой, но соединение оставляет открытым для дописывания.
    if (args.includes(undefined)) throw new Error('Запрос к базе с параметром undefined');
    return send(query, args, { ...options, onexecute: options.onexecute ?? (() => false) });
  };
  sql.unsafe = guarded as typeof sql.unsafe;
}

/**
 * Подключение к PostgreSQL. `prepare: false` — для пула Supabase (Supavisor) в режиме транзакций;
 * на обычном PostgreSQL это тоже работает.
 */
export function createDb(url: string, options: DbOptions = {}): DbHandle {
  const sql = postgres(url, {
    max: options.max ?? 5,
    prepare: false,
    ...(options.idleTimeoutSeconds ? { idle_timeout: options.idleTimeoutSeconds } : {}),
    ...(options.caCert ? { ssl: { ca: options.caCert, rejectUnauthorized: true } } : {}),
    onnotice: options.onNotice ?? (() => {}),
    connection: { application_name: options.applicationName ?? 'buhuchet' },
  });
  onePerConnection(sql);
  return {
    db: drizzle(sql, { schema }),
    sql,
    close: () => sql.end({ timeout: 5 }),
  };
}
