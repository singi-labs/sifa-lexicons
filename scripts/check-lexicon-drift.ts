/**
 * Compare the `com.atproto.lexicon.schema` records on the authority PDS with
 * `lexicons/**`, and the vendored external sets (scripts/vendored-authorities.ts)
 * with their own authorities. Read-only and unauthenticated. Exits 1 when they diverge, so
 * a silent no-op publish still turns the scheduled workflow red.
 *
 * Usage:
 *   npm run drift:check
 *   LEXICON_AUTHORITY_DID=did:plc:... npm run drift:check
 *
 * LEXICON_AUTHORITY_DID overrides only the id.sifa authority. Vendored
 * authorities come from scripts/vendored-authorities.ts.
 */
import {
  diffLexicons,
  diffVendoredLexicons,
  driftExitCode,
  fetchPublishedLexicons,
  loadLocalLexicons,
} from './lexicon-drift.js';
import { VENDORED_AUTHORITIES } from './vendored-authorities.js';

// Matches the _lexicon.sifa.id TXT record (see README).
const DEFAULT_AUTHORITY_DID = 'did:plc:2f2ahswozqy4v5lvu676375y';
const LEXICONS_DIR = new URL('../lexicons/', import.meta.url).pathname;

async function checkOwn(): Promise<number> {
  const did = process.env.LEXICON_AUTHORITY_DID || DEFAULT_AUTHORITY_DID;
  const local = await loadLocalLexicons(LEXICONS_DIR);
  const published = await fetchPublishedLexicons(did);
  const report = diffLexicons(local, published);

  console.log(`Authority: ${did}`);
  console.log(`Repo lexicons: ${local.size}, published records: ${published.size}`);
  console.log(`Missing from PDS: ${report.missing.length}`, report.missing);
  console.log(`Changed on PDS vs repo: ${report.changed.length}`, report.changed);
  console.log(`Orphan on PDS (not in lexicons/): ${report.orphan.length}`, report.orphan);
  return driftExitCode(report);
}

async function checkVendored(dir: string, did: string): Promise<number> {
  const vendored = await loadLocalLexicons(new URL(`../${dir}/`, import.meta.url).pathname);
  const published = await fetchPublishedLexicons(did);
  const report = diffVendoredLexicons(vendored, published);
  console.log(`\nVendored: ${dir} (authority ${did})`);
  console.log(`Vendored lexicons: ${vendored.size}, published records: ${published.size}`);
  console.log(`Missing from PDS: ${report.missing.length}`, report.missing);
  console.log(`Changed on PDS vs vendored: ${report.changed.length}`, report.changed);
  return driftExitCode(report);
}

/** A failure in one section must not hide the others: log it, count it as drift, go on. */
async function runSection(name: string, check: () => Promise<number>): Promise<number> {
  try {
    return await check();
  } catch (err) {
    console.error(`\nCheck failed for ${name}:`, err);
    return 1;
  }
}

async function main() {
  let code = await runSection('id.sifa (lexicons/)', checkOwn);
  for (const { dir, did } of VENDORED_AUTHORITIES) {
    code = Math.max(code, await runSection(dir, () => checkVendored(dir, did)));
  }
  console.log(code === 0 ? 'No drift.' : 'Drift detected.');
  process.exit(code);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
