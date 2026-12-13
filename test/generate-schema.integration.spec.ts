import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { generateSchema, PrismaGenerator, loadEntities } from '../src';
import type { EntitySchema } from '../src';

describe('standalone schema generation', () => {
  it('generates models, enum and trigger SQL for the configured schema', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nest-prisma-'));
    try {
      const entity: EntitySchema = {
        name: 'Invoice', table: 'invoices',
        fields: [
          { name: 'id', type: 'uuid', primary: true, default: 'uuid' },
          { name: 'version', type: 'int' },
          { name: 'amount', type: 'decimal', precision: 18, scale: 4 },
        ],
        options: { history: true },
      };
      fs.writeFileSync(path.join(dir, 'invoice.json'), JSON.stringify(entity));
      const output = path.join(dir, 'generated', 'schema.prisma');
      const schema = generateSchema({ schemasDir: dir, output, schema: 'example_app' });
      expect(schema).toContain('schemas  = ["example_app"]');
      expect(schema).toContain('model InvoiceHistory');
      expect(schema).toContain('enum HistoryOperation');
      expect(schema).not.toContain('@@schema("gateway")');
      expect(schema).toContain('@@schema("example_app")');
      expect(fs.readFileSync(output, 'utf8').replace(/\r\n/g, '\n')).toBe(schema.replace(/\r\n/g, '\n'));
      const sql = new PrismaGenerator({ schema: 'example_app', schemasDir: dir }).generateAllTriggers(loadEntities(dir));
      expect(sql).toContain('SET search_path TO "example_app"');
      expect(sql).toContain('INSERT INTO "example_app".invoices');
      expect(sql).not.toContain('gateway.');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsafe schema identifiers', () => {
    expect(() => new PrismaGenerator({ schema: 'bad; DROP SCHEMA x' })).toThrow();
  });
});
