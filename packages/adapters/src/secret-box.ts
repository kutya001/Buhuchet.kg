import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomInt,
} from 'node:crypto';
import { dmLinkCode, dmLinkSlug } from '@buhuchet/domain';

/*
 * Зашифрованное хранение того, что нужно показать снова (доработки 11.12.2026: дашборды в Витрине данных и
 * просмотр по ссылке, блок 8, пункт 1; docs/decisions.md п. О-97): адрес и код ссылки на дашборд лежат в базе
 * зашифрованными AES-256-GCM, проверка идёт по хешу. Ключ — из секрета окружения (`CRON_SECRET`, есть на
 * стенде и рабочем сайте) через HKDF с назначением: в базе и в коде ключа нет, утечка базы не открывает ни
 * адресов, ни кодов. Сменили секрет — прежние адреса и коды не показываются снова (окно ссылки предложит
 * «Сменить код»), но проверка по хешу работает.
 */

/** Приставка версии формата: `v1.` + base64url(iv 12 байт | tag 16 байт | шифротекст). */
const PREFIX = 'v1.';

export interface SecretBox {
  seal(plain: string): string;
  /** Расшифровать; чужой ключ, испорченный или чужого назначения текст — null. */
  open(sealed: string): string | null;
}

/** Ящик для одного назначения (`purpose`): ключ — HKDF-SHA256 от секрета, назначение — ещё и AAD. */
export function secretBox(secret: string, purpose: string): SecretBox {
  if (secret.length < 16) throw new Error('secretBox: секрет короче 16 знаков');
  const key = Buffer.from(hkdfSync('sha256', secret, 'buhuchet:secret-box', purpose, 32));
  const aad = Buffer.from(purpose, 'utf8');
  return {
    seal(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(aad);
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
    },
    open(sealed) {
      if (!sealed.startsWith(PREFIX)) return null;
      const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64url');
      if (raw.length < 28) return null;
      try {
        const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        d.setAAD(aad);
        d.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

/** Назначение ящика ссылок на дашборды. */
export const DM_LINK_BOX = 'dm-link';

/** Новый адрес ссылки: 22 знака из криптографически стойкого генератора. */
export function newDmLinkSlug(): string {
  return dmLinkSlug((n) => randomInt(n));
}

/** Новый код ссылки: 2 цифры и 2 латинские буквы в случайном порядке (блок 5, пункт 3). */
export function newDmLinkCode(): string {
  return dmLinkCode((n) => randomInt(n));
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Хеш адреса ссылки — по нему её находит база. */
export function dmLinkSlugHash(slug: string): string {
  return sha256(`dm-link:${slug}`);
}

/** Хеш кода вместе с адресом: без адреса код по хешу не подобрать (вариантов кода — 1 622 400). */
export function dmLinkCodeHash(slug: string, code: string): string {
  return sha256(`dm-link-code:${slug}:${code}`);
}
