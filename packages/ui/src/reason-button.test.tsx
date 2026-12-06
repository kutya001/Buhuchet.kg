import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ReasonButton, reasonClick } from './reason-button';

// Недоступная кнопка с причиной по нажатию (аудит 06.12, Н-30; прототип `data-why` + toast).

describe('кнопка с причиной', () => {
  it('с причиной: нажимаемая (без disabled), aria-disabled, вид недоступной, причина в подсказке', () => {
    const html = renderToStaticMarkup(
      <ReasonButton why="Нет права" title="Подсказка" className="btn" data-x="1">
        Купить
      </ReasonButton>,
    );
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-disabled:opacity-50');
    expect(html).toContain('title="Нет права"');
    expect(html).toContain('type="button"');
    expect(html).toContain('data-x="1"');
  });

  it('без причины: обычная кнопка со своей подсказкой', () => {
    const html = renderToStaticMarkup(
      <ReasonButton why={null} title="Подсказка">
        Купить
      </ReasonButton>,
    );
    expect(html).not.toContain('aria-disabled=');
    expect(html).toContain('title="Подсказка"');
  });

  it('нажатие с причиной показывает её замком и не выполняет действие', () => {
    const toast = vi.fn();
    const action = vi.fn();
    reasonClick('Нет права', toast, action, 'e');
    expect(toast).toHaveBeenCalledWith('Нет права', { icon: 'lock', bad: true });
    expect(action).not.toHaveBeenCalled();
  });

  it('нажатие без причины выполняет действие и ничего не показывает', () => {
    const toast = vi.fn();
    const action = vi.fn();
    reasonClick(undefined, toast, action, 'e');
    reasonClick('', toast, action, 'e');
    expect(action).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledWith('e');
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('свой вид недоступной', () => {
  it('offClass заменяет вид кнопки (ссылка — бледным текстом)', () => {
    const html = renderToStaticMarkup(
      <ReasonButton why="Нет права" className="link aria-disabled:text-faint" offClass="">
        Изменить
      </ReasonButton>,
    );
    expect(html).toContain('class="link aria-disabled:text-faint"');
    expect(html).not.toContain('opacity-50');
  });
});
