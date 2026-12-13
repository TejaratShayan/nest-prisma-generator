import * as fs from 'node:fs';
import * as path from 'node:path';

export interface MigrationFilesystem {
  createMigrationDir(name: string): string;

  writeFile(dir: string, filename: string, content: string): void;

  readFile(dir: string, filename: string): string | null;

  getMigrationDirs(): string[];
}

export class LocalFilesystem implements MigrationFilesystem {
  constructor(private readonly migrationsDir: string) {}

  createMigrationDir(name: string): string {
    const timestamp = new Date()
      .toISOString()
      .replace(/[-:T]/g, '')
      .slice(0, 14);
    const dirName = `${timestamp}_${name}`;
    const dirPath = path.join(this.migrationsDir, dirName);

    fs.mkdirSync(dirPath, { recursive: true });
    return dirPath;
  }

  writeFile(dir: string, filename: string, content: string): void {
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, content);
  }

  readFile(dir: string, filename: string): string | null {
    const filePath = path.join(dir, filename);
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  }

  getMigrationDirs(): string[] {
    if (!fs.existsSync(this.migrationsDir)) return [];

    return fs
      .readdirSync(this.migrationsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(this.migrationsDir, d.name))
      .sort();
  }
}
