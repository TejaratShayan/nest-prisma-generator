import {
  dropOffsetSeconds,
  repairTimestamptzOf,
  toUtcParameter,
  toUtcWallClock,
} from '../src/prisma/prisma-adapter';
import { PoolClient } from 'pg';

/** What Prisma's pg adapter does to a timestamptz before it builds the Date (adapter-pg 7.10). */
function adapterTimestamptz(time: string): string {
  return time.replace(' ', 'T').replace(/[+-]\d{2}(:\d{2})?$/, '+00:00');
}

/**
 * The whole read: Gateway's repair, then the adapter's rewrite, then the Date Prisma builds. This is
 * the path every Prisma read of a `timestamptz` column takes, and the one a QA measurement of the
 * API goes through.
 */
function readTimestamptz(printed: string): Date {
  return new Date(
    adapterTimestamptz(toUtcWallClock(dropOffsetSeconds(printed))),
  );
}

describe('dropOffsetSeconds', () => {
  it('drops the seconds of a local mean time offset (Tehran before 1946)', () => {
    expect(dropOffsetSeconds('1933-11-08 00:00:00+03:25:44')).toBe(
      '1933-11-08 00:00:00+03:25',
    );
    expect(dropOffsetSeconds('1933-11-08 00:00:00.5-00:01:15')).toBe(
      '1933-11-08 00:00:00.5-00:01',
    );
  });

  it('leaves offsets without seconds, and the time of day, as they are', () => {
    for (const value of [
      '2026-10-20 09:00:00+03:30',
      '1990-06-15 00:00:00+04:30',
      '2026-10-20 09:00:00.123+00',
    ]) {
      expect(dropOffsetSeconds(value)).toBe(value);
    }
  });

  it('cleans every element of a timestamptz array', () => {
    expect(
      dropOffsetSeconds(
        '{"1933-11-08 00:00:00+03:25:44","2026-10-20 09:00:00+03:30"}',
      ),
    ).toBe('{"1933-11-08 00:00:00+03:25","2026-10-20 09:00:00+03:30"}');
  });
});

describe('toUtcWallClock', () => {
  it('moves a Tehran wall clock to the UTC wall clock of the same instant', () => {
    // 2026-11-16 16:32:40.203+03:30 and 13:02:40.203Z are the same moment.
    expect(toUtcWallClock('2026-11-16 16:32:40.203+03:30')).toBe(
      '2026-11-16 13:02:40.203+00',
    );
  });

  it('moves a negative offset the other way', () => {
    expect(toUtcWallClock('2026-11-16 08:02:40.203-05:00')).toBe(
      '2026-11-16 13:02:40.203+00',
    );
  });

  it('leaves a UTC session alone, so a UTC database reads exactly as before', () => {
    expect(toUtcWallClock('2026-11-16 13:02:40.203+00')).toBe(
      '2026-11-16 13:02:40.203+00',
    );
  });

  it('repairs every element of an array, quotes and commas included', () => {
    expect(
      toUtcWallClock(
        '{"2026-11-16 16:32:40.203+03:30","2026-11-17 08:02:40-05:00"}',
      ),
    ).toBe('{"2026-11-16 13:02:40.203+00","2026-11-17 13:02:40.000+00"}');
  });

  it('keeps microseconds to the millisecond Prisma stores', () => {
    expect(toUtcWallClock('2026-11-16 16:32:40.203456+03:30')).toBe(
      '2026-11-16 13:02:40.203+00',
    );
  });

  it('passes a value with no offset (a timestamp column) through unchanged', () => {
    expect(toUtcWallClock('2026-11-16 16:32:40.203')).toBe(
      '2026-11-16 16:32:40.203',
    );
  });

  it('leaves a literal it cannot parse as it is', () => {
    expect(toUtcWallClock('not a timestamp')).toBe('not a timestamp');
  });
});

describe('reading a timestamptz back (regression)', () => {
  it('answers the instant the database stored, in a session whose timezone is not UTC', () => {
    // QA measured this on alpha: the row held 2026-11-16 16:32:40.203+03:30 (13:02:40.203Z) and the
    // API answered 2026-11-16T16:32:40.203Z, three hours and thirty minutes ahead.
    expect(readTimestamptz('2026-11-16 16:32:40.203+03:30').toISOString()).toBe(
      '2026-11-16T13:02:40.203Z',
    );
  });

  it('answers the same instant as it would on a UTC session', () => {
    expect(readTimestamptz('2026-11-16 13:02:40.203+00').toISOString()).toBe(
      readTimestamptz('2026-11-16 16:32:40.203+03:30').toISOString(),
    );
  });

  it('keeps a pre-1946 date readable, with its offset seconds dropped', () => {
    // The mean-time offset +03:25:44 cannot reach Prisma; +03:25 is the same day, 44 seconds off.
    expect(readTimestamptz('1933-11-08 00:00:00+03:25:44').toISOString()).toBe(
      '1933-11-07T20:35:00.000Z',
    );
  });
});

describe('toUtcParameter', () => {
  it('states the UTC zone the adapter leaves out of a bare timestamp', () => {
    // adapter-pg 7.10 `formatDateTime`: the UTC wall clock, no offset. Postgres would read it in
    // the session timezone; +00:00 says what the digits already mean (SP-15748 follow-up).
    expect(toUtcParameter('2026-11-16 13:02:40.203')).toBe(
      '2026-11-16 13:02:40.203+00:00',
    );
    expect(toUtcParameter('2026-11-16 13:02:40')).toBe(
      '2026-11-16 13:02:40+00:00',
    );
  });

  it('leaves DATE, TIME and already-zoned values alone', () => {
    for (const value of [
      '2026-11-16',
      '13:02:40.203',
      '2026-11-16T13:02:40.203Z',
      '2026-11-16 13:02:40.203+03:30',
      '{"at":"2026-11-16 13:02:40.203"}',
      'not a timestamp',
    ]) {
      expect(toUtcParameter(value)).toBe(value);
    }
  });

  it('maps a datetime array element by element and keeps non-strings', () => {
    expect(toUtcParameter(['2026-11-16 13:02:40.203', 'x', 5])).toEqual([
      '2026-11-16 13:02:40.203+00:00',
      'x',
      5,
    ]);
  });

  it('keeps a null or an object as it is', () => {
    expect(toUtcParameter(null)).toBeNull();
    const object = { a: 1 };
    expect(toUtcParameter(object)).toBe(object);
  });
});

describe('repairTimestamptzOf', () => {
  function clientRecording(): { client: PoolClient; configs: unknown[] } {
    const configs: unknown[] = [];
    const client = {
      query: (config: unknown) => {
        configs.push(config);
        return Promise.resolve({ rows: [] });
      },
    } as unknown as PoolClient;
    repairTimestamptzOf(client);
    return { client, configs };
  }

  it("feeds the query's own timestamptz parsers the repaired value, and no other parser", () => {
    const { client, configs } = clientRecording();
    const seen: string[] = [];
    const getTypeParser = (oid: number) => (value: string) => {
      seen.push(`${oid}:${value}`);
      return value;
    };
    void client.query({ text: 'SELECT 1', types: { getTypeParser } } as never);

    const { types } = configs[0] as {
      types: { getTypeParser: typeof getTypeParser };
    };
    types.getTypeParser(1184)('1933-11-08 00:00:00+03:25:44');
    types.getTypeParser(1185)('{"1933-11-08 00:00:00+03:25:44"}');
    types.getTypeParser(25)('12:00:00+03:25:44');
    expect(seen).toEqual([
      '1184:1933-11-07 20:35:00.000+00',
      '1185:{"1933-11-07 20:35:00.000+00"}',
      '25:12:00:00+03:25:44',
    ]);
  });

  it('passes a query without its own parsers through unchanged', () => {
    const { client, configs } = clientRecording();
    const config = { text: 'SELECT 1' };
    void client.query(config as never);
    void client.query('SELECT 2' as never);
    expect(configs).toEqual([config, 'SELECT 2']);
    expect(configs[0]).toBe(config);
  });

  it('gives the query values the UTC offset Prisma leaves out of a written timestamp', () => {
    const { client, configs } = clientRecording();
    const getTypeParser = (_oid: number) => (value: string) => value;
    void client.query({
      text: 'UPDATE "gateway"."client_document_files" SET "expiresAt" = $1',
      values: ['2026-11-16 13:02:40.203'],
      types: { getTypeParser },
    } as never);

    const { values } = configs[0] as { values: string[] };
    expect(values).toEqual(['2026-11-16 13:02:40.203+00:00']);
  });
});
