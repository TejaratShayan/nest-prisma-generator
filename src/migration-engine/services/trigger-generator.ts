import * as fs from 'node:fs';
import * as path from 'node:path';

import { PrismaRouteConfig } from '../../config';
import { Parser } from '../../parser';
import { PrismaGenerator } from '../../prisma.generator';
import { EntitySchema } from '../../types';

export interface TriggerOutput {
  upSql: string;
  rollbackSql: string;
}

export class MigrationTriggerGenerator {
  private readonly entityParser: Parser;
  private readonly prismaGen: PrismaGenerator;
  private readonly schemasDir: string;

  constructor(schemasDir = PrismaRouteConfig.schemasDir, schema: string) {
    this.entityParser = new Parser();
    this.prismaGen = new PrismaGenerator({ schemasDir, schema });
    this.schemasDir = schemasDir;
  }

  /**
   * Generate triggers only for changed tables that have history.
   * Returns both UP and ROLLBACK SQL.
   */
  generate(changedTables: string[]): TriggerOutput {
    const allEntities = this.loadEntities();
    const tableToEntity = new Map<string, EntitySchema>();

    for (const entity of allEntities) {
      tableToEntity.set(entity.table, entity);
      if (entity.options?.history) {
        const base = this.prismaGen.loadBaseHistoryConfig?.() ?? {
          tableSuffix: '_histories',
        };
        const historyTable = `${entity.table}${(base as any).tableSuffix ?? '_histories'}`;
        tableToEntity.set(historyTable, entity);
      }
    }

    const affectedEntities = new Set<EntitySchema>();
    for (const tableName of changedTables) {
      const entity = tableToEntity.get(tableName);
      if (entity) {
        affectedEntities.add(entity);
      }
    }

    const entitiesWithHistory = [...affectedEntities].filter(
      (e) => e.options?.history,
    );

    if (entitiesWithHistory.length === 0) {
      return { upSql: '', rollbackSql: '' };
    }

    const upParts: string[] = [];
    const rollbackParts: string[] = [];

    for (const entity of entitiesWithHistory) {
      const triggerSql = this.prismaGen.generateTriggers(entity);
      upParts.push(triggerSql);

      const entityRollback = this.generateRollback(entity);
      rollbackParts.push(entityRollback);
    }

    return {
      upSql: upParts.join('\n\n'),
      rollbackSql: '\n' + rollbackParts.join('\n'),
    };
  }

  private loadEntities(): EntitySchema[] {
    if (!fs.existsSync(this.schemasDir)) return [];

    const files = fs
      .readdirSync(this.schemasDir)
      .sort()
      .filter(
        (f) =>
          (f.endsWith('.json') || f.endsWith('.entity.ts')) &&
          !f.startsWith('.'),
      )
      .map((f) => ({
        entity: this.entityParser.parse(path.join(this.schemasDir, f)),
        isTs: f.endsWith('.entity.ts'),
      }))
      .reduce<any[]>((acc, entry) => {
        const existingIdx = acc.findIndex(
          (e) => e.entity.name === entry.entity.name,
        );
        if (existingIdx !== -1) {
          if (!acc[existingIdx].isTs && entry.isTs) {
            acc[existingIdx] = entry;
          }
        } else {
          acc.push(entry);
        }
        return acc;
      }, [])
      .map((e: any) => e.entity);

    return files;
  }

  private generateRollback(entity: EntitySchema): string {
    const table = entity.table;
    const base = (this.prismaGen as any).loadBaseHistoryConfig?.() ?? {
      tableSuffix: '_histories',
      triggers: {
        preventDirectWrite: true,
        autoVersion: true,
        upsert: true,
      },
    };
    const historyTable = `${table}${base.tableSuffix}`;
    const entitySnake = entity.name
      .replace(/([A-Z])/g, '_$1')
      .toLowerCase()
      .replace(/^_/, '');

    const lines: string[] = [];

    if (base.triggers?.upsert) {
      lines.push(
        `DROP TRIGGER IF EXISTS trg_${entitySnake}_history_upsert ON ${historyTable};`,
      );
      lines.push(`DROP FUNCTION IF EXISTS upsert_${entitySnake}_from_history;`);
    }

    if (base.triggers?.autoVersion) {
      lines.push(
        `DROP TRIGGER IF EXISTS trg_${entitySnake}_history_version ON ${historyTable};`,
      );
      lines.push(
        `DROP FUNCTION IF EXISTS auto_version_${entitySnake}_histories;`,
      );
    }

    if (base.triggers?.preventDirectWrite) {
      lines.push(
        `DROP TRIGGER IF EXISTS trg_prevent_${table}_insert ON ${table};`,
      );
      lines.push(
        `DROP TRIGGER IF EXISTS trg_prevent_${table}_update ON ${table};`,
      );
      lines.push(
        `DROP TRIGGER IF EXISTS trg_prevent_${table}_delete ON ${table};`,
      );
      lines.push(`DROP FUNCTION IF EXISTS prevent_direct_${table}_write;`);
    }

    return lines.join('\n');
  }
}
