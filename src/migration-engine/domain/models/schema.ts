import { DatabaseEnum } from './database-enum';
import { Table } from './table';

export interface SchemaProperties {
  name: string;
  tables?: Table[];
  enums?: DatabaseEnum[];
}

export class Schema {
  readonly name: string;
  readonly tables: ReadonlyMap<string, Table>;
  readonly enums: ReadonlyMap<string, DatabaseEnum>;

  constructor(props: SchemaProperties) {
    this.name = props.name;
    this.tables = new Map((props.tables ?? []).map((t) => [t.name, t]));
    this.enums = new Map((props.enums ?? []).map((e) => [e.name, e]));
  }

  get tableList(): readonly Table[] {
    return [...this.tables.values()];
  }

  get enumList(): readonly DatabaseEnum[] {
    return [...this.enums.values()];
  }

  getTable(name: string): Table | undefined {
    return this.tables.get(name);
  }

  hasTable(name: string): boolean {
    return this.tables.has(name);
  }

  getEnum(name: string): DatabaseEnum | undefined {
    return this.enums.get(name);
  }
}
