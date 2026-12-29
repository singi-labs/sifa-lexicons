import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Lexicons constrain meaning, not amounts (singi-labs/sifa-workspace#833).
 * An array of values from a fixed set is capped at the number of known values.
 * Every other array carries a high cap. Blobs carry no `maxSize`: the
 * repository's blob limit applies, and the blob reference carries size and
 * MIME type. Apps enforce their own upload and display limits.
 */

const LEXICONS_DIR = join(import.meta.dirname, '..', 'lexicons', 'id', 'sifa');
const OPEN_CAP_MIN = 500;

interface Node {
  type?: string;
  ref?: string;
  knownValues?: string[];
  enum?: string[];
  maxLength?: number;
  maxSize?: number;
  accept?: string[];
  items?: Node;
  [key: string]: unknown;
}

function findJsonFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return findJsonFiles(full);
    return entry.name.endsWith('.json') ? [full] : [];
  });
}

interface Found {
  id: string;
  path: string;
  node: Node;
}

function collect(id: string, node: unknown, path: string, out: Found[]): void {
  if (Array.isArray(node)) {
    node.forEach((v) => collect(id, v, path, out));
    return;
  }
  if (!node || typeof node !== 'object') return;
  const n = node as Node;
  if (n.type === 'array' || n.type === 'blob') out.push({ id, path, node: n });
  for (const [key, value] of Object.entries(n)) {
    collect(id, value, path ? `${path}.${key}` : key, out);
  }
}

const found: Found[] = [];
const defsById = new Map<string, Record<string, Node>>();
for (const file of findJsonFiles(LEXICONS_DIR)) {
  const doc = JSON.parse(readFileSync(file, 'utf-8')) as { id: string; defs: Record<string, Node> };
  defsById.set(doc.id, doc.defs);
  collect(doc.id, doc.defs, '', found);
}

/** The fixed value set behind an array's items, inline or through a ref. */
function knownValuesOf(id: string, items: Node | undefined): string[] | undefined {
  if (!items) return undefined;
  if (items.knownValues ?? items.enum) return items.knownValues ?? items.enum;
  if (items.type !== 'ref' || !items.ref) return undefined;
  const [docId, def] = items.ref.startsWith('#') ? [id, items.ref.slice(1)] : items.ref.split('#');
  const target = defsById.get(docId)?.[def ?? 'main'];
  return target?.knownValues ?? target?.enum;
}
const arrays = found.filter((f) => f.node.type === 'array' && f.node.maxLength !== undefined);
const blobs = found.filter((f) => f.node.type === 'blob');
const label = (f: Found) => `${f.id} ${f.path.replace(/\.properties\./g, '.')}`;

describe('lexicon caps follow the #833 rule', () => {
  it('finds the capped arrays and the blobs', () => {
    expect(arrays.length).toBeGreaterThan(20);
    expect(blobs.length).toBeGreaterThan(4);
  });

  it.each(arrays.map((f) => [label(f), f] as const))(
    '%s caps at its known values or at least 500',
    (_label, f) => {
      const known = knownValuesOf(f.id, f.node.items);
      const cap = f.node.maxLength ?? 0;
      if (known) {
        // An open knownValues list may leave headroom (openTo: 10 for 9 values).
        expect(cap).toBeGreaterThanOrEqual(known.length);
      } else {
        expect(cap).toBeGreaterThanOrEqual(OPEN_CAP_MIN);
      }
    },
  );

  it.each(blobs.map((f) => [label(f), f] as const))('%s has no maxSize', (_label, f) => {
    expect(f.node.maxSize).toBeUndefined();
    expect(f.node.accept?.length ?? 0).toBeGreaterThan(0);
  });

  it('reads a value set through a ref: employment methods cap at their 4 known values', () => {
    const methods = arrays.find(
      (f) => f.id === 'id.sifa.verification.employment' && f.path.endsWith('methods'),
    );
    expect(knownValuesOf('id.sifa.verification.employment', methods?.node.items)).toHaveLength(4);
    expect(methods?.node.maxLength).toBe(4);
  });

  it('caps authors at 6,000', () => {
    // A heuristic, not a size bound: the largest known author list is 5,154
    // (ATLAS and CMS, Higgs mass, 2015), and 6,000 authors fit the one-block
    // record limit of about 1 MiB at realistic name lengths. The PDS enforces
    // the bytes; a count cap cannot.
    const authors = arrays.find(
      (f) => f.id === 'id.sifa.profile.publication' && f.path.endsWith('authors'),
    );
    expect(authors?.node.maxLength).toBe(6_000);
  });

  it('project events and the profile view output share one cap', () => {
    const record = arrays.find(
      (f) => f.id === 'id.sifa.profile.project' && f.path.endsWith('events'),
    );
    const view = arrays.find((f) => f.id === 'id.sifa.getProfileView' && f.path.endsWith('events'));
    expect(record?.node.maxLength).toBe(view?.node.maxLength);
  });
});
