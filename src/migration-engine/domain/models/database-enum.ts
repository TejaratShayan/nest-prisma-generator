import { EnumValue } from './enum-value';

export interface DatabaseEnumProperties {
  name: string;
  values: EnumValue[];
  schemaName?: string;
}

export class DatabaseEnum {
  readonly name: string;
  readonly values: readonly EnumValue[];
  readonly schemaName?: string;

  constructor(props: DatabaseEnumProperties) {
    this.name = props.name;
    this.values = Object.freeze([...props.values]);
    this.schemaName = props.schemaName;
  }

  get valueNames(): readonly string[] {
    return this.values.map((v) => v.name);
  }
}
