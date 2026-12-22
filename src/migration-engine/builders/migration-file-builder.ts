export class MigrationFileBuilder {
  build(upSql: string, rollbackSql: string): string {
    const parts: string[] = [];

    parts.push(
      '-- ============================================================',
    );
    parts.push('-- UP');
    parts.push(
      '-- ============================================================',
    );
    if (upSql) parts.push(upSql);

    parts.push('');
    parts.push(
      '-- ============================================================',
    );
    parts.push('/* ROLLBACK');
    parts.push(
      '-- ============================================================',
    );
    if (rollbackSql) parts.push(rollbackSql.replaceAll('*/', '* /'));
    parts.push(
      '-- ============================================================',
    );
    parts.push('*/');

    return parts.join('\n') + '\n';
  }
}
