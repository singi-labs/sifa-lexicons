/**
 * External lexicon sets vendored into this repo from an authority we own.
 * The scheduled drift check compares each directory with the schema records
 * published under its DID (see scripts/check-lexicon-drift.ts).
 */
export type VendoredAuthority = {
  /** Directory relative to the repo root. */
  dir: string;
  did: string;
};

export const VENDORED_AUTHORITIES: readonly VendoredAuthority[] = [
  // is.using.*, matches the _lexicon.using.is TXT record.
  { dir: 'external-lexicons/is/using', did: 'did:plc:sdnigbehpxkb5bcfzs6vwglo' },
];
