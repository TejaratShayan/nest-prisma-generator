/**
 * What a {@link UniqueConstraint} is built from.
 *
 * @example
 * const props: UniqueConstraintProperties = { columnNames: ['productId', 'slug'] };
 */
export interface UniqueConstraintProperties {
  /** The constrained columns, in order. */
  columnNames: string[];
  /**
   * The constraint's name when the schema gives it one (`@unique` on a field, a named
   * `@@unique`); left out for an unnamed `@@unique`, which gets {@link uniqueConstraintName}'s.
   */
  constraintName?: string;
}

/**
 * A unique constraint of one table, as the parser reads it from `schema.prisma` and the differ
 * compares it.
 *
 * @example
 * const unique = new UniqueConstraint({ columnNames: ['productId', 'slug'] });
 * uniqueConstraintName('product_chains', unique); // 'product_chains_productId_slug_key'
 */
export class UniqueConstraint {
  readonly columnNames: readonly string[];
  readonly constraintName?: string;

  constructor(props: UniqueConstraintProperties) {
    this.columnNames = Object.freeze([...props.columnNames]);
    this.constraintName = props.constraintName;
  }
}

/**
 * The name a unique constraint has in the database: its own when it has one, else Prisma's
 * convention `<table>_<column>_<column>..._key`.
 *
 * It is the ONE place that default is built: the UP statement that creates the constraint and the
 * ROLLBACK statement that drops it both call it, so the rollback drops exactly what the migration
 * created. (The rollback used to build `<table>_key` on its own, so the rollback of an unnamed
 * composite `@@unique` dropped a constraint that never existed and left the real one in place.)
 *
 * @param tableName - The table the constraint belongs to (without its schema).
 * @param constraint - The constraint.
 * @returns The constraint's name.
 *
 * @example
 * uniqueConstraintName('product_chains', new UniqueConstraint({ columnNames: ['productId', 'slug'] }));
 * // 'product_chains_productId_slug_key'
 * uniqueConstraintName('products', new UniqueConstraint({ columnNames: ['slug'], constraintName: 'products_slug_key' }));
 * // 'products_slug_key'
 */
export function uniqueConstraintName(
  tableName: string,
  constraint: UniqueConstraint,
): string {
  return (
    constraint.constraintName ??
    `${tableName}_${constraint.columnNames.join('_')}_key`
  );
}
