// Перед созданием или правкой PR: описание проверяется той же функцией, что и `pr-policy` в CI
// (scripts/check-pr-policy.mjs). Красный pr-policy после открытия PR — лишний круг до слияния: за пакет 14.11
// их было 9 (docs/typical-mistakes.md № 29, 35, 46; скилл pr-body).
import { execFileSync } from 'node:child_process';
import { checkPrPolicy } from '../../scripts/check-pr-policy.mjs';
import { block, mainRef, readInput, ROOT } from './lib.mjs';

/** Файлы ветки относительно main (как список файлов PR в CI); не узнать — undefined, строка
 *  migration-reviewer тогда не требуется, её всё равно потребует pr-policy в CI (аудит 06.12, Н-66). */
function branchFiles() {
  const main = mainRef();
  if (!main) return undefined;
  try {
    return execFileSync('git', ['diff', '--name-only', '--no-renames', `${main}...HEAD`], {
      cwd: ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean);
  } catch {
    return undefined;
  }
}

const input = readInput().tool_input ?? {};
// Описание не меняется (правка заголовка, состояния, метки) — проверять нечего.
if (typeof input.body !== 'string') process.exit(0);
// Только PR этого репозитория и только в main: на них смотрят pr-policy и автослияние.
if (typeof input.repo === 'string' && input.repo.toLowerCase() !== 'buhuchet.kg') process.exit(0);
if (typeof input.base === 'string' && input.base !== 'main') process.exit(0);

const problems = checkPrPolicy(input.body, { files: branchFiles() });
if (problems.length) {
  block(
    'Описание PR не пройдёт pr-policy (скилл pr-body). Ошибка формы — строку агента взять первой строкой его ответа; ' +
      '«нашёл то, что нельзя сливать» — исправить код и запустить агента снова, строку агента не переписывать:\n- ' +
      problems.join('\n- '),
  );
}
process.exit(0);
