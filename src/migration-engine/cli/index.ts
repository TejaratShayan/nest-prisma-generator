#!/usr/bin/env node
import 'tsx/cjs';
import { makeCreateMigrationCommand } from '../services/dependency-container';

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const command = args[0] ?? 'create-migration';
  const name = args[1];

  switch (command) {
    case 'create-migration':
    case 'create':
      if (!process.env.NEST_INFRA_DB_SCHEMA) throw new Error('NEST_INFRA_DB_SCHEMA is required');
      await makeCreateMigrationCommand(process.cwd(), process.env.NEST_INFRA_DB_SCHEMA).execute(name);
      break;

    default:
      console.log(`Unknown command: ${command}`);
      console.log('Usage: create-migration [name]');
      process.exit(1);
  }
}

main().catch((error) => {
  console.error('Error:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
