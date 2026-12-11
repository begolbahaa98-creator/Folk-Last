import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractCallableError, getOrCreateAnonymousDeviceId } from '../src/lib/api';

describe('Stage 4 client auth helpers & static security invariants', () => {
  it('parses callable errors including normalized code and lockout retryAfterSeconds', () => {
    expect(
      extractCallableError({
        code: 'functions/resource-exhausted',
        message: 'Too many attempts',
        details: { retryAfterSeconds: 299.2 },
      }),
    ).toEqual({
      code: 'resource-exhausted',
      message: 'Too many attempts',
      retryAfterSeconds: 300,
    });

    expect(
      extractCallableError({
        code: 'functions/permission-denied',
        message: 'Denied',
      }),
    ).toEqual({
      code: 'permission-denied',
      message: 'Denied',
      retryAfterSeconds: null,
    });

    expect(extractCallableError('unexpected-string')).toEqual({
      code: 'unknown',
      message: '',
      retryAfterSeconds: null,
    });
  });

  it('generates a valid ephemeral/anonymous device identifier safely without throwing', () => {
    const id = getOrCreateAnonymousDeviceId();
    expect(id.startsWith('dev-')).toBe(true);
    expect(id.length).toBeGreaterThanOrEqual(8);
  });

  it('never leaks /admin links, codeHash, or server secrets inside client source files', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          files.push(full);
        }
      }
    };
    walk(srcRoot);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(srcRoot, file);

      expect(content, `${rel} must not contain TEAM_CODE_PEPPER`).not.toContain('TEAM_CODE_PEPPER');
      expect(content, `${rel} must not use dangerouslySetInnerHTML`).not.toContain(
        'dangerouslySetInnerHTML',
      );
      expect(content, `${rel} must not import lucide-react`).not.toContain('lucide-react');

      // No file outside routing/guards may render a link or navigate to /admin
      const isRoutingOrGuard =
        rel === path.join('app', 'App.tsx') ||
        rel === path.join('features', 'auth', 'RouteGuards.tsx') ||
        rel === path.join('pages', 'LoginPage.tsx');

      const isInternalAdminModule =
        rel.startsWith(`components${path.sep}admin${path.sep}`) ||
        rel.startsWith(`features${path.sep}admin${path.sep}`) ||
        rel === path.join('pages', 'AdminShellPage.tsx') ||
        rel === path.join('pages', 'AdminLoginView.tsx');

      const isSessionAuthProvider = rel === path.join('features', 'auth', 'TeamSessionContext.tsx');

      if (!isRoutingOrGuard && !isInternalAdminModule) {
        if (isSessionAuthProvider) {
          expect(content, `${rel} must not contain UI links to /admin`).not.toMatch(
            /['"`]\/admin(?:['"`/?#]|$)/,
          );
        } else {
          expect(content, `${rel} must not link to /admin`).not.toContain('/admin');
        }
      } else if (!isRoutingOrGuard) {
        expect(content, `${rel} must not contain route links to /admin`).not.toMatch(
          /(to|href)=["']\/admin/,
        );
      }
    }
  });
});
