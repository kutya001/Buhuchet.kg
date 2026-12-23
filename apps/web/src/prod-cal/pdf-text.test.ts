import { parseCalendarFile } from '@buhuchet/domain';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { pdfOf } from './pdf-fixture';
import { pdfText } from './pdf-text';

const order = readFileSync(
  new URL(
    '../../../../packages/domain/src/platform-dicts/__fixtures__/calendar-order-2027.txt',
    import.meta.url,
  ),
  'utf8',
);
const read = (b: Buffer | string) => {
  const bytes = Uint8Array.from(typeof b === 'string' ? Buffer.from(b, 'latin1') : b);
  return pdfText(bytes.buffer);
};

describe('текст из PDF («Загрузить файл года»)', () => {
  it('приказ из PDF со сжатыми потоками и таблицей символов читается как сам текст', async () => {
    const text = await read(pdfOf(order.split('\n')));
    expect(parseCalendarFile(text)).toEqual(parseCalendarFile(order));
    expect(parseCalendarFile(text).ok).toBe(true);
  });

  it('не PDF и файл с паролем — понятный отказ; скан без текста — пусто', async () => {
    await expect(read('PK\u0003\u0004')).rejects.toMatchObject({ code: 'not_pdf' });
    await expect(read('%PDF-1.4\ntrailer << /Encrypt 9 0 R >>')).rejects.toMatchObject({
      code: 'locked',
    });
    expect((await read(pdfOf([]))).trim()).toBe('');
  });

  it('поток-«бомба»: распаковка останавливается, страница пропускается', async () => {
    const bomb = deflateSync(Buffer.alloc(31 * 1024 * 1024, 32));
    const file = Buffer.concat([
      Buffer.from(
        `%PDF-1.4\n1 0 obj\n<< /Type /Page /Contents 2 0 R >>\nendobj\n2 0 obj\n<< /Length ${bomb.length} /Filter /FlateDecode >>\nstream\n`,
      ),
      bomb,
      Buffer.from('\nendstream\nendobj\n'),
    ]);
    expect((await read(file)).trim()).toBe('');
  });
});
