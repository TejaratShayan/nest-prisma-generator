import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Parser } from './parser';
import { PrismaGenerator, PrismaGeneratorOptions } from './prisma.generator';
import { TemplateEngine } from './template.engin';
import { EntitySchema } from './types';

export interface GenerateSchemaOptions extends PrismaGeneratorOptions {
  schemasDir: string;
  output: string;
  templatesDir?: string;
}

export function loadEntities(schemasDir: string): EntitySchema[] {
  const parser = new Parser();
  const entries = new Map<string, { entity: EntitySchema; isTs: boolean }>();
  for (const name of fs.readdirSync(schemasDir).sort()) {
    if (name.startsWith('.') || !(name.endsWith('.json') || name.endsWith('.entity.ts'))) continue;
    const entity = parser.parse(path.resolve(schemasDir, name));
    const isTs = name.endsWith('.entity.ts');
    const previous = entries.get(entity.name);
    if (!previous || (!previous.isTs && isTs)) entries.set(entity.name, { entity, isTs });
  }
  return Array.from(entries.values(), entry => entry.entity);
}

export function generateSchema(options: GenerateSchemaOptions): string {
  const generator = new PrismaGenerator(options);
  const engine = new TemplateEngine();
  const templates = options.templatesDir ?? path.resolve(__dirname, '..', 'src', 'templates');
  const entities = loadEntities(options.schemasDir);
  if (entities.length === 0) throw new Error('No entity descriptors found');
  const models = entities.flatMap(entity => {
    const main = generator.generate(entity, entities);
    const history = generator.generateHistoryModel(entity, entities);
    return history ? [main, history] : [main];
  }).map(model => engine.render(path.join(templates, 'model.hbs'), model)).join('\n\n');
  const schema = engine.render(path.join(templates, 'schema.hbs'), {
    schema: generator.schema, enums: generator.generateEnums(entities) || null, models,
  });
  fs.mkdirSync(path.dirname(path.resolve(options.output)), { recursive: true });
  fs.writeFileSync(options.output, schema.replace(/\r?\n/g, os.EOL));
  return schema;
}
