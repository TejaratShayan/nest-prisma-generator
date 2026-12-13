import { Schema } from './schema';

export interface DatabaseSchemaProperties {
  schemas?: Schema[];
}

export class DatabaseSchema {
  readonly schemas: ReadonlyMap<string, Schema>;

  constructor(props: DatabaseSchemaProperties = {}) {
    this.schemas = new Map((props.schemas ?? []).map((s) => [s.name, s]));
  }

  get schemaList(): readonly Schema[] {
    return [...this.schemas.values()];
  }

  get allTables(): readonly {
    schema: Schema;
    table: import('./table').Table;
  }[] {
    const result: { schema: Schema; table: import('./table').Table }[] = [];
    for (const schema of this.schemas.values()) {
      for (const table of schema.tableList) {
        result.push({ schema, table });
      }
    }
    return result;
  }

  getSchema(name: string): Schema | undefined {
    return this.schemas.get(name);
  }

  getDefaultSchema(): Schema | undefined {
    if (this.schemas.size === 0) return undefined;

    const first = this.schemas.values().next().value as Schema;
    if (first) return first;

    return undefined;
  }
}

export const EMPTY_SCHEMA = new DatabaseSchema();
