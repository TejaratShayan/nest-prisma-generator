import { DatabaseEnum } from '../domain/models';
import {
  AlterEnumAddValueOperation,
  CreateEnumOperation,
  DropEnumOperation,
  MigrationOperation,
} from '../domain/operations';

export class EnumDiffer {
  diff(
    oldEnums: readonly DatabaseEnum[],
    newEnums: readonly DatabaseEnum[],
  ): MigrationOperation[] {
    const ops: MigrationOperation[] = [];
    const oldMap = new Map(oldEnums.map((e) => [e.name, e]));
    const newMap = new Map(newEnums.map((e) => [e.name, e]));

    for (const [name, newEnum] of newMap) {
      const oldEnum = oldMap.get(name);
      if (!oldEnum) {
        ops.push(new CreateEnumOperation(newEnum));
        continue;
      }

      const oldValues = new Set(oldEnum.valueNames);
      for (const val of newEnum.valueNames) {
        if (!oldValues.has(val)) {
          ops.push(
            new AlterEnumAddValueOperation(name, val, newEnum.schemaName),
          );
        }
      }
    }

    for (const [name, oldEnum] of oldMap) {
      if (!newMap.has(name)) {
        ops.push(new DropEnumOperation(name, oldEnum.schemaName));
      }
    }

    return ops;
  }
}
