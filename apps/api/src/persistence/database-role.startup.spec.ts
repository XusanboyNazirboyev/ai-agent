import { describe, expect, it, vi } from 'vitest';
import {
  bypassesRls,
  DatabaseRoleStartupCheck,
} from './database-role.startup.js';

const check = (
  rows: unknown[] | Error,
  required: boolean,
): DatabaseRoleStartupCheck =>
  new DatabaseRoleStartupCheck(
    {
      $queryRaw:
        rows instanceof Error
          ? vi.fn().mockRejectedValue(rows)
          : vi.fn().mockResolvedValue(rows),
    } as never,
    { get: () => required } as never,
  );

const owner = [{ superuser: true, bypass: true }];
const appRole = [{ superuser: false, bypass: false }];

describe('DatabaseRoleStartupCheck', () => {
  it('knows which roles bypass row-level security', () => {
    expect(bypassesRls({ superuser: true, bypassRls: false })).toBe(true);
    expect(bypassesRls({ superuser: false, bypassRls: true })).toBe(true);
    expect(bypassesRls({ superuser: false, bypassRls: false })).toBe(false);
  });

  it('refuses to start as a bypassing role when the app role is required', async () => {
    await expect(check(owner, true).onApplicationBootstrap()).rejects.toThrow(
      /REQUIRE_RLS_APP_ROLE/,
    );
  });

  it('only warns when the app role is not required', async () => {
    await expect(
      check(owner, false).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });

  it('starts as the app role', async () => {
    await expect(
      check(appRole, true).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });

  it('does not block start when the role cannot be read', async () => {
    await expect(
      check(new Error('denied'), true).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });
});
