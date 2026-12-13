export type DefaultValue =
  | { kind: 'literal'; value: string | number | boolean | null }
  | { kind: 'expression'; value: string }
  | { kind: 'autoincrement' };

export function literalDefault(
  value: string | number | boolean | null,
): DefaultValue {
  return { kind: 'literal', value };
}

export function expressionDefault(value: string): DefaultValue {
  return { kind: 'expression', value };
}

export function autoincrementDefault(): DefaultValue {
  return { kind: 'autoincrement' };
}

export function defaultEquals(a?: DefaultValue, b?: DefaultValue): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;

  if (a.kind !== b.kind) return false;

  switch (a.kind) {
    case 'literal': {
      const lb = b as { kind: 'literal'; value: any };
      return String(a.value) === String(lb.value);
    }
    case 'expression': {
      const eb = b as { kind: 'expression'; value: string };
      return a.value === eb.value;
    }
    case 'autoincrement':
      return true;
  }
}
