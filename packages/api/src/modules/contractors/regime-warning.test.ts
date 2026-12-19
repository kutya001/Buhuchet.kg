import { schema } from '@buhuchet/db';
import { databaseAvailable, seedAllPlatformDictionaries } from '@buhuchet/db/testing';
import { Contractor, ContractorList, ContractorSummary } from '@buhuchet/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiRequest, createStaffFixture, signIn, TEST_PASSWORD } from '../../testing';

type Fixture = Awaited<ReturnType<typeof createStaffFixture>>;

/*
 * Доработки 19.12.2026, П10 (прототип v211 regWarn): режим не подходит импортёру или экспортёру —
 * предупреждение в карточке, значок и фильтр в списке, плашка «Режим не подходит»; область «Свои
 * контрагенты» и чужая организация не видны.
 */
describe.skipIf(!databaseAvailable())(
  'Контрагенты: режим не подходит импортёру или экспортёру (доработки 19.12.2026, П10)',
  () => {
    let f: Fixture;
    let owner: string;
    let acc: string;
    let ownerB: string;
    let cpPatent = '';
    let cpZero = '';
    let cpOnr = '';
    let cpB = '';

    const employee = (login: string) => f.people[login]!.employeeId;
    const get = async (cookie: string, path: string) => {
      const res = await apiRequest(f.app, 'GET', path, cookie);
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json();
    };
    const list = async (cookie: string, query = '') =>
      ContractorList.parse(await get(cookie, `/api/contractors?size=all${query}`));
    const filter = (value: unknown) => `&filters=${encodeURIComponent(JSON.stringify(value))}`;

    async function contractor(
      orgId: string,
      name: string,
      inn: string,
      bases: string[],
      values: Partial<typeof schema.contractors.$inferInsert> = {},
    ) {
      const [row] = await f.t.admin.db
        .insert(schema.contractors)
        .values({
          orgId,
          name,
          inn,
          phone: '+996505890076',
          formCode: 'ФС-01',
          regimeCode: 'РЕЖ-01',
          gked: '46.34.0',
          startDate: '2026-01-15',
          ...values,
        })
        .returning({ id: schema.contractors.id });
      if (bases.length) {
        await f.t.admin.db
          .insert(schema.contractorBases)
          .values(bases.map((baseCode) => ({ orgId, contractorId: row!.id, baseCode })));
      }
      return row!.id;
    }

    beforeAll(async () => {
      f = await createStaffFixture();
      await seedAllPlatformDictionaries(f.t.admin.db);
      [owner, acc, ownerB] = await Promise.all([
        signIn(f.app, 'owner-a', TEST_PASSWORD),
        signIn(f.app, 'acc-a', TEST_PASSWORD),
        signIn(f.app, 'owner-b', TEST_PASSWORD),
      ]);
      cpPatent = await contractor(f.a.orgId, 'ИП Патент', '20101199000201', ['importOther'], {
        formCode: 'ФС-02',
        regimeCode: 'РЕЖ-02',
        responsibleEmployeeId: employee('acc-a'),
      });
      cpZero = await contractor(f.a.orgId, 'ИП Ноль', '20101199000202', ['exportEAEU'], {
        formCode: 'ФС-02',
        regimeCode: 'РЕЖ-03',
        responsibleEmployeeId: employee('chief-a'),
      });
      // Действующее назначение единого налога по ставке ЕНС-15 (0 %).
      await f.t.admin.db.insert(schema.assignments).values({
        orgId: f.a.orgId,
        contractorId: cpZero,
        reportTypeCode: 'enq',
        fromMonth: '2026-07-01',
        enRates: [{ code: 'ЕНС-15', variant: null }],
      });
      cpOnr = await contractor(f.a.orgId, 'ОсОО «Импорт»', '03744097401861', ['importEAEU'], {
        responsibleEmployeeId: employee('acc-a'),
      });
      cpB = await contractor(f.b.orgId, 'ИП Чужой', '20101199000203', ['importEAEU'], {
        formCode: 'ФС-02',
        regimeCode: 'РЕЖ-02',
        responsibleEmployeeId: employee('acc-b'),
      });
    });

    afterAll(async () => {
      await f?.t.drop();
    });

    it('карточка: текст предупреждения рядом с режимом; без него — нет', async () => {
      const patent = Contractor.parse(await get(owner, `/api/contractors/${cpPatent}`));
      expect(patent.regimeWarning).toBe(
        'Режим «Патент» не подходит импортёру (ст. 416 ч. 4 п. 2 НК). Проверьте режим или основание',
      );
      const zero = Contractor.parse(await get(owner, `/api/contractors/${cpZero}`));
      expect(zero.regimeWarning).toBe(
        'Режим «Единый налог 0 %» не подходит экспортёру (ст. 423 ч. 1 п. 1 «а» и ч. 8 НК). Проверьте режим или основание',
      );
      const onr = Contractor.parse(await get(owner, `/api/contractors/${cpOnr}`));
      expect(onr.regimeWarning).toBeNull();
    });

    it('список: подсказка у режима, фильтр «Режим не подходит импортёру или экспортёру», плашка', async () => {
      const all = await list(owner);
      const warn = (id: string) => all.items.find((r) => r.id === id)?.regimeWarning;
      expect(warn(cpPatent)).toContain('не подходит импортёру');
      expect(warn(cpZero)).toContain('не подходит экспортёру');
      expect(warn(cpOnr)).toBeNull();
      const only = await list(owner, filter({ regimeWarn: { type: 'enum', vals: ['yes'] } }));
      expect(only.items.map((r) => r.id).sort()).toEqual([cpPatent, cpZero].sort());
      const s = ContractorSummary.parse(await get(owner, '/api/contractors/summary'));
      expect(s.regimeWarn).toBe(2);
    });

    it('«Свои контрагенты» — только свои; чужая организация не видна', async () => {
      const mine = await list(acc, filter({ regimeWarn: { type: 'enum', vals: ['yes'] } }));
      expect(mine.items.map((r) => r.id)).toEqual([cpPatent]);
      const s = ContractorSummary.parse(await get(acc, '/api/contractors/summary'));
      expect(s.regimeWarn).toBe(1);
      const b = ContractorSummary.parse(await get(ownerB, '/api/contractors/summary'));
      expect(b.regimeWarn).toBe(1);
      const bList = await list(ownerB, filter({ regimeWarn: { type: 'enum', vals: ['yes'] } }));
      expect(bList.items.map((r) => r.id)).toEqual([cpB]);
    });
  },
);
