import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ADR 100: every controller handler declares its access, with `@UseGuards`
 * on the class or the handler, or `@Public()` when public by design.
 * Source-text check (like core/architecture.spec.ts).
 */
const ACCESS = /@UseGuards\(|@Public\(/u;
const VERB = /^ {2}@(Get|Post|Put|Patch|Delete|All)\(/gmu;

function controllerFiles(): string[] {
  return execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
    .split('\n')
    .filter(
      (f) => f.endsWith('.ts') && !/\.spec\.ts$|^src\/generated\//u.test(f),
    )
    .filter((f) => /^@Controller\(/mu.test(readFileSync(f, 'utf8')));
}

export function unguardedHandlers(text: string): string[] {
  const missing: string[] = [];
  for (const cls of text
    .split(/^(?=@Controller\()/mu)
    .filter((c) => c.startsWith('@Controller('))) {
    const head = cls.slice(0, cls.search(/^export class/mu));
    if (ACCESS.test(head)) continue;
    for (const m of cls.matchAll(VERB)) {
      const start = cls.lastIndexOf('\n  }\n', m.index) + 1;
      const rest = cls.slice(m.index);
      const sig = rest.search(/\n {2}(?:public |async )*\w+\(/u);
      const decorators = cls.slice(start, m.index + sig);
      if (!ACCESS.test(decorators)) {
        missing.push(rest.slice(0, rest.indexOf('\n')).trim());
      }
    }
  }
  return missing;
}

describe('controller access declarations (ADR 100)', () => {
  it('every handler has @UseGuards or @Public', () => {
    const bad = controllerFiles().flatMap((f) =>
      unguardedHandlers(readFileSync(join(process.cwd(), f), 'utf8')).map(
        (h) => `${f}: ${h}`,
      ),
    );
    expect(bad).toEqual([]);
  });

  it('detects an unguarded handler', () => {
    const src = `@Controller('x')\nexport class A {\n  @Get('a')\n  a() {}\n}\n`;
    expect(unguardedHandlers(src)).toHaveLength(1);
  });
});
