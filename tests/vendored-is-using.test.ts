import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { VENDORED_AUTHORITIES } from '../scripts/vendored-authorities.js';

const ROOT = join(import.meta.dirname, '..');
const DIR = join(ROOT, 'external-lexicons', 'is', 'using');
const NAMES = ['authFull', 'defs', 'item', 'profile'];

function read(name: string): {
  id: string;
  defs: { main: { type: string; permissions?: Record<string, unknown>[] } };
} {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8'));
}

describe('vendored is.using lexicons', () => {
  it('contains exactly the four published lexicons', () => {
    expect(readdirSync(DIR).sort()).toEqual(NAMES.map((n) => `${n}.json`));
  });

  it.each(NAMES)('%s has an id matching its path', (name) => {
    expect(read(name).id).toBe(`is.using.${name}`);
  });

  it('authFull is a permission set limited to repo access on item and profile', () => {
    const main = read('authFull').defs.main;
    expect(main.type).toBe('permission-set');
    expect(main.permissions).toHaveLength(1);
    const [permission] = main.permissions ?? [];
    expect(permission?.resource).toBe('repo');
    expect(permission?.collection).toEqual(['is.using.item', 'is.using.profile']);
  });

  it('is registered for the scheduled drift check', () => {
    expect(VENDORED_AUTHORITIES).toContainEqual({
      dir: 'external-lexicons/is/using',
      did: 'did:plc:sdnigbehpxkb5bcfzs6vwglo',
    });
  });
});
