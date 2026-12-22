import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  defineEntity,
  generateSchema,
  loadEntities,
  Parser,
  PrismaGenerator,
  TemplateEngine,
} from '../src';
import type { EntitySchema, FieldType } from '../src';

describe('Parser & loadEntities — edge cases and adversarial inputs', () => {
  const parser = new Parser();
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npg-parser-edge-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string): string {
    const file = path.join(dir, name);
    fs.writeFileSync(file, content, 'utf8');
    return file;
  }

  it('rejects null JSON payload cleanly without TypeError', () => {
    const file = write('null.json', 'null');
    expect(() => parser.parse(file)).toThrow('Entity name is required');
  });

  it('rejects missing fields property cleanly without TypeError', () => {
    const file = write(
      'nofields.json',
      JSON.stringify({ name: 'Broken', table: 'broken' }),
    );
    expect(() => parser.parse(file)).toThrow('at least one field');
  });

  it('rejects non-array fields property cleanly', () => {
    const file = write(
      'badfields.json',
      JSON.stringify({ name: 'Broken', table: 'broken', fields: 'not-an-array' }),
    );
    expect(() => parser.parse(file)).toThrow('at least one field');
  });

  it('loads entities in deterministic sorted filename order and prefers .entity.ts over .json', () => {
    write(
      'z_zebra.json',
      JSON.stringify({
        name: 'Zebra',
        table: 'zebras',
        fields: [{ name: 'id', type: 'uuid', primary: true }],
      }),
    );
    write(
      'a_alpha.json',
      JSON.stringify({
        name: 'Alpha',
        table: 'alphas_json',
        fields: [{ name: 'id', type: 'uuid', primary: true }],
      }),
    );
    write(
      'a_alpha.entity.ts',
      `module.exports = { default: { name: 'Alpha', table: 'alphas_ts', fields: [{ name: 'id', type: 'uuid', primary: true }] } };`,
    );
    write('.hidden.json', JSON.stringify({ name: 'Hidden', table: 'hidden', fields: [{ name: 'id', type: 'uuid' }] }));
    write('README.txt', 'ignored');

    const loaded = loadEntities(dir);
    expect(loaded.map((e) => [e.name, e.table])).toEqual([
      ['Alpha', 'alphas_ts'],
      ['Zebra', 'zebras'],
    ]);
  });

  it('generateSchema creates nested output directories and fails on empty schemasDir', () => {
    expect(() =>
      generateSchema({
        schemasDir: dir,
        output: path.join(dir, 'nested', 'dir', 'schema.prisma'),
        schema: 'app_schema',
      }),
    ).toThrow('No entity descriptors found');

    write(
      'item.json',
      JSON.stringify(
        defineEntity({
          name: 'Item',
          table: 'items',
          fields: [
            { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
            { name: 'title', type: 'string', length: 120 },
          ],
          options: { history: true },
        }),
      ),
    );

    const outFile = path.join(dir, 'deep', 'nested', 'schema.prisma');
    const content = generateSchema({
      schemasDir: dir,
      output: outFile,
      schema: 'app_schema',
    });

    expect(fs.existsSync(outFile)).toBe(true);
    expect(content).toContain('model Item {');
    expect(content).toContain('model ItemHistory {');
    expect(content).toContain('enum HistoryOperation {');
    expect(content).toContain('@@schema("app_schema")');
  });

  it('supports custom .base-history.json configuration', () => {
    write(
      '.base-history.json',
      JSON.stringify({
        tableSuffix: '_audit_log',
        fields: [
          { name: 'historyId', type: 'uuid', primary: true, default: 'uuid' },
          { name: 'version', type: 'int' },
        ],
        modelAttributes: ['@@unique([entityId, version])'],
        triggers: {
          preventDirectWrite: true,
          autoVersion: true,
          upsert: true,
          deferrableFk: true,
        },
      }),
    );

    const gen = new PrismaGenerator({ schema: 'audit', schemasDir: dir });
    const entity: EntitySchema = {
      name: 'Order',
      table: 'orders',
      fields: [
        { name: 'id', type: 'uuid', primary: true },
        { name: 'total', type: 'int' },
      ],
      options: { history: true },
    };

    const hist = gen.generateHistoryModel(entity, [entity]);
    expect(hist?.table).toBe('orders_audit_log');
    expect(gen.generateTriggers(entity)).toContain('orders_audit_log');
  });
});

describe('PrismaGenerator — strict edge cases and regression suite', () => {
  const gen = new PrismaGenerator({ schema: 'app_core' });

  it('validates schema identifier and legacyMigrationSetting strictly', () => {
    for (const bad of ['', 'UPPER', '1leading', 'a-b', 'a;DROP', 'a'.repeat(64)]) {
      expect(() => new PrismaGenerator({ schema: bad })).toThrow('Invalid PostgreSQL schema identifier');
    }
    for (const badSetting of ['', 'no_dot', 'bad..dot', 'a.B', "a.b';DROP"]) {
      expect(
        () => new PrismaGenerator({ schema: 'valid_schema', legacyMigrationSetting: badSetting }),
      ).toThrow('Invalid legacy migration setting');
    }
    expect(
      new PrismaGenerator({ schema: 'valid_schema', legacyMigrationSetting: 'custom.flag_name' })
        .legacyMigrationSetting,
    ).toBe('custom.flag_name');
  });

  it('maps every supported FieldType and rejects unknown types', () => {
    const cases: Array<[FieldType, string]> = [
      ['string', 'String'],
      ['text', 'String'],
      ['boolean', 'Boolean'],
      ['int', 'Int'],
      ['bigint', 'BigInt'],
      ['float', 'Float'],
      ['decimal', 'Decimal'],
      ['uuid', 'String'],
      ['date', 'DateTime'],
      ['datetime', 'DateTime'],
      ['json', 'Json'],
    ];

    const entity: EntitySchema = {
      name: 'AllTypes',
      table: 'all_types',
      fields: [
        { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
        ...cases.map(([type], idx) => ({
          name: `f_${idx}_${type}`,
          type,
          ...(type === 'string' ? { length: 50 } : {}),
          ...(type === 'decimal' ? { precision: 12, scale: 2 } : {}),
        })),
      ],
    };

    const model = gen.generate(entity, [entity]);
    for (let i = 0; i < cases.length; i++) {
      const [type, expected] = cases[i];
      const f = model.fields.find((x) => x.name === `f_${i}_${type}`);
      expect(f?.type).toBe(expected);
      if (type === 'string') expect(f?.attributesString).toContain('@db.VarChar(50)');
      if (type === 'text') expect(f?.attributesString).toContain('@db.Text');
      if (type === 'date') expect(f?.attributesString).toContain('@db.Date');
      if (type === 'decimal') expect(f?.attributesString).toContain('@db.Decimal(12, 2)');
    }

    expect(() =>
      gen.generate(
        {
          name: 'Bad',
          table: 'bad',
          fields: [{ name: 'x', type: 'blob' as FieldType }],
        },
        [],
      ),
    ).toThrow('Unknown type: blob');
  });

  it('escapes quotes and backslashes in string default values', () => {
    const entity: EntitySchema = {
      name: 'Note',
      table: 'notes',
      fields: [
        { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
        { name: 'label', type: 'string', default: 'say "hi" \\ bye' },
        { name: 'status', type: 'enum', enumName: 'NoteStatus', default: 'OPEN' },
      ],
      enums: [{ name: 'NoteStatus', values: ['OPEN', 'CLOSED'] }],
    };

    const model = gen.generate(entity, [entity]);
    const label = model.fields.find((f) => f.name === 'label');
    const status = model.fields.find((f) => f.name === 'status');

    expect(label?.attributesString).toBe('@default("say \\"hi\\" \\\\ bye")');
    expect(status?.attributesString).toBe('@default(OPEN)');
  });

  it('does not duplicate implicit relation FK field when also listed in entity.fields (e.g. for nullable)', () => {
    const owner: EntitySchema = {
      name: 'Owner',
      table: 'owners',
      fields: [{ name: 'id', type: 'uuid', primary: true }],
    };
    const item: EntitySchema = {
      name: 'Item',
      table: 'items',
      fields: [
        { name: 'id', type: 'uuid', primary: true },
        { name: 'ownerId', type: 'uuid', nullable: true },
      ],
      relations: [
        { name: 'owner', type: 'many-to-one', target: 'Owner' },
      ],
      options: { history: true },
    };

    const mainModel = gen.generate(item, [owner, item]);
    const mainOwnerIds = mainModel.fields.filter((f) => f.name === 'ownerId');
    expect(mainOwnerIds).toHaveLength(1);
    expect(mainOwnerIds[0].nullable).toBe(true);
    expect(mainModel.fields.find((f) => f.name === 'owner')?.nullable).toBe(true);

    const histModel = gen.generateHistoryModel(item, [owner, item])!;
    const histOwnerIds = histModel.fields.filter((f) => f.name === 'ownerId');
    expect(histOwnerIds).toHaveLength(1);
    expect(histOwnerIds[0].nullable).toBe(true);
  });

  it('includes implicit owning relation FK in history upsert trigger SQL', () => {
    const item: EntitySchema = {
      name: 'Item',
      table: 'items',
      fields: [
        { name: 'id', type: 'uuid', primary: true },
        { name: 'title', type: 'string' },
      ],
      relations: [
        { name: 'owner', type: 'many-to-one', target: 'Owner' },
        { name: 'children', type: 'one-to-many', target: 'Child', mappedBy: 'item' },
      ],
      options: { history: true },
    };

    const sql = gen.generateTriggers(item);
    expect(sql).toContain('"ownerId"');
    expect(sql).toContain('NEW."ownerId"');
    expect(sql).toContain('"ownerId" = EXCLUDED."ownerId"');
    expect(sql).not.toContain('childrenId');
  });

  it('does not duplicate deletedAt when softDelete is true and deletedAt is already in fields', () => {
    const entity: EntitySchema = {
      name: 'Item',
      table: 'items',
      fields: [
        { name: 'id', type: 'uuid', primary: true },
        { name: 'deletedAt', type: 'datetime', nullable: true },
      ],
      options: { history: true, softDelete: true },
    };

    const main = gen.generate(entity, [entity]);
    const hist = gen.generateHistoryModel(entity, [entity])!;
    const sql = gen.generateTriggers(entity);

    expect(main.fields.filter((f) => f.name === 'deletedAt')).toHaveLength(1);
    expect(hist.fields.filter((f) => f.name === 'deletedAt')).toHaveLength(1);
    expect(sql.match(/NEW\."deletedAt"/g)).toHaveLength(1);
  });

  it('generates valid ON CONFLICT DO NOTHING when a history entity has only a primary key column', () => {
    const pkOnly: EntitySchema = {
      name: 'Marker',
      table: 'markers',
      fields: [{ name: 'id', type: 'uuid', primary: true }],
      options: { history: true, softDelete: false },
    };

    const sql = gen.generateTriggers(pkOnly);
    expect(sql).toContain('ON CONFLICT ("id") DO NOTHING;');
    expect(sql).not.toContain('DO UPDATE SET');
  });

  it('allows uniqueWhere to reference an owning relation FK not listed in entity.fields', () => {
    const entity: EntitySchema = {
      name: 'Membership',
      table: 'memberships',
      fields: [{ name: 'id', type: 'uuid', primary: true }],
      relations: [
        { name: 'tenant', type: 'many-to-one', target: 'Tenant' },
        { name: 'member', type: 'many-to-one', target: 'User', foreignKey: 'userId' },
      ],
      uniqueWhere: [
        { fields: ['tenantId', 'userId'], where: '"deletedAt" IS NULL' },
      ],
      options: { softDelete: true },
    };

    const model = gen.generate(entity, [entity]);
    expect(model.documentation).toEqual([
      '@uniqueWhere {"name":"memberships_tenantId_userId_partial_key","fields":["tenantId","userId"],"where":"\\"deletedAt\\" IS NULL"}',
    ]);
  });

  it('combines entity.unique and entity.options.uniqueFields and throws if history entity lacks PK', () => {
    const entity: EntitySchema = {
      name: 'Duo',
      table: 'duos',
      fields: [
        { name: 'id', type: 'uuid', primary: true },
        { name: 'a', type: 'string' },
        { name: 'b', type: 'string' },
      ],
      unique: [['a', 'b']],
      options: { uniqueFields: [['b', 'a']] },
    };

    const model = gen.generate(entity, [entity]);
    expect(model.modelAttributes).toEqual([
      '@@unique([a, b])',
      '@@unique([b, a])',
    ]);

    const noPk: EntitySchema = {
      name: 'NoPk',
      table: 'no_pk',
      fields: [{ name: 'a', type: 'string' }],
      options: { history: true },
    };
    expect(() => gen.generateHistoryModel(noPk, [noPk])).toThrow('must have a primary key');
  });

  it('renders model.hbs without HTML-escaping quotes in attributes or doc tags', () => {
    const engine = new TemplateEngine();
    const model = gen.generate(
      {
        name: 'Widget',
        table: 'widgets',
        fields: [
          { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
          { name: 'tag', type: 'string', default: 'a&b<c>' },
        ],
        uniqueWhere: [{ fields: ['tag'], where: '"tag" <> \'x\'' }],
      },
      [],
    );

    const rendered = engine.render(
      path.resolve(__dirname, '../src/templates/model.hbs'),
      model,
    );
    expect(rendered).toContain('@default("a&b<c>")');
    expect(rendered).not.toContain('&quot;');
    expect(rendered).not.toContain('&amp;');
  });
});
