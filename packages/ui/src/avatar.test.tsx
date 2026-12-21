import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Avatar } from './avatar';

/** Кружок сотрудника (прототип v214 `empAva`): фото или инициалы, размеры 18, 26, 30, 64. */
describe('Avatar', () => {
  it('без фото — инициалы; с фото — картинка во весь кружок', () => {
    const plain = renderToStaticMarkup(<Avatar initials="ЭС" />);
    expect(plain).toContain('data-avatar="initials"');
    expect(plain).toContain('ЭС');
    expect(plain).toContain('h-[26px]');
    const photo = renderToStaticMarkup(
      <Avatar initials="ЭС" size={64} src="/api/staff/1/photo?v=a" />,
    );
    expect(photo).toContain('data-avatar="photo"');
    expect(photo).toContain('<img src="/api/staff/1/photo?v=a" alt=""');
    expect(photo).toContain('object-cover');
    expect(photo).not.toContain('ЭС');
    expect(photo).toContain('h-16 w-16');
    expect(renderToStaticMarkup(<Avatar initials="А" size={18} src={null} />)).toContain(
      'h-[18px]',
    );
  });
});
