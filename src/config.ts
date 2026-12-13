import * as path from 'node:path';
export const PrismaRouteConfig = {schemasDir:path.resolve('tools/schemas'),templatesDir:path.resolve(__dirname,'../src/templates'),prismaSchema:path.resolve('src/infrastructure/prisma/schema.prisma')};
