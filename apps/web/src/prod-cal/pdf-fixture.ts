import { deflateSync } from 'node:zlib';

const hex = (n: number) => n.toString(16).padStart(4, '0');

/**
 * Маленький настоящий PDF с текстовым слоем — для тестов «Загрузить файл года»: страница из строк
 * `lines`, шрифт Type0 с таблицей ToUnicode (как у файлов Word и Tunduk), потоки сжаты. Файл приказа с
 * сайта министерства в репозиторий не кладём.
 */
export function pdfOf(lines: readonly string[]): Buffer {
  const chars = [...new Set(lines.join(''))].filter((c) => c.length === 1);
  const code = new Map(chars.map((c, i) => [c, i + 1]));
  const show = lines.map(
    (line) => `<${[...line].map((c) => hex(code.get(c) ?? 0)).join('')}> Tj T*`,
  );
  const content = ['BT /F1 10 Tf 12 TL 40 800 Td', ...show, 'ET'].join('\n');
  // В одном блоке bfchar — до 100 строк.
  const blocks: string[] = [];
  for (let i = 0; i < chars.length; i += 100) {
    const part = chars.slice(i, i + 100);
    blocks.push(
      `${part.length} beginbfchar`,
      ...part.map((c) => `<${hex(code.get(c)!)}> <${hex(c.charCodeAt(0))}>`),
      'endbfchar',
    );
  }
  const stream = (text: string) => {
    const data = deflateSync(Buffer.from(text, 'latin1'));
    return Buffer.concat([
      Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      data,
      Buffer.from('\nendstream', 'latin1'),
    ]);
  };
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    ),
    stream(content),
    Buffer.from(
      '<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H /ToUnicode 6 0 R >>',
    ),
    stream(blocks.join('\n')),
  ];
  return Buffer.concat([
    Buffer.from('%PDF-1.7\n'),
    ...objects.flatMap((o, i) => [Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]),
    Buffer.from(`trailer << /Size ${objects.length + 1} /Root 1 0 R >>\n%%EOF\n`),
  ]);
}
