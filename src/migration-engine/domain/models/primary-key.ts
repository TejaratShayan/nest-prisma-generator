export interface PrimaryKeyProperties {
  columnNames: string[];
  constraintName?: string;
}

export class PrimaryKey {
  readonly columnNames: readonly string[];
  readonly constraintName?: string;

  constructor(props: PrimaryKeyProperties) {
    this.columnNames = Object.freeze([...props.columnNames]);
    this.constraintName = props.constraintName;
  }

  get isComposite(): boolean {
    return this.columnNames.length > 1;
  }
}
