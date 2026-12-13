import { ColumnType } from './column-type';
import { DefaultValue } from './default-value';

export interface ColumnProperties {
  name: string;
  columnType: ColumnType;
  isNullable: boolean;
  defaultValue?: DefaultValue;
  isIdentity: boolean;
  isArray: boolean;
}

export class Column {
  readonly name: string;
  readonly columnType: ColumnType;
  readonly isNullable: boolean;
  readonly defaultValue?: DefaultValue;
  readonly isIdentity: boolean;
  readonly isArray: boolean;

  constructor(props: ColumnProperties) {
    this.name = props.name;
    this.columnType = props.columnType;
    this.isNullable = props.isNullable;
    this.defaultValue = props.defaultValue;
    this.isIdentity = props.isIdentity;
    this.isArray = props.isArray;
  }
}
