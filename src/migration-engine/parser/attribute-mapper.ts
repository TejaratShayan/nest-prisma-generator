import {
  autoincrementDefault,
  DefaultValue,
  expressionDefault,
  literalDefault,
} from '../domain/models';

export class AttributeMapper {
  extractDefault(field: any): DefaultValue | undefined {
    if (!field.hasDefaultValue) return undefined;

    const def = field.default;

    if (typeof def === 'string') return literalDefault(def);
    if (typeof def === 'number') return literalDefault(def);
    if (typeof def === 'boolean') return literalDefault(def);

    if (typeof def === 'object' && def !== null) {
      if (def.name === 'uuid') return expressionDefault('gen_random_uuid()');
      if (def.name === 'now') return expressionDefault('now()');
      if (def.name === 'autoincrement') return autoincrementDefault();
      if (def.name === 'dbgenerated')
        return expressionDefault(def.args?.[0] ?? '');
      if (Array.isArray(def.args)) {
        const val = def.args[0];
        if (typeof val === 'string') return literalDefault(val);
        if (typeof val === 'number') return literalDefault(val);
      }
    }

    return undefined;
  }

  isIdentity(field: any): boolean {
    if (!field.hasDefaultValue) return false;
    const def = field.default;
    return (
      typeof def === 'object' && def !== null && def.name === 'autoincrement'
    );
  }
}
