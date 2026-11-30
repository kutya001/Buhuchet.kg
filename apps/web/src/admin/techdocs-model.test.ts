import { describe, expect, it } from 'vitest';
import {
  accessTone,
  codeHref,
  codePlace,
  frameHeight,
  methodClass,
  queryKind,
  responseTone,
  safeSchemaHash,
  schemaHash,
  schemaPageMessage,
  sqlTokens,
  tdocLines,
  tdocOwn,
  techDbIndex,
  typeParts,
} from './techdocs-model';

describe('адреса холста «Схема связей» (доработки 29.11.2026, блок 1)', () => {
  it('таблица с соседями и таблицы метода — как в прототипе v170 tdGoErd', () => {
    expect(schemaHash.start).toBe('#/d/core');
    expect(schemaHash.table('users')).toBe('#/d/=users');
    expect(schemaHash.method('GET /admin/users/{id}')).toBe(
      '#/d/%40GET%20%2Fadmin%2Fusers%2F%7Bid%7D',
    );
  });

  it('адрес из сообщения рамки принимается только вида «#/d…»', () => {
    expect(safeSchemaHash('#/d/=users')).toBe('#/d/=users');
    expect(safeSchemaHash('#/d/%40GET%20%2Fa')).toBe('#/d/%40GET%20%2Fa');
    expect(safeSchemaHash('#/d')).toBe('#/d');
    // Прежние страницы таблицы и функции — не холст: рамка открывается с начала.
    expect(safeSchemaHash('#/t/users')).toBe('#/d/core');
    expect(safeSchemaHash('javascript:alert(1)')).toBe('#/d/core');
    expect(safeSchemaHash('#/d/"><script>')).toBe('#/d/core');
    expect(safeSchemaHash(`#/d/${'a'.repeat(400)}`)).toBe('#/d/core');
    expect(safeSchemaHash(null)).toBe('#/d/core');
  });
});

describe('карта описания базы (прототип tdRel, tdEnumUse, tdIdx)', () => {
  const schema = {
    groups: [{ id: 'core', ru: 'Основа' }],
    enums: [{ name: 'rep_status', ru: 'Статус' }],
    tables: [
      {
        name: 'orgs',
        ru: 'Организации',
        group: 'core',
        status: 'actual',
        columns: [{ name: 'id', ru: 'Номер', type: 'uuid' }],
      },
      {
        name: 'reports',
        ru: 'Отчёты',
        group: 'core',
        status: 'actual',
        columns: [
          { name: 'org_id', ru: 'Организация', type: 'uuid', fk: 'orgs.id' },
          { name: 'status', ru: 'Статус', type: 'rep_status' },
          { name: 'x_id', ru: 'Нет такой', type: 'uuid', fk: 'missing.id' },
        ],
      },
    ],
  };
  const methods = {
    'GET /b': { m: 'GET', p: '/b', r: ['reports'], w: [], fns: ['org_ids'] },
    'POST /a': { m: 'POST', p: '/a', r: ['reports'], w: ['reports', 'orgs'], fns: [] },
  };
  const idx = techDbIndex(schema, methods);

  it('кто ссылается, где список значений, методы таблицы и функции', () => {
    expect(idx.inn.get('orgs')?.map((x) => `${x.t.name}.${x.c.name}`)).toEqual(['reports.org_id']);
    // Ссылка на таблицу, которой нет в описании, в «На неё ссылаются» не попадает.
    expect(idx.inn.has('missing')).toBe(false);
    expect(idx.uses.get('rep_status')?.map((x) => x.c.name)).toEqual(['status']);
    expect(idx.api.get('reports')).toEqual([
      ['POST /a', 'rw'],
      ['GET /b', 'r'],
    ]);
    expect(idx.api.get('orgs')).toEqual([['POST /a', 'w']]);
    expect(idx.fnApi.get('org_ids')).toEqual([['GET /b', 'r']]);
    expect(idx.group.get('core')).toBe('Основа');
    expect(idx.ru('orgs')).toBe('Организации');
    expect(idx.ru('missing')).toBe('missing');
  });

  it('чьи данные и строки описания', () => {
    expect(tdocOwn(schema.tables[1]!)).toBe('org');
    expect(tdocOwn(schema.tables[0]!)).toBe('platform');
    expect(tdocLines('одна')).toEqual(['одна']);
    expect(tdocLines(['а', 'б'])).toEqual(['а', 'б']);
    expect(tdocLines(null)).toEqual([]);
    expect(tdocLines('')).toEqual([]);
  });
});

describe('цвета меток', () => {
  it('доступ: администратор, без входа, право, остальное', () => {
    expect(accessTone('admin')).toBe('violet');
    expect(accessTone('public')).toBe('warn');
    expect(accessTone('perm')).toBe('info');
    expect(accessTone('employee')).toBe('plain');
    expect(accessTone('session')).toBe('plain');
  });

  it('код ответа: 2xx, 3xx, 409 и 429, ошибки', () => {
    expect(responseTone('200')).toBe('ok');
    expect(responseTone('302')).toBe('info');
    expect(responseTone('409')).toBe('warn');
    expect(responseTone('429')).toBe('warn');
    expect(responseTone('403')).toBe('bad');
    expect(responseTone('503')).toBe('bad');
  });

  it('вид запроса: неизвестный — «Запрос по коду»', () => {
    expect(queryKind('sql')).toEqual({ key: 'sql', tone: 'ok' });
    expect(queryKind('view')).toEqual({ key: 'view', tone: 'info' });
    expect(queryKind('code')).toEqual({ key: 'code', tone: 'warn' });
    expect(queryKind('other')).toEqual({ key: 'code', tone: 'warn' });
  });

  it('метод HTTP: известный — со своим цветом', () => {
    expect(methodClass('GET')).toBe('td-mth td-m-GET');
    expect(methodClass('DELETE')).toBe('td-mth td-m-DELETE');
    expect(methodClass('OPTIONS')).toBe('td-mth');
  });
});

describe('подсветка SQL', () => {
  const sql =
    "select u.id from users u where u.login = $1 and u.kind = 'admin' -- только свои\nlimit 10";

  it('ключевые слова, параметры, строки и комментарии', () => {
    const tokens = sqlTokens(sql);
    expect(tokens.filter((x) => x.kind === 'k').map((x) => x.text)).toEqual([
      'select',
      'from',
      'where',
      'and',
      'limit',
    ]);
    expect(tokens.filter((x) => x.kind === 'p').map((x) => x.text)).toEqual(['$1']);
    expect(tokens.filter((x) => x.kind === 's').map((x) => x.text)).toEqual(["'admin'"]);
    expect(tokens.filter((x) => x.kind === 'c').map((x) => x.text)).toEqual(['-- только свои']);
  });

  it('склейка кусков даёт исходный текст', () => {
    expect(
      sqlTokens(sql)
        .map((x) => x.text)
        .join(''),
    ).toBe(sql);
    const html = '<script>alert(1)</script> select 1';
    expect(
      sqlTokens(html)
        .map((x) => x.text)
        .join(''),
    ).toBe(html);
  });

  it('слово внутри строки и комментария не подсвечивается', () => {
    const tokens = sqlTokens("'select' -- from");
    expect(tokens.map((x) => x.kind)).toEqual(['s', null, 'c']);
  });

  it('пустой текст — без кусков', () => {
    expect(sqlTokens('')).toEqual([]);
  });
});

describe('тип поля со ссылками на схемы', () => {
  const known = new Set(['AdminUserOrg', 'Uuid']);

  it('известная схема — ссылка, остальное — текст', () => {
    expect(typeParts('array<AdminUserOrg>', known)).toEqual([
      { text: 'array<', schema: false },
      { text: 'AdminUserOrg', schema: true },
      { text: '>', schema: false },
    ]);
    expect(typeParts('string', known)).toEqual([{ text: 'string', schema: false }]);
    expect(typeParts('Unknown | Uuid', known)).toEqual([
      { text: 'Unknown | ', schema: false },
      { text: 'Uuid', schema: true },
    ]);
  });
});

describe('ссылка на код продукта', () => {
  it('файл на коммите снимка со строкой', () => {
    expect(codeHref('kutya001/Buhuchet.kg', '280af90', 'packages/api/src/app.ts', 12)).toBe(
      'https://github.com/kutya001/Buhuchet.kg/blob/280af90/packages/api/src/app.ts#L12',
    );
    expect(codeHref('kutya001/Buhuchet.kg', '280af90', 'a/[[...route]]/route.ts', 0)).toBe(
      'https://github.com/kutya001/Buhuchet.kg/blob/280af90/a/%5B%5B...route%5D%5D/route.ts',
    );
  });

  it('репозиторий, коммит или путь не те — ссылки нет', () => {
    expect(codeHref('evil.example/x/y', '280af90', 'a.ts', 1)).toBeNull();
    expect(codeHref('kutya001/Buhuchet.kg', 'main"', 'a.ts', 1)).toBeNull();
    expect(codeHref('kutya001/Buhuchet.kg', '280af90', '../../etc', 1)).toBeNull();
    expect(codeHref('kutya001/Buhuchet.kg', '280af90', '/abs.ts', 1)).toBeNull();
    expect(codeHref('kutya001/Buhuchet.kg', '280af90', '', 1)).toBeNull();
  });

  it('место кода строкой', () => {
    expect(codePlace('a.ts', 5)).toBe('a.ts:5');
    expect(codePlace('a.ts', 0)).toBe('a.ts');
  });
});

describe('высота рамки схемы', () => {
  it('до низа области модуля, не ниже 420', () => {
    expect(frameHeight({ top: 200, bottom: 900, phone: false })).toBe(684);
    expect(frameHeight({ top: 150, bottom: 736, phone: true })).toBe(578);
    expect(frameHeight({ top: 500, bottom: 600, phone: false })).toBe(420);
    expect(frameHeight({ top: -40, bottom: 900, phone: false })).toBe(884);
  });
});

describe('сообщение страницы схемы', () => {
  it('чужое сообщение не разбирается', () => {
    expect(schemaPageMessage(null)).toBeNull();
    expect(schemaPageMessage('ready')).toBeNull();
    expect(schemaPageMessage({ ready: 1 })).toBeNull();
  });

  it('готовность, адрес, метод, полный экран, Esc', () => {
    expect(schemaPageMessage({ tdx: 1, ready: 1 })).toEqual({ ready: true });
    expect(schemaPageMessage({ tdx: 1, hash: '#/d/=users' })).toEqual({ hash: '#/d/=users' });
    expect(schemaPageMessage({ tdx: 1, hash: 'http://x' })).toEqual({ hash: '#/d/core' });
    expect(schemaPageMessage({ tdx: 1, open: 'GET /a' })).toEqual({ open: 'GET /a' });
    expect(schemaPageMessage({ tdx: 1, open: 5 })).toEqual({});
    // Открыть просят только метод: произвольная строка в заголовок окна и в запрос не попадает.
    expect(schemaPageMessage({ tdx: 1, open: 'javascript:alert(1)' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, open: 'GET /a b' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, open: 'POST /admin/users/{id}/block' })).toEqual({
      open: 'POST /admin/users/{id}/block',
    });
    expect(schemaPageMessage({ tdx: 1, full: 0 })).toEqual({ full: false });
    expect(schemaPageMessage({ tdx: 1, full: true })).toEqual({ full: true });
    expect(schemaPageMessage({ tdx: 1, esc: 1 })).toEqual({ esc: true });
  });

  it('окна таблицы, списка значений, функции и другая вкладка — только по имени (блок 1)', () => {
    expect(schemaPageMessage({ tdx: 1, table: 'reports' })).toEqual({ table: 'reports' });
    expect(schemaPageMessage({ tdx: 1, table: 'Robert"); drop' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, table: 5 })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, enum: 'rep_status' })).toEqual({ enum: 'rep_status' });
    expect(schemaPageMessage({ tdx: 1, enum: '<b>' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, fn: 'app.org_ids' })).toEqual({ fn: 'app.org_ids' });
    expect(schemaPageMessage({ tdx: 1, fn: 'app.x(<b>)' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, tab: 'tables' })).toEqual({ tab: 'tables' });
    // Сам холст и чужие вкладки рамка открыть не просит.
    expect(schemaPageMessage({ tdx: 1, tab: 'erd' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, tab: 'db' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, tab: '/app/orgs' })).toEqual({});
  });

  it('«Собрать запрос»: от одной до пяти таблиц именами, мусор отбрасывается (этап 2, П9)', () => {
    expect(schemaPageMessage({ tdx: 1, build: ['reports', 'contractors'] })).toEqual({
      build: ['reports', 'contractors'],
    });
    expect(schemaPageMessage({ tdx: 1, build: [] })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: 'reports' })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: ['a', 'b', 'c', 'd', 'e', 'f'] })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: ['reports', 5] })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: ['Reports'] })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: ['reports; drop table x'] })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: ['public.reports'] })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: ['a'.repeat(64)] })).toEqual({});
    expect(schemaPageMessage({ tdx: 1, build: [{ toString: () => 'reports' }] })).toEqual({});
  });
});
