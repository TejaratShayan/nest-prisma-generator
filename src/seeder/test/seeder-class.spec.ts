import { BaseSeeder } from '../base.seeder';
import { findSeederClass, seederClassName } from '../seeder-class';

describe('seederClassName', () => {
  it.each([
    ['GeneralRulesConfig', 'GeneralRulesConfigSeeder'],
    ['auto_1789463925905', 'auto_1789463925905Seeder'],
    ['PayToolLosCodesSeeder', 'PayToolLosCodesSeeder'],
    ['pay-tool codes', 'pay_tool_codesSeeder'],
    ['2026Rules', '_2026RulesSeeder'],
  ])('turns %p into a class name the runner finds: %p', (name, expected) => {
    const className = seederClassName(name);

    expect(className).toBe(expected);
    expect(className.endsWith('Seeder')).toBe(true);
    expect(className).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/);
  });
});

describe('findSeederClass', () => {
  class GeneralRulesConfigSeeder extends BaseSeeder {
    async run(): Promise<void> {}
  }

  it('returns the exported class whose name ends in Seeder', () => {
    const helper = () => 'not a class';

    expect(
      findSeederClass({ helper, GeneralRulesConfigSeeder, VERSION: 3 }),
    ).toBe(GeneralRulesConfigSeeder);
  });

  it('throws when seed.ts exports no *Seeder class, so the run is marked failed', () => {
    class auto_1789463925905 extends BaseSeeder {
      async run(): Promise<void> {}
    }

    expect(() => findSeederClass({ auto_1789463925905 })).toThrow(
      'no seeder class found in seed.ts',
    );
  });

  it('ignores a non-function export that happens to end in Seeder', () => {
    expect(() => findSeederClass({ defaultSeeder: 'x' })).toThrow(
      'no seeder class found in seed.ts',
    );
  });
});
