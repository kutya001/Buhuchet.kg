import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPrPolicy, touchesDatabase } from './check-pr-policy.mjs';

const body = (spec, sec, tests = 'замечаний нет; сквозной тест есть', extra = '') =>
  `## Что сделано\nКаркас.\n\n## Отчёт ревьюеров\n- spec-reviewer: ${spec}\n- security-reviewer: ${sec}\n` +
  `- test-reviewer: ${tests}\n${extra}\n## Вопросы к ТЗ\nНет.`;

test('оба вывода на месте и без критичного — проходит', () => {
  assert.deepEqual(checkPrPolicy(body('соответствует', 'замечаний нет; критично: нет')), []);
});

test('нет раздела — ошибка', () => {
  assert.equal(checkPrPolicy('## Что сделано\nЧто-то').length, 1);
  assert.equal(checkPrPolicy(undefined).length, 1);
});

test('нет вывода агента или заглушка из шаблона — ошибка', () => {
  const problems = checkPrPolicy('## Отчёт ревьюеров\n- spec-reviewer: <вердикт и главное>\n');
  assert.equal(problems.length, 3);
});

test('вывод без вердикта («в работе») — ошибка', () => {
  const problems = checkPrPolicy(body('в работе', 'в работе', 'в работе'));
  assert.equal(problems.length, 3);
  assert.match(problems[0], /нет вердикта/);
});

// Аудит 06.12, Н-66: проверка тестов — у каждого PR, проверка миграций — когда правка меняет базу.
test('без строки test-reviewer — ошибка; его критичное останавливает', () => {
  const noTests = body('соответствует', 'замечаний нет; критично: нет').replace(
    /- test-reviewer:.*\n/,
    '',
  );
  assert.deepEqual(checkPrPolicy(noTests), [
    'Нет вывода агента test-reviewer: строка «- test-reviewer: <вердикт и главное>».',
  ]);
  const flaky = body('соответствует', 'замечаний нет', 'есть замечания; критично: тест ждёт 5 с');
  assert.match(checkPrPolicy(flaky)[0], /test-reviewer нашёл то, что нельзя сливать/);
  assert.deepEqual(
    checkPrPolicy(body('соответствует', 'замечаний нет', 'есть замечания; критичных нет; мелочи')),
    [],
  );
});

test('правка миграций или схемы — нужна строка migration-reviewer', () => {
  const ok = body('соответствует', 'замечаний нет; критично: нет');
  const files = ['packages/db/migrations/0189_x.sql', 'packages/api/src/app.ts'];
  assert.deepEqual(checkPrPolicy(ok, { files }), [
    'Нет вывода агента migration-reviewer: строка «- migration-reviewer: <вердикт и главное>».',
  ]);
  assert.equal(checkPrPolicy(ok, { files: ['packages/db/src/schema/money.ts'] }).length, 1);
  const withMig = (verdict) =>
    body('соответствует', 'замечаний нет', undefined, `- migration-reviewer: ${verdict}\n`);
  assert.deepEqual(checkPrPolicy(withMig('замечаний нет; 0189 после 0188'), { files }), []);
  assert.match(
    checkPrPolicy(withMig('есть замечания; критично: удаляет столбец с данными'), { files })[0],
    /migration-reviewer нашёл то, что нельзя сливать/,
  );
  assert.match(checkPrPolicy(withMig('посмотрел'), { files })[0], /нет вердикта/);
  // Без правки базы и без списка файлов строка не нужна; если есть — вердикт всё равно проверяется.
  assert.deepEqual(checkPrPolicy(ok, { files: ['packages/db/src/money-tax.ts', 'docs/x.md'] }), []);
  assert.deepEqual(checkPrPolicy(ok), []);
  assert.equal(checkPrPolicy(withMig('есть замечания; критично: да')).length, 1);
});

test('правка базы — только миграции и схема Drizzle', () => {
  for (const f of [
    'packages/db/migrations/0188_audit_0612.sql',
    'packages/db/migrations/meta/_journal.json',
    './packages/db/src/schema/index.ts',
  ])
    assert.equal(touchesDatabase(f), true, f);
  for (const f of [
    'packages/db/src/seed/demo.ts',
    'packages/db/src/schemas.ts',
    'docs/packages/db/migrations',
  ])
    assert.equal(touchesDatabase(f), false, f);
});

test('замечания без критичного — проходит', () => {
  assert.deepEqual(
    checkPrPolicy(body('соответствует, мелочи в отчёте', 'есть замечания, только желательные')),
    [],
  );
});

test('критичное или несоответствие — ошибка', () => {
  const problems = checkPrPolicy(
    body(
      'не соответствует: нет теста блокировки',
      'есть замечания, критично: утечка между организациями',
    ),
  );
  assert.equal(problems.length, 2);
});

test('PR Dependabot: отчёт привязан к коммиту головы PR', () => {
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const ok = body('соответствует', 'замечаний нет; критичных нет');
  const opts = { author: 'dependabot[bot]', headSha: sha };
  // Без SHA — ошибка; SHA старого коммита (Dependabot допушил новую версию) — тоже.
  assert.equal(checkPrPolicy(ok, opts).length, 1);
  assert.match(checkPrPolicy(ok, opts)[0], /проверенного коммита/);
  assert.equal(
    checkPrPolicy(
      `${ok.replace('## Вопросы', '- проверен коммит: fedcba9876\n\n## Вопросы')}`,
      opts,
    ).length,
    1,
  );
  // SHA головы целиком или от 7 знаков — проходит.
  for (const given of [sha, sha.slice(0, 7), sha.toUpperCase().slice(0, 12)]) {
    const withSha = ok.replace('## Вопросы', `- проверен коммит: ${given}\n\n## Вопросы`);
    assert.deepEqual(checkPrPolicy(withSha, opts), []);
  }
  // SHA вне раздела «Отчёт ревьюеров» не считается.
  assert.equal(checkPrPolicy(`${sha}\n${ok}`, opts).length, 1);
  // PR сессий Claude Code и людей — как раньше, без SHA.
  assert.deepEqual(checkPrPolicy(ok, { author: 'kutya001', headSha: sha }), []);
  assert.deepEqual(checkPrPolicy(ok), []);
  // Строка test-reviewer у Dependabot не обязательна (тестов он не меняет).
  const noTests = ok.replace(/- test-reviewer:.*\n/, '');
  assert.deepEqual(
    checkPrPolicy(noTests.replace('## Вопросы', `- проверен коммит: ${sha}\n\n## Вопросы`), opts),
    [],
  );
  assert.equal(checkPrPolicy(noTests, { author: 'kutya001' }).length, 1);
});

test('PR Dependabot без отчёта: понятно, что ждёт проверки Claude, а не сломан', () => {
  const problems = checkPrPolicy('Bumps the actions group with 2 updates.', {
    author: 'dependabot[bot]',
    headSha: '0123456789abcdef0123456789abcdef01234567',
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /ждёт проверки Claude/);
  assert.match(problems[0], /так и задумано/);
  // У остальных — прежний текст.
  assert.match(checkPrPolicy('Без отчёта', { author: 'kutya001' })[0], /нет раздела/);
});
