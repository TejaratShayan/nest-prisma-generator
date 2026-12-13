import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';

/**
 * Reads one property of a value whose shape is not known, without a cast.
 *
 * @param value - Anything.
 * @param key - The property to read.
 * @returns The property, or `undefined` when `value` is not an object.
 */
function propertyOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? Reflect.get(value, key)
    : undefined;
}

/**
 * Keeps the strings of a value that may be a string, a list or anything else.
 *
 * @param value - A string, a list, or anything else.
 * @returns The strings it holds; none for anything else.
 */
function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

/**
 * Every name a Prisma unique violation (P2002) gives for the unique index or the columns it
 * violated, so a repository can tell WHICH unique key refused a write before it turns the error
 * into a domain answer.
 *
 * Prisma 7 through `@prisma/adapter-pg` puts the violated constraint under
 * `meta.driverAdapterError.cause.constraint`: `{ index: 'businesses_nationalId_live_key' }` when
 * Postgres names the constraint, `{ fields: ['"nationalId"'] }` when it only names the columns. The
 * query engine put the columns or the index name in `meta.target` instead; both are read. (Same
 * reading as `prisma-order-rule.repository.ts`.)
 *
 * @param error - A Prisma known request error, normally a P2002.
 * @returns The index and column names, possibly none. The error is not changed.
 *
 * @example
 * uniqueViolationNamesOf(error); // ['businesses_nationalId_live_key']
 */
export function uniqueViolationNamesOf(
  error: PrismaClientKnownRequestError,
): string[] {
  const constraint = propertyOf(
    propertyOf(error.meta?.driverAdapterError, 'cause'),
    'constraint',
  );
  return [
    ...stringsOf(error.meta?.target),
    ...stringsOf(propertyOf(constraint, 'index')),
    ...stringsOf(propertyOf(constraint, 'fields')),
  ];
}

/**
 * Whether an error is a Prisma unique violation (P2002) of the unique key whose index or column
 * names contain `name`. Use it to map only the P2002 the code expects to a domain refusal and
 * rethrow every other one unchanged.
 *
 * Remember that Postgres aborts the transaction on a unique violation (23505): after this answers
 * `true`, nothing more can run in the same transaction, so the caller must fail the run.
 *
 * @param error - Whatever a write threw.
 * @param name - Part of the index name or of a column name, for example `'nationalId'`.
 * @returns `true` only for a P2002 that names `name`; `false` for anything else.
 *
 * @example
 * if (isUniqueViolationOn(error, 'nationalId')) {
 *   return { ok: false, reason: 'NATIONAL_ID_TAKEN' };
 * }
 * throw error;
 */
export function isUniqueViolationOn(
  error: unknown,
  name: string,
): error is PrismaClientKnownRequestError {
  return (
    error instanceof PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    uniqueViolationNamesOf(error).some((violated) => violated.includes(name))
  );
}
