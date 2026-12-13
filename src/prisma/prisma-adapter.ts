import { PrismaPg } from '@prisma/adapter-pg';
import { Pool, PoolClient, PoolConfig } from 'pg';

/** Postgres `timestamptz` and `timestamptz[]`. */
const TIMESTAMPTZ_OID = 1184;
const TIMESTAMPTZ_ARRAY_OID = 1185;

/**
 * A `timestamptz` parameter the way Prisma's pg adapter writes it: its UTC wall clock with NO
 * offset (`2026-11-16 13:02:40.203`, adapter-pg 7.10 `formatDateTime`). Postgres reads such a value
 * in the SESSION's timezone; in alpha's Asia/Tehran session every written instant landed 3 hours 30
 * minutes EARLIER than the one handed to Prisma, and the approve/edit cycle of a Client document
 * shifted its expiry date on every write (SP-15748 follow-up).
 */
const NAIVE_UTC_DATETIME =
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/;

/** A UTC offset with seconds (`+03:25:44`), at the end of a value or of an array element. */
const OFFSET_WITH_SECONDS = /([+-]\d{2}:\d{2}):\d{2}(?=$|[",}])/g;

/**
 * One `timestamptz` as Postgres prints it in the session's timezone: a wall clock, then the offset
 * (`2026-11-16 16:32:40.203+03:30`). A bare hour offset (`+00`) and microseconds are possible.
 */
const TIMESTAMPTZ_LITERAL =
  /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)([+-])(\d{2})(?::(\d{2}))?/g;

type TypeParser = (value: string) => unknown;
type GetTypeParser = (oid: number, format?: string) => TypeParser;

/**
 * Drops the seconds of a UTC offset in a `timestamptz` as Postgres prints it.
 *
 * In the database's timezone (Asia/Tehran) Postgres prints instants before 1946 with the local mean
 * time offset, which has seconds (`1933-11-08 00:00:00+03:25:44`). Prisma's pg adapter replaces an
 * offset of hours or hours:minutes with `+00:00`; one with seconds is left in, and the Date built
 * from it is invalid, so a user born before 1946 cannot be read back (`historyModel.create()`
 * refuses `new Date("Invalid Date")`). Without the seconds the offset is one `toUtcWallClock` can
 * shift, at the cost of up to 59 seconds for those pre-1946 rows.
 *
 * @example
 * dropOffsetSeconds('1933-11-08 00:00:00+03:25:44'); // '1933-11-08 00:00:00+03:25'
 * dropOffsetSeconds('2026-10-20 09:00:00+03:30'); // unchanged
 */
export function dropOffsetSeconds(value: string): string {
  return value.replace(OFFSET_WITH_SECONDS, '$1');
}

/**
 * Rewrites every `timestamptz` Postgres printed into the UTC wall clock of the same instant:
 * `2026-11-16 16:32:40.203+03:30` becomes `2026-11-16 13:02:40.203+00`.
 *
 * Prisma's pg adapter (`@prisma/adapter-pg` 7.10, `normalize_timestamptz`) does not keep the offset
 * Postgres sends: it replaces it with `+00:00` WITHOUT moving the wall clock, so it reads every
 * instant as if the session's timezone were UTC. With a database whose session timezone is
 * Asia/Tehran — alpha, where `SHOW timezone` answers `Asia/Tehran` — every `timestamptz` column came
 * back 3 hours 30 minutes ahead, which showed up as registration dates in the future, an SLA that
 * ran late, and outbox jobs scheduled 3:30 off. This function is applied to the text before the
 * adapter's own parser, so the adapter's rewrite becomes correct.
 *
 * It runs on a whole array text too (`{"…","…"}`), and on `timestamptz` values only: a `timestamp`
 * column has no offset and is passed through unchanged.
 *
 * @param value - The text Postgres printed, one value or a whole array literal.
 * @returns The same text with each literal's wall clock moved to UTC and its offset `+00`, so the
 *   adapter's `+00:00` rewrite no longer changes the instant. A literal that cannot be parsed is
 *   left as it is.
 *
 * @example
 * toUtcWallClock('2026-11-16 16:32:40.203+03:30'); // '2026-11-16 13:02:40.203+00'
 * toUtcWallClock('2026-11-16 13:02:40.203+00'); // unchanged (a UTC session)
 * toUtcWallClock('{"2026-11-16 16:32:40.203+03:30"}'); // '{"2026-11-16 13:02:40.203+00"}'
 */
export function toUtcWallClock(value: string): string {
  return value.replace(
    TIMESTAMPTZ_LITERAL,
    (
      literal: string,
      date: string,
      time: string,
      sign: string,
      hours: string,
      minutes?: string,
    ) => {
      const parsed = Date.parse(`${date}T${time}Z`);
      if (Number.isNaN(parsed)) {
        return literal;
      }
      const offsetMinutes =
        (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes ?? 0));
      return new Date(parsed - offsetMinutes * 60_000)
        .toISOString()
        .replace('T', ' ')
        .replace('Z', '+00');
    },
  );
}

/**
 * Gives a `timestamptz` PARAMETER the UTC offset Prisma's pg adapter leaves out.
 *
 * The adapter formats a Date as its UTC wall clock but no zone (`formatDateTime`), so Postgres
 * parses it as the session's local time. On a UTC database that is right; on alpha (Asia/Tehran)
 * the instant moves 3:30 back every time it is written. Appending `+00:00` states the zone the
 * digits are already in, so the instant survives; DATE (`YYYY-MM-DD`) and TIME (`HH:mm:ss`)
 * parameters, and every other string, are left alone.
 *
 * @param value - One parameter value from a query the adapter built.
 * @returns The value with a UTC offset when it is a bare timestamp; arrays mapped element by
 *   element; everything else unchanged.
 *
 * @example
 * toUtcParameter('2026-11-16 13:02:40.203'); // '2026-11-16 13:02:40.203+00:00'
 * toUtcParameter('2026-11-16'); // unchanged (a DATE)
 */
export function toUtcParameter(value: unknown): unknown {
  if (typeof value === 'string') {
    return NAIVE_UTC_DATETIME.test(value) ? `${value}+00:00` : value;
  }
  if (Array.isArray(value)) {
    return value.map(toUtcParameter);
  }
  return value;
}

/**
 * The adapter's parsers, with the timestamptz ones repaired: the offset's seconds dropped, the wall
 * clock moved to UTC.
 */
function withTimestamptzRepair(getTypeParser: GetTypeParser): GetTypeParser {
  return (oid: number, format?: string): TypeParser => {
    const parse = getTypeParser(oid, format);
    return format !== 'binary' &&
      (oid === TIMESTAMPTZ_OID || oid === TIMESTAMPTZ_ARRAY_OID)
      ? (value: string) => parse(toUtcWallClock(dropOffsetSeconds(value)))
      : parse;
  };
}

/** A pg query config as Prisma's adapter builds it: the text, the values and the result parsers. */
interface PgQueryConfig {
  types?: { getTypeParser?: GetTypeParser };
  values?: unknown;
}

/**
 * Wraps a pooled client's `query` so every query config's own parsers go through
 * {@link withTimestamptzRepair} and its `timestamptz` values through {@link toUtcParameter}.
 *
 * @param client - One connected pool client; its `query` is replaced.
 */
export function repairTimestamptzOf(client: PoolClient): void {
  const query = client.query.bind(client) as (...args: unknown[]) => unknown;
  (client as unknown as { query: (...args: unknown[]) => unknown }).query = (
    config: unknown,
    ...rest: unknown[]
  ) => {
    const candidate = config as PgQueryConfig | null;
    if (typeof candidate?.types?.getTypeParser !== 'function') {
      return query(config, ...rest);
    }
    return query(
      {
        ...(config as object),
        ...(candidate.values !== undefined && {
          values: toUtcParameter(candidate.values),
        }),
        types: {
          getTypeParser: withTimestamptzRepair(candidate.types.getTypeParser),
        },
      },
      ...rest,
    );
  };
}

/**
 * The Prisma adapter of Gateway's database: Prisma's pg adapter over a pool whose clients repair
 * every `timestamptz` Postgres prints AND every `timestamptz` parameter Prisma writes (see
 * {@link toUtcWallClock} and {@link toUtcParameter}), so an instant is read back and stored as the
 * instant it stands for whatever timezone the database session runs in. The pool is the adapter's
 * to close.
 *
 * @example
 * new PrismaClient({ adapter: nestInfraPrismaAdapter({ connectionString: `${uri}?schema=gateway` }) });
 */
export function nestInfraPrismaAdapter(config: PoolConfig, schema?: string): PrismaPg {
  const pool = new Pool(config);
  pool.on('connect', repairTimestamptzOf);
  return new PrismaPg(pool, { disposeExternalPool: true, ...(schema ? { schema } : {}) });
}
