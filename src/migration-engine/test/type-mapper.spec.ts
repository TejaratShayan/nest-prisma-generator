import { ScalarTypeName } from '../domain/models';
import { TypeRenderer } from '../generators/type-renderer';
import { TypeMapper } from '../parser/type-mapper';

/**
 * Prisma's DMMF hands a native type as `[name, [args as strings]]`, e.g.
 * `['Decimal', ['7', '4']]` for `@db.Decimal(7, 4)` (checked against @prisma/internals 7.10).
 * The mapper once read `args[0]` as the precision, so it took the whole `['7', '4']` array,
 * left the scale at 0, and the migration said `DECIMAL(7,4, 0)`, which Postgres refuses.
 */
describe('TypeMapper.nativeTypeToColumnType', () => {
  const mapper = new TypeMapper();
  const renderer = new TypeRenderer();

  it('reads the precision and scale of a Decimal as DMMF sends them', () => {
    const type = mapper.nativeTypeToColumnType(['Decimal', ['7', '4']]);

    expect(type).toEqual({
      kind: 'scalar',
      name: ScalarTypeName.DECIMAL,
      precision: 7,
      scale: 4,
    });
    expect(renderer.render(type)).toBe('DECIMAL(7, 4)');
  });

  it('reads a Decimal with precision only as scale 0', () => {
    const type = mapper.nativeTypeToColumnType(['Decimal', ['14']]);

    expect(renderer.render(type)).toBe('DECIMAL(14, 0)');
  });

  it('defaults a Decimal with no arguments to DECIMAL(10, 0)', () => {
    expect(
      renderer.render(mapper.nativeTypeToColumnType(['Decimal', []])),
    ).toBe('DECIMAL(10, 0)');
    expect(renderer.render(mapper.nativeTypeToColumnType(['Decimal']))).toBe(
      'DECIMAL(10, 0)',
    );
  });

  it('reads the length of a VarChar as a number', () => {
    const type = mapper.nativeTypeToColumnType(['VarChar', ['20']]);

    expect(type).toEqual({
      kind: 'scalar',
      name: ScalarTypeName.VARCHAR,
      length: 20,
    });
    expect(renderer.render(type)).toBe('VARCHAR(20)');
  });

  it('still accepts the arguments spread flat (numbers), as older callers pass them', () => {
    expect(
      renderer.render(mapper.nativeTypeToColumnType(['Decimal', 7, 4])),
    ).toBe('DECIMAL(7, 4)');
  });

  it('two Decimals of the same precision and scale map to equal column types (no spurious ALTER)', () => {
    expect(mapper.nativeTypeToColumnType(['Decimal', ['7', '4']])).toEqual(
      mapper.nativeTypeToColumnType(['Decimal', ['7', '4']]),
    );
  });
});
