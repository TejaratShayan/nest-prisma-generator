import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';
import {
  isUniqueViolationOn,
  uniqueViolationNamesOf,
} from '../src/prisma/prisma-unique-violation';

/** A P2002 as Prisma 7 raises it through `@prisma/adapter-pg`: the constraint under the adapter error. */
function adapterUniqueViolation(
  constraint: unknown,
): PrismaClientKnownRequestError {
  const driverAdapterError = new Error('UniqueConstraintViolation', {
    cause: {
      kind: 'UniqueConstraintViolation',
      constraint,
      originalCode: '23505',
    },
  });
  driverAdapterError.name = 'DriverAdapterError';
  return new PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
    meta: { modelName: 'BusinessHistory', driverAdapterError },
  });
}

/** A P2002 as the query engine raises it: the violated columns or index in `meta.target`. */
function targetUniqueViolation(
  target: string | string[] | undefined,
): PrismaClientKnownRequestError {
  return new PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
    meta: target === undefined ? undefined : { target },
  });
}

describe('uniqueViolationNamesOf', () => {
  it('reads the index the adapter names', () => {
    expect(
      uniqueViolationNamesOf(
        adapterUniqueViolation({ index: 'businesses_nationalId_live_key' }),
      ),
    ).toEqual(['businesses_nationalId_live_key']);
  });

  it('reads the columns the adapter names when Postgres gave no constraint name', () => {
    expect(
      uniqueViolationNamesOf(
        adapterUniqueViolation({ fields: ['"businessId"', '"userId"'] }),
      ),
    ).toEqual(['"businessId"', '"userId"']);
  });

  it('reads meta.target as a list or as one string', () => {
    expect(
      uniqueViolationNamesOf(targetUniqueViolation(['nationalId'])),
    ).toEqual(['nationalId']);
    expect(
      uniqueViolationNamesOf(
        targetUniqueViolation('businesses_nationalId_live_key'),
      ),
    ).toEqual(['businesses_nationalId_live_key']);
  });

  it('answers no name when the error carries none, or only names that are not strings', () => {
    expect(uniqueViolationNamesOf(targetUniqueViolation(undefined))).toEqual(
      [],
    );
    expect(uniqueViolationNamesOf(adapterUniqueViolation(undefined))).toEqual(
      [],
    );
    expect(
      uniqueViolationNamesOf(adapterUniqueViolation({ fields: [7, null] })),
    ).toEqual([]);
    expect(uniqueViolationNamesOf(adapterUniqueViolation('index'))).toEqual([]);
  });

  it('does not change the error', () => {
    const error = targetUniqueViolation(['nationalId']);
    const meta = structuredClone(error.meta);

    uniqueViolationNamesOf(error);

    expect(error.meta).toEqual(meta);
  });
});

describe('isUniqueViolationOn', () => {
  it.each<[string, PrismaClientKnownRequestError]>([
    [
      'the adapter names the index',
      adapterUniqueViolation({ index: 'businesses_nationalId_live_key' }),
    ],
    [
      'the adapter names the column',
      adapterUniqueViolation({ fields: ['"nationalId"'] }),
    ],
    ['meta.target names the column', targetUniqueViolation(['nationalId'])],
  ])(
    'is true for a P2002 on the named index or column (%s)',
    (_title, error) => {
      expect(isUniqueViolationOn(error, 'nationalId')).toBe(true);
    },
  );

  it('is false for a P2002 on another index', () => {
    expect(
      isUniqueViolationOn(
        adapterUniqueViolation({
          index: 'businesses_histories_idempotencyKey_key',
        }),
        'nationalId',
      ),
    ).toBe(false);
  });

  it('is false for a P2002 that names nothing', () => {
    expect(
      isUniqueViolationOn(targetUniqueViolation(undefined), 'nationalId'),
    ).toBe(false);
  });

  it('is false for another Prisma error, even when its meta names the column', () => {
    const foreignKey = new PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      {
        code: 'P2003',
        clientVersion: '7.10.0',
        meta: { target: ['nationalId'] },
      },
    );

    expect(isUniqueViolationOn(foreignKey, 'nationalId')).toBe(false);
  });

  it.each<[string, unknown]>([
    ['a plain Error', new Error('nationalId')],
    ['a string', 'P2002 nationalId'],
    ['null', null],
    ['undefined', undefined],
  ])('is false for %s', (_title, error) => {
    expect(isUniqueViolationOn(error, 'nationalId')).toBe(false);
  });
});
