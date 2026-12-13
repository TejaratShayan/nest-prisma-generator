import { historyAuditFields } from './history-audit';
import { transactionContext } from './transaction-context';
import { v5 as uuidV5 } from 'uuid';

const IDEMPOTENCY_NAMESPACE = 'a7c8e5d4-3b2a-4f1e-9c6d-8e0f2a1b3c5d';

export abstract class BaseRepository<TEntity, THistoryEntity, TClient = any> {
  protected constructor(protected readonly prisma: TClient) {}

  protected get db(): typeof this.prisma {
    return (transactionContext.getStore() as typeof this.prisma) ?? this.prisma;
  }

  protected abstract get entityModel(): any;

  protected abstract get historyModel(): any;

  protected abstract get entityIdField(): string;

  async findById(id: string): Promise<TEntity | null> {
    const row = await this.entityModel.findUnique({ where: { id } });
    return row ? this.toDomain(row) : null;
  }

  async findAll(activeOnly?: boolean): Promise<TEntity[]> {
    const where = activeOnly !== undefined ? { active: activeOnly } : {};
    const rows = await this.entityModel.findMany({ where });
    return rows.map((r: any) => this.toDomain(r));
  }

  async findHistory(entityId: string): Promise<THistoryEntity[]> {
    const rows = await this.historyModel.findMany({
      where: { [this.entityIdField]: entityId },
      orderBy: { version: 'asc' },
    });
    return rows.map((r: any) => this.toDomainHistory(r));
  }

  protected abstract toDomain(row: any): TEntity;

  protected abstract toDomainHistory(row: any): THistoryEntity;

  protected async getLatestVersion(entityId: string): Promise<number> {
    const last = await this.historyModel.findFirst({
      where: { [this.entityIdField]: entityId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    return last?.version ?? 0;
  }

  protected async createHistoryEntity(
    data: Record<string, unknown>,
    entityId: string,
    operation?: 'INSERT' | 'UPDATE' | 'DELETE',
    createdBy?: string | null,
  ): Promise<THistoryEntity> {
    const version = await this.getLatestVersion(entityId);
    const idempotencyKey = this.generateIdempotencyKey(data, entityId, version);
    const { funcName, operation: resolvedOp } = historyAuditFields({
      previousVersion: version,
      data,
      fallbackFuncName: this.constructor.name,
      operation,
    });
    const row = await this.historyModel.create({
      data: {
        ...data,
        [this.entityIdField]: entityId,
        version: version + 1,
        funcName,
        idempotencyKey,
        operation: resolvedOp,
        updatedAt: new Date(),
        ...(createdBy != null ? { createdBy } : {}),
      },
    });
    return this.toDomainHistory(row);
  }

  private generateIdempotencyKey(
    data: Record<string, unknown>,
    entityId: string,
    version: number,
  ): string {
    const sorted = this.sortKeys(data);
    const source = JSON.stringify(sorted) + entityId + (version + 1);
    return uuidV5(source, IDEMPOTENCY_NAMESPACE);
  }

  private sortKeys(obj: Record<string, unknown>): Record<string, unknown> {
    const sorted: Record<string, unknown> = {};
    Object.keys(obj)
      .sort()
      .forEach((key) => {
        const value = obj[key];
        sorted[key] = typeof value === 'bigint' ? value.toString() : value;
      });
    return sorted;
  }
}
