/*
 * Текст из PDF без сторонних библиотек (доработки 23.12.2026, П2; прототип v215 core/pdf-text.js): нужен
 * «Загрузить файл года» «Производственного календаря». Читает файлы с текстовым слоем (Word, Tunduk,
 * iLovePDF): объекты и потоки объектов, FlateDecode, шрифты с ToUnicode, вложенные формы. Скан без текста
 * вернёт пустую строку. Работает только в браузере администратора: сам файл на сервер не уходит, сервер
 * получает текст и разбирает его заново.
 */

export const PDF_MAX_BYTES = 20 * 1024 * 1024;
/** Пределы — против «бомбы» в файле: распакованный поток, все потоки вместе, страницы, вложенность форм. */
const STREAM_MAX = 30 * 1024 * 1024;
const TOTAL_MAX = 120 * 1024 * 1024;
const PAGES_MAX = 60;
const FORM_DEPTH_MAX = 6;
const TEXT_MAX = 2_000_000;

export type PdfErrorCode = 'not_pdf' | 'locked';

export class PdfTextError extends Error {
  constructor(readonly code: PdfErrorCode) {
    super(code);
    this.name = 'PdfTextError';
  }
}

/** Объект файла: словарь и границы потока. */
interface PdfObject {
  dict: string;
  from?: number;
  to?: number;
  data?: Uint8Array<ArrayBuffer> | null;
}

interface PdfFont {
  /** Байт на код символа. */
  width: 1 | 2;
  map: Map<number, string> | null;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const latin = (u: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return s;
};

/** Распаковать поток; испорченный конец не мешает взять начало. */
async function inflate(
  raw: Uint8Array<ArrayBuffer>,
  budget: { left: number },
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([raw])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
    .getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let over = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      budget.left -= value.length;
      if (size > STREAM_MAX || budget.left < 0) {
        over = true;
        void reader.cancel();
        break;
      }
      parts.push(value);
    }
  } catch (err) {
    if (!parts.length) throw err;
  }
  if (over) throw new Error('PDF: поток слишком большой');
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

const utf16 = (hex: string): string => {
  let s = '';
  for (let i = 0; i + 3 < hex.length; i += 4)
    s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  return s;
};

/** Объекты файла по номерам. */
function readObjects(text: string): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  const re = /(\d+)\s+\d+\s+obj\b/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const id = Number(m[1]);
    const start = re.lastIndex;
    const end = text.indexOf('endobj', start);
    const stream = text.indexOf('stream', start);
    const hasStream =
      stream >= 0 && (end < 0 || stream < end) && text.slice(stream - 3, stream) !== 'end';
    if (!hasStream) {
      const to = end < 0 ? text.length : end;
      objects.set(id, { dict: text.slice(start, to) });
      re.lastIndex = to;
      continue;
    }
    const dict = text.slice(start, stream);
    let from = stream + 6;
    if (text[from] === '\r') from++;
    if (text[from] === '\n') from++;
    const length = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let to = length ? from + Number(length[1]) : -1;
    if (to < 0 || !/^\s*endstream/.test(text.slice(to, to + 20)))
      to = text.indexOf('endstream', from);
    if (to < 0) break;
    objects.set(id, { dict, from, to });
    re.lastIndex = to;
  }
  return objects;
}

/** Значение ключа словаря: ссылка, вложенный словарь или массив. */
function dictValue(dict: string, key: string): string {
  const m = new RegExp(`/${key}(?![A-Za-z0-9])\\s*`).exec(dict);
  if (!m) return '';
  const at = m.index + m[0].length;
  if (!dict.startsWith('<<', at) && dict[at] !== '[')
    return /^(\d+\s+\d+\s+R|\/?[^\s/<>[\]()]+)/.exec(dict.slice(at, at + 200))?.[0] ?? '';
  const [open, close] = dict[at] === '[' ? ['[', ']'] : ['<<', '>>'];
  let depth = 0;
  let j = at;
  for (; j < dict.length; j++) {
    if (dict.startsWith(open, j)) {
      depth++;
      j += open.length - 1;
    } else if (dict.startsWith(close, j)) {
      depth--;
      j += close.length - 1;
      if (!depth) break;
    }
  }
  return dict.slice(at, j + 1);
}

/** Имена ресурсов → номера объектов: `/F1 12 0 R`. */
const resourceNames = (dict: string): Map<string, number> =>
  new Map(
    [...dict.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)].map((x) => [x[1]!, Number(x[2])]),
  );

const TOKEN =
  /\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<<|>>|<[0-9A-Fa-f\s]*>|\[|\]|\/[^\s/<>[\]()]*|[-+]?\d*\.?\d+|[A-Za-z'"*]+[01]?/g;

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };

/** Строка из потока страницы: `(текст)` или `<шестнадцатеричная>` — побайтно. */
function stringBytes(token: string): string {
  if (token.startsWith('<')) {
    const hex = token.slice(1, -1).replace(/\s/g, '');
    let s = '';
    for (let i = 0; i < hex.length; i += 2)
      s += String.fromCharCode(parseInt(hex.slice(i, i + 2).padEnd(2, '0'), 16));
    return s;
  }
  return token.slice(1, -1).replace(/\\(\r?\n|[0-7]{1,3}|[\s\S])/g, (_, c: string) => {
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8) & 255);
    if (/^\r?\n$/.test(c)) return '';
    return ESCAPES[c] ?? c;
  });
}

const multiply = (m: Matrix, c: Matrix): Matrix => [
  m[0] * c[0] + m[1] * c[2],
  m[0] * c[1] + m[1] * c[3],
  m[2] * c[0] + m[3] * c[2],
  m[2] * c[1] + m[3] * c[3],
  m[4] * c[0] + m[5] * c[2] + c[4],
  m[4] * c[1] + m[5] * c[3] + c[5],
];

/** Соответствие кодов шрифта символам (ToUnicode). */
function fontMap(text: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const x of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f\s]+)>/g))
      map.set(parseInt(x[1]!, 16), utf16(x[2]!.replace(/\s/g, '')));
  const range = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g;
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const x of block[1]!.matchAll(range)) {
      const from = parseInt(x[1]!, 16);
      const to = Math.min(parseInt(x[2]!, 16), from + 65_535);
      if (x[3]) {
        const prefix = utf16(x[3].slice(0, -4));
        const low = parseInt(x[3].slice(-4), 16);
        for (let c = from; c <= to; c++) map.set(c, prefix + String.fromCharCode(low + c - from));
      } else {
        [...x[4]!.matchAll(/<([0-9A-Fa-f]+)>/g)].forEach((y, i) => map.set(from + i, utf16(y[1]!)));
      }
    }
  return map;
}

/** Чтение одного файла: объекты, распакованные потоки, шрифты и собранный текст. */
class PdfReader {
  private readonly text: string;
  private readonly objects: Map<number, PdfObject>;
  private readonly fonts = new Map<number, PdfFont>();
  private readonly budget = { left: TOTAL_MAX };
  private out = '';
  private lastY: number | null = null;

  constructor(private readonly bytes: Uint8Array<ArrayBuffer>) {
    this.text = latin(bytes);
    if (!/^\s*%PDF-/.test(this.text.slice(0, 1024))) throw new PdfTextError('not_pdf');
    if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(this.text)) throw new PdfTextError('locked');
    this.objects = readObjects(this.text);
  }

  async read(): Promise<string> {
    await this.unpackObjectStreams();
    for (const [page, resources] of this.pages().slice(0, PAGES_MAX)) {
      const contents = dictValue(page.dict, 'Contents');
      const ids = contents.startsWith('[')
        ? [...contents.matchAll(/(\d+)\s+\d+\s+R/g)].map((x) => Number(x[1]))
        : [Number(/^\d+/.exec(contents)?.[0] ?? 0)];
      let stream = '';
      for (const id of ids) {
        const data = await this.data(this.objects.get(id));
        if (data) stream += `${latin(data)}\n`;
      }
      this.lastY = null;
      await this.run(stream, resources, 0);
      this.out += '\n\f\n';
    }
    return this.out.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ');
  }

  private async data(o: PdfObject | undefined): Promise<Uint8Array<ArrayBuffer> | null> {
    if (o?.from === undefined) return null;
    if (o.data !== undefined) return o.data;
    const raw = this.bytes.subarray(o.from, o.to);
    if (!/\/Filter/.test(o.dict)) return (o.data = raw);
    const image = /\/(DCT|JPX|CCITTFax|JBIG2|ASCII85|LZW)/.test(o.dict);
    if (!/\/FlateDecode/.test(o.dict) || image) return (o.data = null);
    try {
      return (o.data = await inflate(raw, this.budget));
    } catch {
      return (o.data = null);
    }
  }

  private async unpackObjectStreams(): Promise<void> {
    for (const o of [...this.objects.values()]) {
      if (!/\/Type\s*\/ObjStm/.test(o.dict)) continue;
      const data = await this.data(o);
      if (!data) continue;
      const text = latin(data);
      const count = Number(/\/N\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
      const first = Number(/\/First\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
      const head = text.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i < Math.min(count, Math.floor(head.length / 2)); i++) {
        const id = head[2 * i]!;
        const next = head[2 * i + 3];
        const to = next === undefined || i + 1 >= count ? text.length : first + next;
        if (!this.objects.has(id))
          this.objects.set(id, { dict: text.slice(first + head[2 * i + 1]!, to) });
      }
    }
  }

  private ref(value: string): PdfObject | null {
    const m = /^\s*(\d+)\s+\d+\s+R/.exec(value);
    return m ? (this.objects.get(Number(m[1])) ?? { dict: '' }) : null;
  }

  private sub(dict: string, key: string): string {
    const value = dictValue(dict, key);
    return this.ref(value)?.dict ?? value;
  }

  /** Страницы по порядку дерева; дерева нет — все объекты-страницы. */
  private pages(): [PdfObject, string][] {
    const pages: [PdfObject, string][] = [];
    const seen = new Set<PdfObject>();
    const isPage = (o: PdfObject) => /\/Type\s*\/Page(?!s)/.test(o.dict);
    const walk = (o: PdfObject | null | undefined, inherited: string, depth: number) => {
      if (!o || seen.has(o) || depth > 40) return;
      seen.add(o);
      const resources = this.sub(o.dict, 'Resources') || inherited;
      if (/\/Kids/.test(o.dict)) {
        for (const x of dictValue(o.dict, 'Kids').matchAll(/(\d+)\s+\d+\s+R/g))
          walk(this.objects.get(Number(x[1])), resources, depth + 1);
      } else if (isPage(o)) pages.push([o, resources]);
    };
    const catalog = [...this.objects.values()].find((o) => /\/Type\s*\/Catalog/.test(o.dict));
    if (catalog) walk(this.ref(dictValue(catalog.dict, 'Pages')), '', 0);
    if (pages.length) return pages;
    return [...this.objects.values()]
      .filter(isPage)
      .map((o) => [o, this.sub(o.dict, 'Resources')] as [PdfObject, string]);
  }

  private async font(id: number): Promise<PdfFont> {
    const known = this.fonts.get(id);
    if (known) return known;
    const dict = this.objects.get(id)?.dict ?? '';
    const font: PdfFont = {
      width: /\/Type0/.test(dict) || /Identity-H/.test(dict) ? 2 : 1,
      map: null,
    };
    this.fonts.set(id, font);
    const unicode = await this.data(this.ref(dictValue(dict, 'ToUnicode')) ?? undefined);
    if (unicode) font.map = fontMap(latin(unicode));
    return font;
  }

  private show(bytes: string, font: PdfFont | null, y: number): void {
    let s = '';
    if (font?.width === 2) {
      for (let i = 0; i + 1 < bytes.length; i += 2)
        s += font.map?.get(bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1)) ?? '';
    } else {
      for (let i = 0; i < bytes.length; i++) s += font?.map?.get(bytes.charCodeAt(i)) ?? bytes[i]!;
    }
    if (!s || this.out.length > TEXT_MAX) return;
    // Другая высота на странице — новая строка.
    if (this.lastY !== null && Math.abs(y - this.lastY) > 2.5) this.out += '\n';
    this.lastY = y;
    this.out += s;
  }

  /** Команды потока страницы или вложенной формы: положение, шрифт, показ текста. */
  private async run(text: string, resources: string, depth: number): Promise<void> {
    if (!text || depth > FORM_DEPTH_MAX || this.out.length > TEXT_MAX) return;
    const fonts = resourceNames(this.sub(resources, 'Font'));
    const forms = resourceNames(this.sub(resources, 'XObject'));
    let font: PdfFont | null = null;
    let ctm: Matrix = [...IDENTITY];
    let tm: Matrix = [...IDENTITY];
    let leading = 0;
    const saved: Matrix[] = [];
    let args: string[] = [];
    const n = (fromEnd: number) => Number(args[args.length - fromEnd]) || 0;
    const matrix = (): Matrix => [n(6), n(5), n(4), n(3), n(2), n(1)];
    const move = (dx: number, dy: number) => {
      tm = multiply([1, 0, 0, 1, dx, dy], tm);
    };
    const name = (fromEnd: number) => (args[args.length - fromEnd] ?? '').slice(1);
    const show = (token: string) => this.show(stringBytes(token), font, tm[5] * ctm[3] + ctm[5]);
    const re = new RegExp(TOKEN.source, 'g');
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const x = m[0];
      if (/^[(</[\]>\-+.\d]/.test(x)) {
        args.push(x);
        if (args.length > 4000) args = args.slice(2000);
        continue;
      }
      switch (x) {
        case 'BI': {
          const end = text.indexOf('EI', re.lastIndex);
          if (end > 0) re.lastIndex = end + 2;
          break;
        }
        case 'q':
          if (saved.length < 1000) saved.push(ctm);
          break;
        case 'Q':
          ctm = saved.pop() ?? ctm;
          break;
        case 'cm':
          ctm = multiply(matrix(), ctm);
          break;
        case 'BT':
          tm = [...IDENTITY];
          break;
        case 'Tf': {
          const id = fonts.get(name(2));
          font = id ? await this.font(id) : null;
          break;
        }
        case 'Tm':
          tm = matrix();
          break;
        case 'Td':
          move(n(2), n(1));
          break;
        case 'TD':
          leading = -n(1);
          move(n(2), n(1));
          break;
        case 'TL':
          leading = n(1);
          break;
        case 'T*':
          move(0, -leading);
          break;
        case "'":
        case '"':
          move(0, -leading);
          show(args.at(-1) ?? '()');
          break;
        case 'Tj':
          show(args.at(-1) ?? '()');
          break;
        case 'TJ':
          for (const a of args) {
            if (a.startsWith('(') || (a.startsWith('<') && a !== '<<')) show(a);
            else if (Number(a) < -250) this.out += ' ';
          }
          break;
        case 'Do': {
          const form = this.objects.get(forms.get(name(1)) ?? -1);
          if (form && /\/Subtype\s*\/Form/.test(form.dict)) {
            const data = await this.data(form);
            if (data)
              await this.run(latin(data), this.sub(form.dict, 'Resources') || resources, depth + 1);
          }
          break;
        }
      }
      args = [];
    }
  }
}

/** Текст всех страниц PDF; страницы разделены `\f`. */
export async function pdfText(buffer: ArrayBuffer): Promise<string> {
  return new PdfReader(new Uint8Array(buffer)).read();
}
