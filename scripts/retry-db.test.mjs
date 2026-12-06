import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isConnectionFailure, runWithRetry } from './retry-db.mjs';

// Выводы упавших запусков «Migrate test» 05.12 (аудит 06.12, Н-71).
const CHECKOUT =
  'PostgresError: (ECHECKOUTTIMEOUT) unable to check out connection from the pool after 15000ms in Session mode';
const CLOSED =
  'Наполнение не удалось:\n{ "message": "write CONNECTION_CLOSED aws-0-x.pooler.supabase.com:5432", "code": "CONNECTION_CLOSED" }';

test('сбой соединения с пулом — да; ошибка миграции и неверный пароль — нет', () => {
  assert.equal(isConnectionFailure(CHECKOUT), true);
  assert.equal(isConnectionFailure(CLOSED), true);
  assert.equal(isConnectionFailure('Error: read ECONNRESET'), true);
  assert.equal(isConnectionFailure('FATAL: sorry, too many clients already'), true);
  assert.equal(isConnectionFailure('PostgresError: syntax error at or near "selec"'), false);
  assert.equal(
    isConnectionFailure('Пароль роли «buhuchet_web» в DATABASE_URL не подходит к базе'),
    false,
  );
  // Неверный пароль не повторяется, даже если рядом есть слова о соединении.
  assert.equal(
    isConnectionFailure('password authentication failed for user "postgres"\nCONNECTION_CLOSED'),
    false,
  );
  assert.equal(isConnectionFailure(undefined), false);
  // Ответы пула про вход и блокировку — тоже не повторяются: повтор только добавит неудачных попыток.
  assert.equal(isConnectionFailure('(ENOTFOUND) tenant/user postgres.abc not found'), false);
  assert.equal(isConnectionFailure('Tenant or user not found'), false);
  assert.equal(isConnectionFailure('(ECIRCUITBREAKER) too many authentication errors'), false);
});

/** Подставной запуск: коды и выводы по очереди. */
function fake(results) {
  const calls = [];
  return {
    calls,
    run: async (cmd, args) => {
      calls.push([cmd, ...args].join(' '));
      return results[calls.length - 1];
    },
  };
}

test('сбой соединения — пауза и повтор; вторая попытка прошла — код 0', async () => {
  const f = fake([
    { code: 1, output: CHECKOUT },
    { code: 0, output: 'Миграции применены' },
  ]);
  const slept = [];
  const logs = [];
  const code = await runWithRetry('pnpm', ['db:migrate'], {
    run: f.run,
    sleep: async (ms) => slept.push(ms),
    log: (l) => logs.push(l),
  });
  assert.equal(code, 0);
  assert.deepEqual(f.calls, ['pnpm db:migrate', 'pnpm db:migrate']);
  assert.deepEqual(slept, [20_000]);
  assert.match(
    logs[0],
    /^::warning title=Сбой соединения с базой::«pnpm db:migrate» .* повтор 2 из 3 через 20 с/,
  );
});

test('ошибка самой миграции — без повтора, её код', async () => {
  const f = fake([{ code: 2, output: 'PostgresError: column "x" does not exist' }]);
  const slept = [];
  const code = await runWithRetry('pnpm', ['db:migrate'], {
    run: f.run,
    sleep: async (ms) => slept.push(ms),
    log: () => {},
  });
  assert.equal(code, 2);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(slept, []);
});

test('сбой соединения каждый раз — три попытки, потом код последней', async () => {
  const f = fake([
    { code: 1, output: CLOSED },
    { code: 1, output: CHECKOUT },
    { code: 7, output: CLOSED },
  ]);
  const slept = [];
  const code = await runWithRetry('pnpm', ['db:seed', '--update'], {
    run: f.run,
    sleep: async (ms) => slept.push(ms),
    log: () => {},
  });
  assert.equal(code, 7);
  assert.equal(f.calls.length, 3);
  assert.deepEqual(slept, [20_000, 60_000]);
});

test('настоящий процесс: вывод проходит в журнал, код выхода — как у команды', async () => {
  const code = await runWithRetry(process.execPath, ['-e', 'process.exit(3)'], {
    sleep: async () => {},
    log: () => {},
  });
  assert.equal(code, 3);
  const ok = await runWithRetry(process.execPath, ['-e', ''], { log: () => {} });
  assert.equal(ok, 0);
});
