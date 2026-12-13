export interface IndexProperties {
  columnNames: string[];
  isUnique: boolean;
  indexName?: string;
  /** Partial index predicate (raw SQL); absent for a full index. */
  where?: string;
}

/**
 * A table index. The barrel used to re-export `Index` from itself (`./index`), so this class did
 * not exist and no index could ever be built; it lives in its own file now.
 */
export class Index {
  readonly columnNames: readonly string[];
  readonly isUnique: boolean;
  readonly indexName?: string;
  readonly where?: string;

  constructor(props: IndexProperties) {
    this.columnNames = Object.freeze([...props.columnNames]);
    this.isUnique = props.isUnique;
    this.indexName = props.indexName;
    this.where = props.where;
  }
}

export function indexEquals(a: Index, b: Index): boolean {
  return (
    a.isUnique === b.isUnique &&
    (a.where ?? '') === (b.where ?? '') &&
    a.columnNames.length === b.columnNames.length &&
    a.columnNames.every((c, i) => c === b.columnNames[i])
  );
}
