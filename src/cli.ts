#!/usr/bin/env node
import 'tsx/cjs';
import { generateSchema } from './generate-schema';

const [schemasDir, output, schema] = process.argv.slice(2);
if (!schemasDir || !output || !schema) {
  console.error('Usage: nest-prisma-generator <schemas-dir> <schema.prisma> <postgres-schema>');
  process.exitCode = 1;
} else {
  try {
    generateSchema({ schemasDir, output, schema });
    console.log('Generated ' + output);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
