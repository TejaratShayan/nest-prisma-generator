import * as fs from 'node:fs';

import Handlebars from 'handlebars';

export class TemplateEngine {
  render(templatePath: string, data: unknown): string {
    const source = fs.readFileSync(templatePath, 'utf8');

    const template = Handlebars.compile(source);

    return template(data);
  }
}
