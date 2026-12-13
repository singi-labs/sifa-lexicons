/**
 * Compare the `com.atproto.lexicon.schema` records on the authority PDS with
 * `lexicons/**`, and the vendored external sets (scripts/vendored-authorities.ts)
 * with their own authorities. Read-only and unauthenticated. Exits 1 when they diverge, so
 * a silent no-op publish still turns the scheduled workflow red.
 *
 * Usage:
 *   npm run drift:check
 *   LEXICON_AUTHORITY_DID=did:plc:... npm run drift:check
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

async function main() {
  const did = process.env.LEXICON_AUTHORITY_DID || DEFAULT_AUTHORITY_DID;
  const local = await loadLocalLexicons(LEXICONS_DIR);
  const published = await fetchPublishedLexicons(did);
  const report = diffLexicons(local, published);

  console.log(`Authority: ${did}`);
  console.log(`Repo lexicons: ${local.size}, published records: ${published.size}`);
  console.log(`Missing from PDS: ${report.missing.length}`, report.missing);
  console.log(`Changed on PDS vs repo: ${report.changed.length}`, report.changed);
  console.log(`Orphan on PDS (not in lexicons/): ${report.orphan.length}`, report.orphan);

  let code = driftExitCode(report);

  for (const { dir, did: vendoredDid } of VENDORED_AUTHORITIES) {
    const vendored = await loadLocalLexicons(new URL(`../${dir}/`, import.meta.url).pathname);
    const vendoredPublished = await fetchPublishedLexicons(vendoredDid);
    const vendoredReport = diffVendoredLexicons(vendored, vendoredPublished);
    console.log(`\nVendored: ${dir} (authority ${vendoredDid})`);
    console.log(
      `Vendored lexicons: ${vendored.size}, published records: ${vendoredPublished.size}`,
    );
    console.log(`Missing from PDS: ${vendoredReport.missing.length}`, vendoredReport.missing);
    console.log(
      `Changed on PDS vs vendored: ${vendoredReport.changed.length}`,
      vendoredReport.changed,
    );
    code = Math.max(code, driftExitCode(vendoredReport));
  }

  console.log(code === 0 ? 'No drift.' : 'Drift detected.');
  process.exit(code);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
