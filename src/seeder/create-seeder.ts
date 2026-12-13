import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {seederClassName} from './seeder-class';
export function createSeeder(seedersDir: string, name: string, schema: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error('Invalid seeder name');
  if (typeof schema !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid schema');
  const timestamp = new Date().toISOString().replace(/[-:T]/g,'').slice(0,14);
  const dir = resolve(seedersDir, timestamp+'_'+name);
  mkdirSync(dir,{recursive:true});
  const file = resolve(dir,'seed.ts');
  writeFileSync(file, "import { BaseSeeder } from '@nest-infra/prisma-generator';\nimport { createPrismaClient } from '../prisma-client';\n\nexport class "+seederClassName(name)+" extends BaseSeeder<ReturnType<typeof createPrismaClient>> {\n  constructor() { super(createPrismaClient(), "+JSON.stringify(schema)+"); }\n  async run(): Promise<void> {}\n}\n", {flag:'wx'});
  return file;
}
