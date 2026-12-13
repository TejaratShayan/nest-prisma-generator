import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { Parser } from '../../parser';
import { MigrationFileBuilder } from '../builders';
import { MigrationTriggerGenerator } from '../services/trigger-generator';

/**
 * The front door and the back door of the chain: what reads `tools/schemas/*.entity.ts`, what
 * shapes the migration file, and what writes the history triggers. All three were untested.
 */
describe('Parser', () => {
  const parser = new Parser();
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-parser-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string): string {
    const file = path.join(dir, name);
    fs.writeFileSync(file, content);
    return file;
  }

  it('reads a .json entity', () => {
    const file = write(
      'widget.json',
      JSON.stringify({
        name: 'Widget',
        table: 'widgets',
        fields: [{ name: 'id', type: 'uuid', primary: true }],
      }),
    );

    expect(parser.parse(file)).toMatchObject({
      name: 'Widget',
      table: 'widgets',
    });
  });

  it('reads a .entity.ts default export', () => {
    const file = write(
      'widget.entity.ts',
      `module.exports = { default: {
         name: 'Widget', table: 'widgets',
         fields: [{ name: 'id', type: 'uuid', primary: true }],
       } };`,
    );

    expect(parser.parse(file)).toMatchObject({ table: 'widgets' });
  });

  /**
   * `parseEntityTs` busts `require.cache` so a schema edited during a watch run is re-read. That
   * cannot be exercised here: the runner keeps its own module registry, so `delete require.cache[...]`
   * has no effect inside a test and the stale copy comes back regardless. What IS worth pinning
   * is that reading the same file twice is harmless.
   */
  it('reads the same entity twice without complaint', () => {
    const file = write(
      'widget.entity.ts',
      `module.exports = { default: {
         name: 'Widget', table: 'widgets',
         fields: [{ name: 'id', type: 'uuid', primary: true }],
       } };`,
    );

    expect(parser.parse(file)).toEqual(parser.parse(file));
  });

  it('refuses a file type it does not understand', () => {
    const file = write('widget.yaml', 'name: Widget');

    expect(() => parser.parse(file)).toThrow('Unsupported file type');
  });

  it.each([
    [
      'a missing name',
      { table: 'widgets', fields: [{ name: 'id', type: 'uuid' }] },
      'Entity name is required',
    ],
    [
      'a missing table',
      { name: 'Widget', fields: [{ name: 'id', type: 'uuid' }] },
      'Table name is required',
    ],
    [
      'no fields',
      { name: 'Widget', table: 'widgets', fields: [] },
      'at least one field',
    ],
  ])('refuses %s', (_name, entity, message) => {
    const file = write('widget.json', JSON.stringify(entity));

    expect(() => parser.parse(file)).toThrow(message);
  });
});

describe('MigrationFileBuilder', () => {
  const builder = new MigrationFileBuilder();

  it('puts the UP section first and the rollback in a comment block', () => {
    const file = builder.build('CREATE TABLE a();', 'DROP TABLE a;');

    expect(file.indexOf('-- UP')).toBeLessThan(file.indexOf('/* ROLLBACK'));
    expect(file.indexOf('CREATE TABLE a();')).toBeLessThan(
      file.indexOf('/* ROLLBACK'),
    );
  });

  /**
   * The rollback is commented out on purpose: `applyMigrations` sends the whole file to Postgres,
   * so an uncommented rollback would undo the migration in the same breath.
   */
  it('leaves the rollback commented, so applying the file cannot run it', () => {
    const file = builder.build('CREATE TABLE a();', 'DROP TABLE a;');

    const rollbackPart = file.slice(file.indexOf('/* ROLLBACK'));
    expect(rollbackPart).toContain('DROP TABLE a;');
    expect(rollbackPart.trimEnd().endsWith('*/')).toBe(true);
  });

  it('still closes the comment when there is no rollback', () => {
    const file = builder.build('CREATE TABLE a();', '');

    expect(file).toContain('/* ROLLBACK');
    expect(file.trimEnd().endsWith('*/')).toBe(true);
  });

  it('ends with a newline', () => {
    expect(builder.build('SELECT 1;', 'SELECT 2;').endsWith('\n')).toBe(true);
  });
});

describe('MigrationTriggerGenerator', () => {
  let dir: string;
  let generator: MigrationTriggerGenerator;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nest-trigger-'));
    for (const [name, table, history] of [
      ['Factor', 'factors', true], ['PaymentOrder', 'payment_orders', true],
      ['PaymentOrderFactor', 'payment_order_factors', false],
    ] as const) {
      fs.writeFileSync(path.join(dir, table + '.json'), JSON.stringify({
        name, table, fields: [{ name: 'id', type: 'uuid', primary: true }, {name:'version',type:'int'}],
        options: { history },
      }));
    }
    generator = new MigrationTriggerGenerator(dir, 'gateway');
  });
  afterEach(() => fs.rmSync(dir, {recursive:true,force:true}));

  it('writes nothing when no table changed', () => {
    expect(generator.generate([])).toEqual({ upSql: '', rollbackSql: '' });
  });

  it('writes nothing for a table that keeps no history', () => {
    // payment_order_factors is declared history: false.
    expect(generator.generate(['payment_order_factors']).upSql).toBe('');
  });

  it('writes triggers for a table that keeps history', () => {
    const output = generator.generate(['factors']);

    expect(output.upSql).toContain('factors');
    expect(output.upSql.toUpperCase()).toContain('TRIGGER');
  });

  it('writes a rollback that drops what it created', () => {
    const output = generator.generate(['factors']);

    expect(output.rollbackSql.toUpperCase()).toContain('DROP');
  });

  it('ignores a table that does not exist', () => {
    expect(generator.generate(['no_such_table']).upSql).toBe('');
  });

  it('is driven by supplied schemas, so a history entity keeps its triggers', () => {
    // If this ever goes quiet, history stopped being enforced at the database.
    expect(generator.generate(['payment_orders']).upSql).not.toBe('');
  });
});
