import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { EntitySchema } from './types';

export class Parser {
  parse(filePath: string): EntitySchema {
    const ext = path.extname(filePath);

    if (ext === '.json') {
      return this.parseJson(filePath);
    }

    if (ext === '.ts') {
      return this.parseEntityTs(filePath);
    }

    throw new Error(`Unsupported file type: ${ext}`);
  }

  private parseJson(filePath: string): EntitySchema {
    const content = readFileSync(filePath, 'utf8');
    const entity = JSON.parse(content) as EntitySchema;
    this.validate(entity);
    return entity;
  }

  private parseEntityTs(filePath: string): EntitySchema {
    delete require.cache[require.resolve(filePath)];

    const mod = require(filePath);
    const entity = (mod.default || mod) as EntitySchema;
    this.validate(entity);
    return entity;
  }

  private validate(entity: EntitySchema) {
    if (!entity || typeof entity !== 'object') {
      throw new Error('Entity name is required');
    }

    if (!entity.name) {
      throw new Error('Entity name is required');
    }

    if (!entity.table) {
      throw new Error('Table name is required');
    }

    if (!Array.isArray(entity.fields) || entity.fields.length === 0) {
      throw new Error('Entity must have at least one field');
    }
  }
}
