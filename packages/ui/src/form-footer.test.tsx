import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buttonClass } from './button';
import { FilesPickInput, FormFooter, runOnce } from './form-footer';

// Общие части денежных окон (аудит 06.12, Н-5): одна защита от двойного нажатия на все окна.

const noop = () => undefined;

describe('нижняя строка денежного окна', () => {
  it('«Отмена» и кнопка действия с атрибутом для тестов; занятая кнопка недоступна', () => {
    const html = renderToStaticMarkup(
      <FormFooter
        cancel="Отмена"
        label="Оплатить"
        busy
        okAttr="data-money-ok"
        onClose={noop}
        onOk={noop}
      />,
    );
    expect(html).toContain('Отмена');
    expect(html).toContain('Оплатить');
    expect(html).toContain('data-money-ok=""');
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
  });

  it('опасное действие — красная кнопка', () => {
    const plain = renderToStaticMarkup(
      <FormFooter cancel="Отмена" label="Сохранить" busy={false} onClose={noop} onOk={noop} />,
    );
    const danger = renderToStaticMarkup(
      <FormFooter cancel="Отмена" label="Удалить" danger busy={false} onClose={noop} onOk={noop} />,
    );
    expect(plain).toContain(`class="${buttonClass('cta')}"`);
    expect(danger).toContain(`class="${buttonClass('danger')}"`);
    expect(plain).not.toContain('disabled=""');
  });

  it('повторное нажатие, пока сохранение идёт, ничего не делает; после окончания — снова можно', async () => {
    const running = { current: false };
    let calls = 0;
    let finish: () => void = noop;
    const onOk = () => {
      calls += 1;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    expect(runOnce(running, false, onOk)).toBe(true);
    expect(runOnce(running, false, onOk)).toBe(false);
    expect(calls).toBe(1);
    finish();
    await vi.waitFor(() => expect(running.current).toBe(false));
    expect(runOnce(running, false, onOk)).toBe(true);
    expect(calls).toBe(2);
  });

  it('сохранение с ошибкой тоже снимает блокировку', async () => {
    const running = { current: false };
    expect(runOnce(running, false, () => Promise.reject(new Error('409')))).toBe(true);
    expect(running.current).toBe(true);
    await vi.waitFor(() => expect(running.current).toBe(false));
  });

  it('пока кнопка занята, нажатие не запускает действие; синхронное действие не держит блокировку', () => {
    const running = { current: false };
    let calls = 0;
    const onOk = () => {
      calls += 1;
    };
    expect(runOnce(running, true, onOk)).toBe(false);
    expect(runOnce(running, false, onOk)).toBe(true);
    expect(runOnce(running, false, onOk)).toBe(true);
    expect(calls).toBe(2);
  });

  it('выбор файлов: несколько файлов и атрибут для тестов', () => {
    const html = renderToStaticMarkup(
      <FilesPickInput control={{ id: 'f1' }} attr="data-money-files" onPick={noop} />,
    );
    expect(html).toContain('type="file"');
    expect(html).toContain('multiple=""');
    expect(html).toContain('id="f1"');
    expect(html).toContain('data-money-files=""');
  });
});
