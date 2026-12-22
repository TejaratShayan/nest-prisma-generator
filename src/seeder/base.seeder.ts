import { v4 as uuidv4, v5 as uuidv5 } from 'uuid';

const IDEMPOTENCY_NAMESPACE = 'a7c8e5d4-3b2a-4f1e-9c6d-8e0f2a1b3c5d';

export interface SeederClient { $connect(): Promise<void>; $disconnect(): Promise<void>; $executeRawUnsafe(sql: string, ...params: any[]): Promise<number>; }
export abstract class BaseSeeder<TClient extends SeederClient> {
  constructor(protected readonly prisma: TClient, private readonly schema: string) {
    if (typeof schema !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid schema');
  }

  abstract run(): Promise<void>;

  async seed(): Promise<void> {
    try {
      await this.prisma.$connect();
      await this.run();
      this.log('done');
    } catch (error) {
      this.log('failed', error);
      throw error;
    } finally {
      await this.prisma.$disconnect();
    }
  }

  protected async insertHistory(
    table: string,
    data: Record<string, unknown>,
  ): Promise<string> {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)) throw new Error('Invalid table');
    for (const key of Object.keys(data)) if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) throw new Error('Invalid field');
    const entityId = (data.entityId as string) || uuidv4();

    const businessFields = { ...data };
    delete businessFields.entityId;
    delete businessFields.operation;

    const idempotencyKey = this.idempotencyKey(businessFields, entityId, 0);

    const row: Record<string, unknown> = {
      historyId: uuidv4(),
      version: 0,
      funcName: this.constructor.name,
      idempotencyKey,
      createdAt: new Date(),
      createdBy: null,
      operation: data.operation || 'INSERT',
      entityId,
      updatedAt: new Date(),
      ...businessFields,
    };

    const columns = Object.keys(row)
      .map((c) => `"${c}"`)
      .join(', ');
    const values = Object.values(row);
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "${this.schema}"."${table}" (${columns})
       VALUES (${placeholders})`,
      ...values,
    );

    return entityId;
  }

  protected idempotencyKey(
    data: Record<string, unknown>,
    entityId: string,
    version: number,
  ): string {
    const sorted: Record<string, unknown> = {};
    Object.keys(data)
      .sort()
      .forEach((key) => {
        const value = data[key];
        sorted[key] = typeof value === 'bigint' ? value.toString() : value;
      });
    const source = JSON.stringify(sorted) + entityId + (version + 1);
    return uuidv5(source, IDEMPOTENCY_NAMESPACE);
  }

  protected log(message: string, detail?: unknown): void {
    const tag = `[${this.constructor.name}]`;
    if (detail !== undefined) {
      console.log(tag, message, detail);
    } else {
      console.log(tag, message);
    }
  }

  protected async execute(sql: string, ...params: unknown[]): Promise<number> {
    return this.prisma.$executeRawUnsafe(sql, ...params);
  }
}
