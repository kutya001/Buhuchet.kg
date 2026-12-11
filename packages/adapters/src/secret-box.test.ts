import { DM_LINK_CODE_RE, DM_LINK_SLUG_RE } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import {
  dmLinkCodeHash,
  dmLinkSlugHash,
  newDmLinkCode,
  newDmLinkSlug,
  secretBox,
} from './secret-box';

const SECRET = 'test-secret-0123456789abcdef-0123456789';

describe('зашифрованное хранение адреса и кода ссылки (блок 8, пункт 1)', () => {
  it('зашифрованное открывается тем же ключом и назначением, каждый раз другим текстом', () => {
    const box = secretBox(SECRET, 'dm-link');
    const a = box.seal('34df');
    const b = box.seal('34df');
    expect(a).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('34df');
    expect(box.open(a)).toBe('34df');
    expect(box.open(b)).toBe('34df');
  });

  it('другой секрет, другое назначение, испорченный текст — не открывается', () => {
    const sealed = secretBox(SECRET, 'dm-link').seal('aB12');
    expect(secretBox(`${SECRET}x`, 'dm-link').open(sealed)).toBeNull();
    expect(secretBox(SECRET, 'other').open(sealed)).toBeNull();
    const raw = sealed.slice(3);
    const broken = `v1.${raw.slice(0, -2)}${raw.endsWith('A') ? 'B' : 'A'}${raw.slice(-1)}`;
    expect(secretBox(SECRET, 'dm-link').open(broken)).toBeNull();
    expect(secretBox(SECRET, 'dm-link').open('aB12')).toBeNull();
    expect(secretBox(SECRET, 'dm-link').open('v1.AAAA')).toBeNull();
  });

  it('адрес из 22 знаков помещается в столбец (до 200 знаков)', () => {
    expect(secretBox(SECRET, 'dm-link').seal('a'.repeat(22)).length).toBeLessThan(200);
  });

  it('короткий секрет не принимается', () => {
    expect(() => secretBox('short', 'dm-link')).toThrow();
  });
});

describe('адрес, код и их хеши', () => {
  it('адрес — 22 знака, код — 2 цифры и 2 буквы; каждый раз новые', () => {
    const slugs = new Set(Array.from({ length: 50 }, newDmLinkSlug));
    const codes = Array.from({ length: 200 }, newDmLinkCode);
    expect(slugs.size).toBe(50);
    for (const s of slugs) expect(s).toMatch(DM_LINK_SLUG_RE);
    for (const c of codes) expect(c).toMatch(DM_LINK_CODE_RE);
    expect(new Set(codes).size).toBeGreaterThan(150);
  });

  it('хеш кода зависит от адреса и регистра: 34df и 34DF — разные', () => {
    const slug = newDmLinkSlug();
    expect(dmLinkSlugHash(slug)).toMatch(/^[0-9a-f]{64}$/);
    expect(dmLinkCodeHash(slug, '34df')).toMatch(/^[0-9a-f]{64}$/);
    expect(dmLinkCodeHash(slug, '34df')).not.toBe(dmLinkCodeHash(slug, '34DF'));
    expect(dmLinkCodeHash(slug, '34df')).not.toBe(dmLinkCodeHash(newDmLinkSlug(), '34df'));
    expect(dmLinkSlugHash(slug)).not.toBe(dmLinkCodeHash(slug, ''));
  });
});
