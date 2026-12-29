import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const LEXICONS_DIR = join(import.meta.dirname, '..', 'lexicons', 'id', 'sifa');
const EXTERNAL_DIR = join(import.meta.dirname, '..', 'external-lexicons');

interface LexiconProperty {
  type: string;
  format?: string;
  knownValues?: string[];
  maxGraphemes?: number;
  maxLength?: number;
  minLength?: number;
  maxSize?: number;
  accept?: string[];
  description?: string;
  ref?: string;
  refs?: string[];
  items?: LexiconProperty;
  properties?: Record<string, LexiconProperty>;
  required?: string[];
  default?: boolean;
}

interface LexiconDef {
  type: string;
  key?: string;
  description?: string;
  record?: {
    type: string;
    properties?: Record<string, LexiconProperty>;
    required?: string[];
  };
  // Object defs (siblings of `main`, e.g. #orgAddress) carry their shape here.
  properties?: Record<string, LexiconProperty>;
  required?: string[];
}

interface LexiconDoc {
  lexicon: number;
  id: string;
  description?: string;
  defs: Record<string, LexiconDef>;
}

/**
 * Recursively find all .json files in a directory.
 */
function findJsonFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findJsonFiles(fullPath));
    } else if (entry.name.endsWith('.json')) {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * Derive expected NSID from file path relative to lexicons/ root.
 * e.g., lexicons/id/sifa/profile/self.json -> id.sifa.profile.self
 */
function pathToNsid(filePath: string): string {
  const lexiconsRoot = join(import.meta.dirname, '..', 'lexicons');
  const rel = relative(lexiconsRoot, filePath);
  return rel
    .replace(/\.json$/, '')
    .split(sep)
    .join('.');
}

/**
 * Collect all refs from a lexicon's properties (recursively through nested objects/arrays).
 */
function collectRefs(properties: Record<string, LexiconProperty>): string[] {
  const refs: string[] = [];
  for (const prop of Object.values(properties)) {
    if (prop.type === 'ref' && prop.ref) {
      refs.push(prop.ref);
    }
    if (prop.type === 'union' && prop.refs) {
      refs.push(...prop.refs);
    }
    if (prop.items) {
      if (prop.items.type === 'ref' && prop.items.ref) {
        refs.push(prop.items.ref);
      }
      if (prop.items.properties) {
        refs.push(...collectRefs(prop.items.properties));
      }
    }
    if (prop.properties) {
      refs.push(...collectRefs(prop.properties));
    }
  }
  return refs;
}

// Known user-facing text field names that should have maxGraphemes constraints.
// These are fields where users type free-form professional content.
const USER_TEXT_FIELDS = new Set([
  'headline',
  'about',
  'description',
  'company',
  'companyName',
  'onBehalfOf',
  'via',
  'title',
  'subtitle',
  'subCategory',
  'institution',
  'name',
  'comment',
  'role',
  'cause',
  'organization',
  'degree',
  'fieldOfStudy',
  'grade',
  'activities',
  'authority',
  'credentialId',
  'publisher',
  'issuer',
  'number',
  'namePronunciation',
]);

// Load all lexicon files
const lexiconFiles = findJsonFiles(LEXICONS_DIR);
const lexicons: Array<{ path: string; doc: LexiconDoc }> = lexiconFiles.map((filePath) => ({
  path: filePath,
  doc: JSON.parse(readFileSync(filePath, 'utf-8')) as LexiconDoc,
}));

// Separate record lexicons from non-record lexicons (defs, permission-set, etc.)
const recordLexicons = lexicons.filter((l) => l.doc.defs.main?.type === 'record');

describe('Lexicon JSON validity', () => {
  it.each(lexiconFiles.map((f) => [relative(LEXICONS_DIR, f), f]))(
    '%s is valid JSON',
    (_label, filePath) => {
      const content = readFileSync(filePath as string, 'utf-8');
      expect(() => JSON.parse(content)).not.toThrow();
    },
  );
});

describe('NSID matches file path', () => {
  it.each(lexicons.map((l) => [l.doc.id, l.path]))(
    '%s matches its file location',
    (nsid, filePath) => {
      const expected = pathToNsid(filePath as string);
      expect(nsid).toBe(expected);
    },
  );
});

describe('Record key conventions', () => {
  it('id.sifa.profile.self uses "literal:self" key (singleton)', () => {
    const selfLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.self');
    expect(selfLexicon).toBeDefined();
    expect(selfLexicon!.doc.defs.main.key).toBe('literal:self');
  });

  it('id.sifa.org.profile uses "literal:self" key (singleton)', () => {
    const orgLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.org.profile');
    expect(orgLexicon).toBeDefined();
    expect(orgLexicon!.doc.defs.main.key).toBe('literal:self');
  });

  // Singleton records (literal:self) are excluded from the tid-key check.
  const SINGLETON_LEXICONS = new Set(['id.sifa.profile.self', 'id.sifa.org.profile']);

  it.each(recordLexicons.filter((l) => !SINGLETON_LEXICONS.has(l.doc.id)).map((l) => [l.doc.id]))(
    '%s uses "tid" key (collection)',
    (nsid) => {
      const lexicon = recordLexicons.find((l) => l.doc.id === nsid);
      expect(lexicon).toBeDefined();
      expect(lexicon!.doc.defs.main.key).toBe('tid');
    },
  );
});

describe('User-facing text fields have maxGraphemes', () => {
  for (const { doc } of recordLexicons) {
    const properties = doc.defs.main.record?.properties;
    if (!properties) continue;

    for (const [fieldName, prop] of Object.entries(properties)) {
      if (prop.type !== 'string' || !USER_TEXT_FIELDS.has(fieldName)) continue;
      // Skip fields that use format (uri, did, datetime, language) -- those are not free-text
      if (prop.format) continue;

      it(`${doc.id}.${fieldName} has maxGraphemes`, () => {
        expect(
          prop.maxGraphemes,
          `${doc.id} field "${fieldName}" is a user-facing text field but lacks maxGraphemes`,
        ).toBeDefined();
      });
    }
  }
});

// Fields whose name ends in `At`/`Date` but which are intentionally calendar
// dates (YYYY-MM or YYYY-MM-DD), not ISO 8601 timestamps. Users typically
// remember only month/year for job and education history. AT Protocol's
// `datetime` format requires a time component, so these stay as plain strings
// and the description documents the accepted shape.
const DATE_ONLY_FIELDS = new Set([
  'id.sifa.profile.position.startedAt',
  'id.sifa.profile.position.endedAt',
  'id.sifa.profile.education.startedAt',
  'id.sifa.profile.education.endedAt',
  'id.sifa.profile.project.startedAt',
  'id.sifa.profile.project.endedAt',
  'id.sifa.project.self.startedAt',
  'id.sifa.project.self.endedAt',
  'id.sifa.profile.involvement.startedAt',
  'id.sifa.profile.involvement.endedAt',
  'id.sifa.profile.investment.startedAt',
  'id.sifa.profile.investment.endedAt',
  'id.sifa.profile.volunteering.startedAt',
  'id.sifa.profile.volunteering.endedAt',
  'id.sifa.profile.certification.issuedAt',
  'id.sifa.profile.certification.expiresAt',
  'id.sifa.profile.course.completedAt',
  'id.sifa.profile.course.startedAt',
  'id.sifa.profile.course.endedAt',
  'id.sifa.profile.honor.awardedAt',
  'id.sifa.profile.publication.publishedAt',
  'id.sifa.org.employmentAttestation.startedAt',
  'id.sifa.org.employmentAttestation.endedAt',
  'id.sifa.verification.employment.startedAt',
  'id.sifa.verification.employment.endedAt',
]);

describe('Timestamps use datetime format', () => {
  for (const { doc } of recordLexicons) {
    const properties = doc.defs.main.record?.properties;
    if (!properties) continue;

    for (const [fieldName, prop] of Object.entries(properties)) {
      if (
        prop.type === 'string' &&
        (fieldName === 'createdAt' || fieldName.endsWith('At') || fieldName.endsWith('Date'))
      ) {
        if (DATE_ONLY_FIELDS.has(`${doc.id}.${fieldName}`)) {
          it(`${doc.id}.${fieldName} is a date-only string with YYYY-MM documentation`, () => {
            expect(prop.format).toBeUndefined();
            expect(prop.description).toMatch(/YYYY-MM/);
          });
          continue;
        }
        it(`${doc.id}.${fieldName} has format "datetime"`, () => {
          expect(prop.format).toBe('datetime');
        });
      }
    }
  }
});

describe('All lexicons have a top-level description', () => {
  it.each(lexicons.map((l) => [l.doc.id]))('%s has a description', (nsid) => {
    const lexicon = lexicons.find((l) => l.doc.id === nsid);
    expect(lexicon).toBeDefined();
    expect(lexicon!.doc.description).toBeDefined();
    expect(lexicon!.doc.description!.length).toBeGreaterThan(0);
  });
});

describe('Position skills field', () => {
  const positionLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.position');
  const properties = positionLexicon?.doc.defs.main.record?.properties;
  const required = positionLexicon?.doc.defs.main.record?.required ?? [];

  it('position lexicon exists', () => {
    expect(positionLexicon).toBeDefined();
  });

  it('skills field exists and is an optional array', () => {
    expect(properties?.skills).toBeDefined();
    expect(properties?.skills?.type).toBe('array');
    expect(required).not.toContain('skills');
  });

  // Skills use id.sifa.defs#skillRef (URI-only) rather than com.atproto.repo.strongRef.
  // CIDs aren't available at write time and skill records are mutable in the same repo;
  // see sifa-lexicons#31 for the migration rationale.
  it('skills items are id.sifa.defs#skillRef references', () => {
    expect(properties?.skills?.items?.type).toBe('ref');
    expect(properties?.skills?.items?.ref).toBe('id.sifa.defs#skillRef');
  });

  it('skills array has maxLength 500', () => {
    expect(properties?.skills?.maxLength).toBe(500);
  });

  it('position without skills field is still valid (backward compatible)', () => {
    expect(required).toEqual(['title', 'startedAt', 'createdAt']);
  });

  it('company is no longer required (self-employed/freelance may omit it)', () => {
    expect(required).not.toContain('company');
  });

  it('company remains a defined, non-empty string property when present', () => {
    expect(properties?.company).toBeDefined();
    expect(properties?.company?.type).toBe('string');
    expect(properties?.company?.minLength).toBe(1);
  });
});

describe('Skill category knownValues', () => {
  const skillLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.skill');
  const category = skillLexicon?.doc.defs.main.record?.properties?.category;
  const defsDoc = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as LexiconDoc;

  // The categories Sifa actually renders. A knownValue outside this set is a
  // trap: a client picks it from the lexicon and the value lands in "Other".
  // Drift here is what produced sifa-workspace#330.
  const SUPPORTED = [
    'technical',
    'business',
    'creative',
    'interpersonal',
    'industry',
    'community',
    'security',
  ];

  it('offers exactly the categories Sifa supports', () => {
    expect(category?.knownValues).toEqual(SUPPORTED.map((t) => `id.sifa.defs#${t}`));
  });

  it('every offered value resolves to a token defined in defs.json', () => {
    for (const ref of category?.knownValues ?? []) {
      const token = ref.split('#')[1];
      expect(defsDoc.defs[token]?.type).toBe('token');
    }
  });

  it('defs#skillCategory offers the same set as the record field', () => {
    const shared = defsDoc.defs.skillCategory as { knownValues?: string[] } | undefined;
    expect(shared?.knownValues).toEqual(category?.knownValues);
  });

  it('does not offer language, which has its own record type', () => {
    // id.sifa.profile.language covers spoken languages, so a duplicate skill
    // category would fragment the data. The token stays defined for any
    // consumer already referencing it, but is no longer offered here.
    expect(category?.knownValues).not.toContain('id.sifa.defs#language');
    expect(defsDoc.defs.language?.type).toBe('token');
  });
});

describe('Position entityRef field', () => {
  const positionLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.position');
  const properties = positionLexicon?.doc.defs.main.record?.properties;
  const required = positionLexicon?.doc.defs.main.record?.required ?? [];

  it('entityRef exists as an optional string with uri format', () => {
    expect(properties?.entityRef).toBeDefined();
    expect(properties?.entityRef?.type).toBe('string');
    expect(properties?.entityRef?.format).toBe('uri');
  });

  it('entityRef is not required (absent for freetext/Independent positions)', () => {
    expect(required).not.toContain('entityRef');
  });

  it('entityRef has a description mentioning the portable entity identifier', () => {
    expect(properties?.entityRef?.description).toBeDefined();
    expect(properties?.entityRef?.description!.length).toBeGreaterThan(0);
  });
});

describe.each([
  'id.sifa.profile.education',
  'id.sifa.profile.volunteering',
  'id.sifa.profile.certification',
  'id.sifa.profile.course',
  'id.sifa.profile.honor',
])('%s entityRef field', (lexiconId) => {
  const lexicon = recordLexicons.find((l) => l.doc.id === lexiconId);
  const properties = lexicon?.doc.defs.main.record?.properties;
  const required = lexicon?.doc.defs.main.record?.required ?? [];

  it('entityRef exists as an optional string with uri format', () => {
    expect(properties?.entityRef).toBeDefined();
    expect(properties?.entityRef?.type).toBe('string');
    expect(properties?.entityRef?.format).toBe('uri');
  });

  it('entityRef is not required (absent for free-text entries)', () => {
    expect(required).not.toContain('entityRef');
  });

  it('entityRef has a description mentioning the portable entity identifier', () => {
    expect(properties?.entityRef?.description).toBeDefined();
    expect(properties?.entityRef?.description!.length).toBeGreaterThan(0);
  });
});

describe('getProfileView agentRef + currentCompanyName view fields', () => {
  const gpv = lexicons.find((l) => l.doc.id === 'id.sifa.getProfileView');

  it('the getProfileView lexicon exists', () => {
    expect(gpv).toBeDefined();
  });

  // Views that mirror their flat entity link as a canonical agentRef ref.
  // Matches the sifa-api vendored copy (src/lexicons/get-profile-view.ts).
  const agentRefViews = [
    'positionView',
    'educationView',
    'certificationView',
    'volunteeringView',
    'involvementView',
    'courseView',
    'honorView',
  ] as const;

  describe.each(agentRefViews)('%s', (viewName) => {
    const properties = gpv?.doc.defs[viewName]?.properties;
    const required = gpv?.doc.defs[viewName]?.required ?? [];

    it('agentRef exists as a ref to id.sifa.defs#agentRef', () => {
      expect(properties?.agentRef).toBeDefined();
      expect(properties?.agentRef?.type).toBe('ref');
      expect(properties?.agentRef?.ref).toBe('id.sifa.defs#agentRef');
    });

    it('agentRef is not required (additive, optional)', () => {
      expect(required).not.toContain('agentRef');
    });

    it('agentRef has a non-empty description', () => {
      expect(properties?.agentRef?.description).toBeDefined();
      expect(properties?.agentRef?.description!.length).toBeGreaterThan(0);
    });

    it('currentCompanyName exists as an optional string', () => {
      expect(properties?.currentCompanyName).toBeDefined();
      expect(properties?.currentCompanyName?.type).toBe('string');
      expect(required).not.toContain('currentCompanyName');
    });

    it('currentCompanyName has a non-empty description', () => {
      expect(properties?.currentCompanyName?.description).toBeDefined();
      expect(properties?.currentCompanyName?.description!.length).toBeGreaterThan(0);
    });
  });
});

describe('Course completedAt field', () => {
  const courseLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.course');
  const properties = courseLexicon?.doc.defs.main.record?.properties;
  const required = courseLexicon?.doc.defs.main.record?.required ?? [];

  it('completedAt is a freeform date string (no datetime format, YYYY-MM documented)', () => {
    expect(properties?.completedAt).toBeDefined();
    expect(properties?.completedAt?.type).toBe('string');
    expect(properties?.completedAt?.format).toBeUndefined();
    expect(properties?.completedAt?.description).toMatch(/YYYY-MM/);
  });

  it('completedAt is not required (many courses have no recorded date)', () => {
    expect(required).not.toContain('completedAt');
  });

  it('completedAt has a description', () => {
    expect(properties?.completedAt?.description).toBeDefined();
    expect(properties?.completedAt?.description!.length).toBeGreaterThan(0);
  });
});

describe.each([
  ['id.sifa.profile.volunteering', ['startedAt', 'endedAt']],
  ['id.sifa.profile.certification', ['issuedAt', 'expiresAt']],
  ['id.sifa.profile.honor', ['awardedAt']],
  ['id.sifa.profile.publication', ['publishedAt']],
  ['id.sifa.profile.course', ['startedAt', 'endedAt']],
] as const)('%s freeform date fields', (lexiconId, fields) => {
  const lexicon = recordLexicons.find((l) => l.doc.id === lexiconId);
  const properties = lexicon?.doc.defs.main.record?.properties;

  it.each(fields)('%s is a freeform date string (no datetime format, YYYY-MM documented)', (f) => {
    expect(properties?.[f]).toBeDefined();
    expect(properties?.[f]?.type).toBe('string');
    expect(properties?.[f]?.format).toBeUndefined();
    expect(properties?.[f]?.description).toMatch(/YYYY-MM/);
  });

  it('createdAt still uses datetime format', () => {
    expect(properties?.createdAt?.format).toBe('datetime');
  });
});

describe('Publication subtitle field', () => {
  const publicationLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.publication');
  const properties = publicationLexicon?.doc.defs.main.record?.properties;
  const required = publicationLexicon?.doc.defs.main.record?.required ?? [];

  it('subtitle exists as an optional string', () => {
    expect(properties?.subtitle).toBeDefined();
    expect(properties?.subtitle?.type).toBe('string');
  });

  it('subtitle matches title length constraints (200/2000)', () => {
    expect(properties?.subtitle?.maxGraphemes).toBe(200);
    expect(properties?.subtitle?.maxLength).toBe(2000);
  });

  it('subtitle is not required (many publications have none)', () => {
    expect(required).not.toContain('subtitle');
  });

  it('subtitle has a description', () => {
    expect(properties?.subtitle?.description).toBeDefined();
    expect(properties?.subtitle?.description!.length).toBeGreaterThan(0);
  });
});

describe('Skill subCategory field', () => {
  const skillLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.skill');
  const properties = skillLexicon?.doc.defs.main.record?.properties;
  const required = skillLexicon?.doc.defs.main.record?.required ?? [];

  it('subCategory exists as an optional string', () => {
    expect(properties?.subCategory).toBeDefined();
    expect(properties?.subCategory?.type).toBe('string');
  });

  it('subCategory is freeform (no knownValues, unlike category)', () => {
    expect((properties?.subCategory as { knownValues?: string[] })?.knownValues).toBeUndefined();
  });

  it('subCategory matches the name field length constraints (64/640)', () => {
    expect(properties?.subCategory?.maxGraphemes).toBe(64);
    expect(properties?.subCategory?.maxLength).toBe(640);
  });

  it('subCategory is not required (skills need no grouping)', () => {
    expect(required).not.toContain('subCategory');
  });

  it('subCategory description mentions the user-defined grouping under category', () => {
    expect(properties?.subCategory?.description).toBeDefined();
    expect(properties?.subCategory?.description).toMatch(/category/i);
  });
});

describe('id.sifa.profile.self presentation overrides', () => {
  const selfLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.self');
  const properties = selfLexicon?.doc.defs.main.record?.properties;
  const required = selfLexicon?.doc.defs.main.record?.required ?? [];

  it('lexicon exists', () => {
    expect(selfLexicon).toBeDefined();
  });

  it('description no longer claims fields are non-duplicative of app.bsky.actor.profile', () => {
    expect(selfLexicon?.doc.description).toBeDefined();
    expect(selfLexicon!.doc.description).not.toMatch(/does not duplicate/i);
  });

  describe('displayName', () => {
    it('exists as an optional string field', () => {
      expect(properties?.displayName).toBeDefined();
      expect(properties?.displayName?.type).toBe('string');
      expect(required).not.toContain('displayName');
    });

    it('matches app.bsky.actor.profile.displayName constraints (64/640)', () => {
      expect(properties?.displayName?.maxGraphemes).toBe(64);
      expect(properties?.displayName?.maxLength).toBe(640);
    });
  });

  describe('headline', () => {
    // Long enough for headlines imported from other professional networks
    // (220 characters); maxLength keeps the usual 10:1 byte ratio.
    it('allows 220 graphemes / 2200 bytes', () => {
      expect(properties?.headline?.maxGraphemes).toBe(220);
      expect(properties?.headline?.maxLength).toBe(2200);
    });
  });

  describe('avatar', () => {
    it('exists as an optional blob field', () => {
      expect(properties?.avatar).toBeDefined();
      expect(properties?.avatar?.type).toBe('blob');
      expect(required).not.toContain('avatar');
    });

    it('accepts any image type (#833)', () => {
      expect(properties?.avatar?.accept).toEqual(['image/*']);
    });

    it('sets no size cap (#833)', () => {
      expect(properties?.avatar?.maxSize).toBeUndefined();
    });
  });

  describe('pronouns', () => {
    it('exists as an optional string field', () => {
      expect(properties?.pronouns).toBeDefined();
      expect(properties?.pronouns?.type).toBe('string');
      expect(required).not.toContain('pronouns');
    });

    it('matches app.bsky.actor.profile.pronouns constraints (20/200)', () => {
      expect(properties?.pronouns?.maxGraphemes).toBe(20);
      expect(properties?.pronouns?.maxLength).toBe(200);
    });

    it('description identifies the field as a professional-context override', () => {
      expect(properties?.pronouns?.description).toMatch(/professional/i);
    });
  });

  describe('givenName', () => {
    it('exists as an optional string field', () => {
      expect(properties?.givenName).toBeDefined();
      expect(properties?.givenName?.type).toBe('string');
      expect(required).not.toContain('givenName');
    });

    it('has maxGraphemes 64 and maxLength 640', () => {
      expect(properties?.givenName?.maxGraphemes).toBe(64);
      expect(properties?.givenName?.maxLength).toBe(640);
    });

    it('description references Schema.org Person.givenName', () => {
      expect(properties?.givenName?.description ?? '').toContain('Schema.org');
      expect(properties?.givenName?.description ?? '').toContain('Person.givenName');
    });
  });

  describe('familyName', () => {
    it('exists as an optional string field', () => {
      expect(properties?.familyName).toBeDefined();
      expect(properties?.familyName?.type).toBe('string');
      expect(required).not.toContain('familyName');
    });

    it('has maxGraphemes 64 and maxLength 640', () => {
      expect(properties?.familyName?.maxGraphemes).toBe(64);
      expect(properties?.familyName?.maxLength).toBe(640);
    });

    it('description references Schema.org Person.familyName', () => {
      expect(properties?.familyName?.description ?? '').toContain('Schema.org');
      expect(properties?.familyName?.description ?? '').toContain('Person.familyName');
    });
  });
});

describe('External lexicon references exist', () => {
  // Collect all external refs (not starting with # or id.sifa.)
  const externalRefs = new Set<string>();

  for (const { doc } of lexicons) {
    for (const def of Object.values(doc.defs)) {
      if (def.type !== 'record' || !def.record?.properties) continue;

      for (const ref of collectRefs(def.record.properties)) {
        // Strip fragment (e.g., "com.atproto.label.defs#selfLabels" -> "com.atproto.label.defs")
        const baseRef = ref.split('#')[0];
        // Skip internal refs (empty base means #fragment within same doc, or id.sifa.* refs)
        if (baseRef === '' || baseRef.startsWith('id.sifa.')) continue;
        externalRefs.add(baseRef);
      }
    }
  }

  it.each([...externalRefs].map((ref) => [ref]))(
    'external ref %s has a corresponding file in external-lexicons/',
    (ref) => {
      const refPath = join(EXTERNAL_DIR, ...(ref as string).split('.'));
      const expectedFile = refPath + '.json';
      expect(
        () => readFileSync(expectedFile, 'utf-8'),
        `Expected external lexicon file at ${expectedFile}`,
      ).not.toThrow();
    },
  );
});

describe('community location adoption', () => {
  const profilesWithLocation = ['self.json', 'position.json', 'education.json', 'location.json'];
  for (const file of profilesWithLocation) {
    it(`${file} references community.lexicon.location.address`, () => {
      const lex = JSON.parse(
        readFileSync(join(LEXICONS_DIR, 'profile', file), 'utf-8'),
      ) as LexiconDoc;
      const properties = lex.defs.main.record?.properties ?? {};
      const refs = collectRefs(properties);
      expect(refs).toContain('community.lexicon.location.address');
      expect(refs).not.toContain('id.sifa.defs#locationAddress');
    });
  }
});

describe('id.sifa.profile.presentation coverImage field', () => {
  const lexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.presentation');
  const properties = lexicon?.doc.defs.main.record?.properties;
  const required = lexicon?.doc.defs.main.record?.required ?? [];

  it('lexicon exists', () => {
    expect(lexicon).toBeDefined();
  });

  it('coverImage exists as an optional blob field', () => {
    expect(properties?.coverImage).toBeDefined();
    expect(properties?.coverImage?.type).toBe('blob');
    expect(required).not.toContain('coverImage');
  });

  it('coverImage accepts any image type (#833)', () => {
    expect(properties?.coverImage?.accept).toEqual(['image/*']);
  });

  it('coverImage sets no size cap (#833)', () => {
    expect(properties?.coverImage?.maxSize).toBeUndefined();
  });

  it('coverImage has a description', () => {
    expect(properties?.coverImage?.description).toBeDefined();
    expect(properties?.coverImage?.description!.length).toBeGreaterThan(0);
  });
});

describe('id.sifa.profile.presentationDelivery address field', () => {
  const lexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.presentationDelivery');
  const properties = lexicon?.doc.defs.main.record?.properties;
  const required = lexicon?.doc.defs.main.record?.required ?? [];

  it('lexicon exists', () => {
    expect(lexicon).toBeDefined();
  });

  it('address is an optional community.lexicon.location.address ref', () => {
    expect(properties?.address?.type).toBe('ref');
    expect(properties?.address?.ref).toBe('community.lexicon.location.address');
    expect(required).not.toContain('address');
  });

  it('retains the legacy free-text location string for dual-read', () => {
    expect(properties?.location?.type).toBe('string');
  });

  it('address has a description', () => {
    expect(properties?.address?.description).toBeDefined();
    expect(properties?.address?.description!.length).toBeGreaterThan(0);
  });
});

describe('id.sifa.org.profile lexicon', () => {
  const orgProfile = recordLexicons.find((l) => l.doc.id === 'id.sifa.org.profile');
  const properties = orgProfile?.doc.defs.main.record?.properties;
  const required = orgProfile?.doc.defs.main.record?.required ?? [];

  it('personalProfileVisible is an optional boolean defaulting to false', () => {
    expect(properties?.personalProfileVisible?.type).toBe('boolean');
    expect(properties?.personalProfileVisible?.default).toBe(false);
    expect(required).not.toContain('personalProfileVisible');
  });

  it('personalProfileVisible describes the sole-trader case it exists for', () => {
    const description = properties?.personalProfileVisible?.description ?? '';
    expect(description).toMatch(/sole trader/i);
    expect(description).toMatch(/personal profile/i);
  });
});

describe('id.sifa.profile.involvement lexicon', () => {
  const involvement = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.involvement');
  const properties = involvement?.doc.defs.main.record?.properties;
  const required = involvement?.doc.defs.main.record?.required ?? [];

  it('lexicon exists as a tid-keyed record', () => {
    expect(involvement).toBeDefined();
    expect(involvement!.doc.defs.main.type).toBe('record');
    expect(involvement!.doc.defs.main.key).toBe('tid');
  });

  it('requires only kind and createdAt', () => {
    expect(required).toEqual(['kind', 'createdAt']);
  });

  it('kind is a string with the five involvement NSID tokens', () => {
    expect(properties?.kind?.type).toBe('string');
    expect((properties?.kind as { knownValues?: string[] })?.knownValues).toEqual([
      'id.sifa.defs#involvementOpenSource',
      'id.sifa.defs#involvementCommunity',
      'id.sifa.defs#involvementCharity',
      'id.sifa.defs#involvementCivic',
      'id.sifa.defs#involvementOther',
    ]);
  });

  it('upstream is an optional string (a one-off contribution need not name an org)', () => {
    expect(properties?.upstream?.type).toBe('string');
    expect(required).not.toContain('upstream');
  });

  it('upstreamDid is an optional did-format string', () => {
    expect(properties?.upstreamDid?.type).toBe('string');
    expect(properties?.upstreamDid?.format).toBe('did');
    expect(required).not.toContain('upstreamDid');
  });

  it('upstreamUrl is an optional uri-format string', () => {
    expect(properties?.upstreamUrl?.type).toBe('string');
    expect(properties?.upstreamUrl?.format).toBe('uri');
  });

  it('startedAt and endedAt are freeform date strings (no datetime format, YYYY-MM documented)', () => {
    expect(properties?.startedAt?.type).toBe('string');
    expect(properties?.startedAt?.format).toBeUndefined();
    expect(properties?.startedAt?.description).toMatch(/YYYY-MM/);
    expect(properties?.endedAt?.format).toBeUndefined();
    expect(properties?.endedAt?.description).toMatch(/YYYY-MM/);
  });

  it('links is an optional array of id.sifa.defs#artifactLink with maxLength 500', () => {
    expect(properties?.links?.type).toBe('array');
    expect(properties?.links?.maxLength).toBe(500);
    expect(properties?.links?.items?.type).toBe('ref');
    expect(properties?.links?.items?.ref).toBe('id.sifa.defs#artifactLink');
    expect(required).not.toContain('links');
  });

  it('createdAt uses datetime format', () => {
    expect(properties?.createdAt?.format).toBe('datetime');
  });

  it('entityRef is an optional uri-format string (portable org link, #241 pattern)', () => {
    expect(properties?.entityRef?.type).toBe('string');
    expect(properties?.entityRef?.format).toBe('uri');
    expect(required).not.toContain('entityRef');
  });

  it('location is an optional community.lexicon.location.address ref', () => {
    expect(properties?.location?.type).toBe('ref');
    expect(properties?.location?.ref).toBe('community.lexicon.location.address');
    expect(required).not.toContain('location');
  });

  it('skills is an optional array of id.sifa.defs#skillRef with maxLength 500', () => {
    expect(properties?.skills?.type).toBe('array');
    expect(properties?.skills?.maxLength).toBe(500);
    expect(properties?.skills?.items?.ref).toBe('id.sifa.defs#skillRef');
    expect(required).not.toContain('skills');
  });
});

describe('id.sifa.defs involvement additions', () => {
  interface DefsDoc {
    defs: Record<
      string,
      {
        type: string;
        description?: string;
        knownValues?: string[];
        required?: string[];
        properties?: Record<
          string,
          { type: string; format?: string; knownValues?: string[]; maxGraphemes?: number }
        >;
      }
    >;
  }
  const defs = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as DefsDoc;

  it('involvementKind is a string def with the five NSID tokens', () => {
    expect(defs.defs.involvementKind?.type).toBe('string');
    expect(defs.defs.involvementKind?.knownValues).toEqual([
      'id.sifa.defs#involvementOpenSource',
      'id.sifa.defs#involvementCommunity',
      'id.sifa.defs#involvementCharity',
      'id.sifa.defs#involvementCivic',
      'id.sifa.defs#involvementOther',
    ]);
  });

  it.each([
    'involvementOpenSource',
    'involvementCommunity',
    'involvementCharity',
    'involvementCivic',
    'involvementOther',
  ])('declares the %s token', (token) => {
    expect(defs.defs[token]?.type).toBe('token');
    expect(defs.defs[token]?.description?.length).toBeGreaterThan(0);
  });

  it('artifactLink is an object def requiring a uri-format url', () => {
    expect(defs.defs.artifactLink?.type).toBe('object');
    expect(defs.defs.artifactLink?.required).toEqual(['url']);
    expect(defs.defs.artifactLink?.properties?.url?.type).toBe('string');
    expect(defs.defs.artifactLink?.properties?.url?.format).toBe('uri');
  });

  it('artifactLink.kind is a bare-string enum and label is capped', () => {
    expect(defs.defs.artifactLink?.properties?.kind?.type).toBe('string');
    expect(defs.defs.artifactLink?.properties?.kind?.knownValues).toContain('pull-request');
    expect(defs.defs.artifactLink?.properties?.kind?.knownValues).toContain('release');
    expect(defs.defs.artifactLink?.properties?.label?.maxGraphemes).toBe(200);
  });
});

describe('id.sifa.getProfileView query lexicon', () => {
  interface XrpcDoc {
    defs: {
      main: {
        type: string;
        parameters?: { required?: string[]; properties?: Record<string, LexiconProperty> };
        output?: { encoding?: string; schema?: LexiconProperty };
        errors?: { name: string; description?: string }[];
      };
      profileView?: {
        type: string;
        required?: string[];
        properties?: Record<string, LexiconProperty>;
      };
    } & Record<string, { type: string }>;
  }
  const doc = JSON.parse(
    readFileSync(join(LEXICONS_DIR, 'getProfileView.json'), 'utf-8'),
  ) as XrpcDoc;

  it('main is a query with a required at-identifier actor param', () => {
    expect(doc.defs.main.type).toBe('query');
    expect(doc.defs.main.parameters?.required).toContain('actor');
    expect(doc.defs.main.parameters?.properties?.actor?.type).toBe('string');
    expect(doc.defs.main.parameters?.properties?.actor?.format).toBe('at-identifier');
  });

  it('outputs application/json referencing #profileView', () => {
    expect(doc.defs.main.output?.encoding).toBe('application/json');
    expect(doc.defs.main.output?.schema?.type).toBe('ref');
    expect(doc.defs.main.output?.schema?.ref).toBe('#profileView');
  });

  it('declares a ProfileNotFound error', () => {
    expect(doc.defs.main.errors?.map((e) => e.name)).toContain('ProfileNotFound');
  });

  it('profileView requires did and handle', () => {
    expect(doc.defs.profileView?.type).toBe('object');
    expect(doc.defs.profileView?.required).toEqual(expect.arrayContaining(['did', 'handle']));
    expect(doc.defs.profileView?.properties?.did?.format).toBe('did');
    expect(doc.defs.profileView?.properties?.handle?.format).toBe('handle');
  });

  it.each([
    ['positions', '#positionView'],
    ['education', '#educationView'],
    ['skills', '#skillView'],
    ['certifications', '#certificationView'],
    ['projects', '#projectView'],
    ['volunteering', '#volunteeringView'],
    ['involvement', '#involvementView'],
    ['publications', '#publicationView'],
    ['courses', '#courseView'],
    ['presentations', '#presentationView'],
    ['presentationDeliveries', '#presentationDeliveryView'],
    ['honors', '#honorView'],
    ['languages', '#languageView'],
    ['externalAccounts', '#externalAccountView'],
    ['locations', '#locationView'],
    ['activeApps', '#activeAppView'],
  ] as const)('profileView.%s is an array of %s', (field, ref) => {
    const prop = doc.defs.profileView?.properties?.[field];
    expect(prop?.type).toBe('array');
    expect(prop?.items?.type).toBe('ref');
    expect(prop?.items?.ref).toBe(ref);
  });

  it('every local def referenced by the view is defined in the document', () => {
    const defNames = new Set(Object.keys(doc.defs));
    const localRefs = new Set<string>();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key === 'ref' && typeof value === 'string' && value.startsWith('#')) {
          localRefs.add(value.slice(1));
        }
        walk(value);
      }
    };
    walk(doc.defs);
    for (const ref of localRefs) {
      expect(defNames, `local ref #${ref} must resolve to a def`).toContain(ref);
    }
  });
});

describe('id.sifa.confirmation lexicon', () => {
  const confirmation = recordLexicons.find((l) => l.doc.id === 'id.sifa.confirmation');
  const properties = confirmation?.doc.defs.main.record?.properties;
  const required = confirmation?.doc.defs.main.record?.required ?? [];

  it('exists as a tid-keyed record', () => {
    expect(confirmation).toBeDefined();
    expect(confirmation!.doc.defs.main.type).toBe('record');
    expect(confirmation!.doc.defs.main.key).toBe('tid');
  });

  it('requires subject, relation, and createdAt', () => {
    expect(required).toEqual(['subject', 'relation', 'createdAt']);
  });

  // The subject strongRef deliberately carries no collection constraint: one
  // confirmation record type serves co-speaker credits, project membership,
  // and every people-link section we add later.
  it('subject is a com.atproto.repo.strongRef', () => {
    expect(properties?.subject?.type).toBe('ref');
    expect(properties?.subject?.ref).toBe('com.atproto.repo.strongRef');
  });

  it('subject description says the CID is an integrity hint, not a join key', () => {
    expect(properties?.subject?.description ?? '').toMatch(/AT-URI/);
    expect(properties?.subject?.description ?? '').toMatch(/integrity hint/i);
  });

  it('relation references id.sifa.defs#confirmationRelation', () => {
    expect(properties?.relation?.type).toBe('ref');
    expect(properties?.relation?.ref).toBe('id.sifa.defs#confirmationRelation');
  });

  it('createdAt uses datetime format', () => {
    expect(properties?.createdAt?.format).toBe('datetime');
  });

  // Without a snapshot, a claimer can rename "Volunteer bake sale" to anything
  // they like after you confirm and your record still vouches for it. Mirrors
  // skillName on id.sifa.endorsement, which exists for the same reason.
  it('subjectName snapshots what was confirmed', () => {
    expect(properties?.subjectName?.type).toBe('string');
    expect(properties?.subjectName?.maxGraphemes).toBe(300);
    expect(required).not.toContain('subjectName');
  });

  it('subjectName description explains the drift check it enables', () => {
    expect(properties?.subjectName?.description ?? '').toMatch(/renamed|changed|drift/i);
  });

  // Third-party implementers need to know the claim is readable from the
  // claimer's repo before anyone confirms it. That is inherent to atproto and
  // should not be a surprise.
  it('description warns that the claim is public before confirmation', () => {
    expect(confirmation!.doc.description ?? '').toMatch(/public/i);
    expect(confirmation!.doc.description ?? '').toMatch(/before/i);
  });
});

describe('id.sifa.defs confirmation additions', () => {
  interface DefsDoc {
    defs: Record<
      string,
      {
        type: string;
        description?: string;
        knownValues?: string[];
        required?: string[];
        properties?: Record<
          string,
          { type: string; format?: string; knownValues?: string[]; maxGraphemes?: number }
        >;
      }
    >;
  }
  const defs = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as DefsDoc;

  it('confirmationRelation names every shipped relation', () => {
    expect(defs.defs.confirmationRelation?.type).toBe('string');
    expect(defs.defs.confirmationRelation?.knownValues).toEqual([
      'id.sifa.defs#coSpeaker',
      'id.sifa.defs#projectMember',
      'id.sifa.defs#author',
      'id.sifa.defs#collaborator',
      'id.sifa.defs#colleague',
    ]);
  });

  it.each(['coSpeaker', 'projectMember', 'author', 'collaborator', 'colleague'])(
    'declares the %s token',
    (token) => {
      expect(defs.defs[token]?.type).toBe('token');
      expect(defs.defs[token]?.description?.length).toBeGreaterThan(0);
    },
  );

  it('projectMemberRef requires only a did', () => {
    expect(defs.defs.projectMemberRef?.type).toBe('object');
    expect(defs.defs.projectMemberRef?.required).toEqual(['did']);
    expect(defs.defs.projectMemberRef?.properties?.did?.type).toBe('string');
    expect(defs.defs.projectMemberRef?.properties?.did?.format).toBe('did');
  });

  it('projectMemberRef.role reuses the projectRole known values', () => {
    expect(defs.defs.projectMemberRef?.properties?.role?.knownValues).toEqual(
      defs.defs.projectRole?.knownValues,
    );
  });

  it('projectMemberRef.title is capped free text', () => {
    expect(defs.defs.projectMemberRef?.properties?.title?.type).toBe('string');
    expect(defs.defs.projectMemberRef?.properties?.title?.maxGraphemes).toBe(128);
  });
});

describe('id.sifa.profile.involvement collaborators field', () => {
  const involvement = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.involvement');
  const properties = involvement?.doc.defs.main.record?.properties;
  const required = involvement?.doc.defs.main.record?.required ?? [];

  // Same shape as project members, because it is the same relation: people you
  // did this with. Reusing projectMemberRef rather than minting a parallel def
  // that differs only in name.
  it('collaborators is an optional array of id.sifa.defs#projectMemberRef', () => {
    expect(properties?.collaborators?.type).toBe('array');
    expect(properties?.collaborators?.items?.type).toBe('ref');
    expect(properties?.collaborators?.items?.ref).toBe('id.sifa.defs#projectMemberRef');
    expect(required).not.toContain('collaborators');
  });

  it('collaborators caps at 500', () => {
    expect(properties?.collaborators?.maxLength).toBe(500);
  });

  it('collaborators description points at id.sifa.confirmation', () => {
    expect(properties?.collaborators?.description ?? '').toContain('id.sifa.confirmation');
  });

  it('involvement declares sameAs, so a collaborator can keep their own entry', () => {
    expect(properties?.sameAs?.ref).toBe('id.sifa.defs#externalRecordRef');
    expect(required).not.toContain('sameAs');
  });
});

describe('id.sifa.profile.publication authors are confirmable', () => {
  const publication = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.publication');
  const properties = publication?.doc.defs.main.record?.properties;

  // The name is required and the DID optional on purpose: an ORCID import knows
  // who wrote a paper without knowing whether they are on atproto at all.
  it('an author needs a name and may carry a did', () => {
    const authorDef = publication?.doc.defs.author as
      | { required?: string[]; properties?: Record<string, { format?: string }> }
      | undefined;
    expect(authorDef?.required).toEqual(['name']);
    expect(authorDef?.properties?.did?.format).toBe('did');
  });

  it('publication declares sameAs', () => {
    expect(properties?.sameAs?.ref).toBe('id.sifa.defs#externalRecordRef');
  });
});

describe('id.sifa.profile.project members field', () => {
  const project = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.project');
  const properties = project?.doc.defs.main.record?.properties;
  const required = project?.doc.defs.main.record?.required ?? [];

  it('members is an optional array of id.sifa.defs#projectMemberRef', () => {
    expect(properties?.members?.type).toBe('array');
    expect(properties?.members?.items?.type).toBe('ref');
    expect(properties?.members?.items?.ref).toBe('id.sifa.defs#projectMemberRef');
    expect(required).not.toContain('members');
  });

  it('members caps at 500', () => {
    expect(properties?.members?.maxLength).toBe(500);
  });

  // A named person's own profile must never render a record from someone
  // else's repo: the author could rename it to anything at any time. They keep
  // their own entry and link it back with projectRef.
  it('members description rules out rendering this record on the named person profile', () => {
    expect(properties?.members?.description ?? '').toMatch(/own record|their own/i);
  });

  // projectRef is the hierarchical relation: this personal entry corresponds to
  // a canonical id.sifa.project.self. Peer sameness moved to sameAs, because
  // conflating the two left no name for it on presentationDelivery, where
  // presentationRef already means "instance of that talk".
  it('projectRef stays the hierarchical link to project.self', () => {
    expect(properties?.projectRef?.description ?? '').toContain('id.sifa.project.self');
    expect(properties?.projectRef?.description ?? '').not.toContain('another person');
  });

  // Naming someone is a claim, not a fact. The lexicon has to say so, because
  // an implementer reading only the schema would otherwise render the DID as
  // an established team member.
  it('members description points at id.sifa.confirmation for the consent half', () => {
    expect(properties?.members?.description ?? '').toContain('id.sifa.confirmation');
  });
});

describe('sameAs peer link', () => {
  // One field name across every record type that can name another person, for
  // the same reason id.sifa.confirmation is one record type: the relation is
  // identical, and a per-collection name would be four spellings of it.
  const withSameAs = ['id.sifa.profile.project', 'id.sifa.profile.presentationDelivery'] as const;

  it.each(withSameAs)('%s declares an optional sameAs', (nsid) => {
    const lexicon = recordLexicons.find((l) => l.doc.id === nsid);
    const properties = lexicon?.doc.defs.main.record?.properties;
    const required = lexicon?.doc.defs.main.record?.required ?? [];
    expect(properties?.sameAs?.type).toBe('ref');
    expect(properties?.sameAs?.ref).toBe('id.sifa.defs#externalRecordRef');
    expect(required).not.toContain('sameAs');
  });

  // externalRecordRef rather than strongRef: the CID is an integrity hint and
  // the reference must resolve live, because the other person edits their
  // record without that invalidating the link.
  it.each(withSameAs)('%s sameAs description says it is the same real thing', (nsid) => {
    const lexicon = recordLexicons.find((l) => l.doc.id === nsid);
    const description = lexicon?.doc.defs.main.record?.properties?.sameAs?.description ?? '';
    expect(description).toMatch(/same/i);
    expect(description).toMatch(/own/i);
  });

  // Composition, not sameness. A delivery is an instance of a talk; it is not
  // another copy of one.
  it('presentationDelivery keeps presentationRef for the parent talk', () => {
    const lexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.presentationDelivery');
    const description =
      lexicon?.doc.defs.main.record?.properties?.presentationRef?.description ?? '';
    expect(description).toContain('id.sifa.profile.presentation');
    expect(description).not.toMatch(/same project|another person/i);
  });
});

describe('retired collaborative project lexicons', () => {
  it.each(['id.sifa.project.member', 'id.sifa.project.membership'])(
    '%s is marked deprecated in favour of id.sifa.confirmation',
    (nsid) => {
      const lexicon = recordLexicons.find((l) => l.doc.id === nsid);
      expect(lexicon).toBeDefined();
      expect(lexicon!.doc.description).toMatch(/DEPRECATED/);
      expect(lexicon!.doc.description).toContain('id.sifa.confirmation');
    },
  );
});

describe('openToWorkStatus commissions token', () => {
  interface DefsDoc {
    defs: {
      openToWorkStatus: { knownValues: string[] };
      commissions?: { type: string; description: string };
      contractRoles?: { type: string; description: string };
    };
  }
  interface SelfDoc {
    defs: {
      main: {
        record: {
          properties: {
            openTo: { items: { knownValues: string[] } };
          };
        };
      };
    };
  }
  const defs = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as DefsDoc;
  const self = JSON.parse(
    readFileSync(join(LEXICONS_DIR, 'profile', 'self.json'), 'utf-8'),
  ) as SelfDoc;

  it('defs.json declares a commissions token', () => {
    expect(defs.defs.commissions).toBeDefined();
    expect(defs.defs.commissions?.type).toBe('token');
    expect(defs.defs.commissions?.description).toMatch(/commissioned creative work/i);
  });

  it('openToWorkStatus knownValues includes id.sifa.defs#commissions', () => {
    expect(defs.defs.openToWorkStatus.knownValues).toContain('id.sifa.defs#commissions');
  });

  it('profile/self.json openTo knownValues includes id.sifa.defs#commissions', () => {
    expect(self.defs.main.record.properties.openTo.items.knownValues).toContain(
      'id.sifa.defs#commissions',
    );
  });

  it('profile/self.json openTo knownValues stays in sync with defs.json openToWorkStatus', () => {
    expect([...self.defs.main.record.properties.openTo.items.knownValues].sort()).toEqual(
      [...defs.defs.openToWorkStatus.knownValues].sort(),
    );
  });

  it('contractRoles description distinguishes B2B contract from individual commissions', () => {
    expect(defs.defs.contractRoles?.description).toMatch(/B2B|consulting|project-based/i);
    expect(defs.defs.contractRoles?.description).not.toMatch(
      /^Open to contract or freelance work\.$/,
    );
  });
});

describe('openToWorkStatus speakingEngagements token', () => {
  interface DefsDoc {
    defs: {
      openToWorkStatus: { knownValues: string[] };
      speakingEngagements?: { type: string; description: string };
    };
  }
  interface SelfDoc {
    defs: {
      main: {
        record: {
          properties: {
            openTo: { items: { knownValues: string[] } };
          };
        };
      };
    };
  }
  const defs = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as DefsDoc;
  const self = JSON.parse(
    readFileSync(join(LEXICONS_DIR, 'profile', 'self.json'), 'utf-8'),
  ) as SelfDoc;

  it('defs.json declares a speakingEngagements token', () => {
    expect(defs.defs.speakingEngagements).toBeDefined();
    expect(defs.defs.speakingEngagements?.type).toBe('token');
    expect(defs.defs.speakingEngagements?.description).toMatch(/speak/i);
  });

  it('openToWorkStatus knownValues includes id.sifa.defs#speakingEngagements', () => {
    expect(defs.defs.openToWorkStatus.knownValues).toContain('id.sifa.defs#speakingEngagements');
  });

  it('profile/self.json openTo knownValues includes id.sifa.defs#speakingEngagements', () => {
    expect(self.defs.main.record.properties.openTo.items.knownValues).toContain(
      'id.sifa.defs#speakingEngagements',
    );
  });
});

describe('Board and advisory employment types', () => {
  interface DefsDoc {
    defs: Record<
      string,
      {
        type: string;
        description?: string;
        knownValues?: string[];
      }
    >;
  }
  const defs = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as DefsDoc;
  const positionLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.position');
  const properties = positionLexicon?.doc.defs.main.record?.properties;
  const employmentType = properties?.employmentType as { knownValues?: string[] } | undefined;

  // The three roles are career-shaped -- a title, duties, a term -- so they belong on
  // position rather than on the investment record. See sifa-lexicons#86.
  it.each(['boardMember', 'boardObserver', 'advisor'])('declares the %s token', (token) => {
    expect(defs.defs[token]?.type).toBe('token');
    expect(defs.defs[token]?.description?.length).toBeGreaterThan(0);
  });

  it('defs.employmentType knownValues include the three new tokens', () => {
    expect(defs.defs.employmentType?.knownValues).toContain('id.sifa.defs#boardMember');
    expect(defs.defs.employmentType?.knownValues).toContain('id.sifa.defs#boardObserver');
    expect(defs.defs.employmentType?.knownValues).toContain('id.sifa.defs#advisor');
  });

  it('position.employmentType knownValues stay in sync with defs.json employmentType', () => {
    expect([...(employmentType?.knownValues ?? [])].sort()).toEqual(
      [...(defs.defs.employmentType?.knownValues ?? [])].sort(),
    );
  });

  // A non-executive director is not an employee, and neither is a volunteer -- the field
  // has never been payroll-only. Kept as-is rather than renamed: a breaking rename buys
  // nothing for users.
  it('boardObserver description distinguishes it from boardMember by the absence of a vote', () => {
    expect(defs.defs.boardObserver?.description).toMatch(/observ|no vote|non-voting/i);
    expect(defs.defs.boardObserver?.description).not.toBe(defs.defs.boardMember?.description);
  });

  it('the existing employment types are preserved', () => {
    for (const token of ['fullTime', 'partTime', 'contract', 'freelance', 'volunteer']) {
      expect(defs.defs.employmentType?.knownValues).toContain(`id.sifa.defs#${token}`);
    }
  });
});

describe('Position onBehalfOf field', () => {
  const positionLexicon = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.position');
  const properties = positionLexicon?.doc.defs.main.record?.properties;
  const required = positionLexicon?.doc.defs.main.record?.required ?? [];

  // A board seat held as a fund's representative is a disclosure, not a role type: the
  // person answers to a third party. Independent seats simply omit it.
  it('onBehalfOf exists as an optional string with a grapheme cap', () => {
    expect(properties?.onBehalfOf).toBeDefined();
    expect(properties?.onBehalfOf?.type).toBe('string');
    expect(properties?.onBehalfOf?.maxGraphemes).toBe(256);
    expect(required).not.toContain('onBehalfOf');
  });

  // The referent is usually an organization but can be a person (a family-office
  // principal), and a DID does not distinguish the two, so the field stays permissive.
  it('onBehalfOfDid is an optional did-format string', () => {
    expect(properties?.onBehalfOfDid?.type).toBe('string');
    expect(properties?.onBehalfOfDid?.format).toBe('did');
    expect(required).not.toContain('onBehalfOfDid');
  });

  it('onBehalfOfEntityRef is an optional uri-format string', () => {
    expect(properties?.onBehalfOfEntityRef?.type).toBe('string');
    expect(properties?.onBehalfOfEntityRef?.format).toBe('uri');
    expect(required).not.toContain('onBehalfOfEntityRef');
  });

  it('onBehalfOf description explains the representation disclosure', () => {
    expect(properties?.onBehalfOf?.description).toMatch(/behalf|represent/i);
  });

  it('position required fields are unchanged (backward compatible)', () => {
    expect(required).toEqual(['title', 'startedAt', 'createdAt']);
  });
});

describe('id.sifa.profile.investment', () => {
  const investment = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.investment');
  const properties = investment?.doc.defs.main.record?.properties;
  const required = investment?.doc.defs.main.record?.required ?? [];

  it('exists as a tid-keyed record', () => {
    expect(investment).toBeDefined();
    expect(investment?.doc.defs.main.key).toBe('tid');
  });

  // Money-in only. Board seats and advisory roles are career-shaped and live on
  // position; granted equity is compensation, not capital at risk. See #86.
  it('description states that this record is capital deployed, not a role', () => {
    expect(investment?.doc.description).toMatch(/capital/i);
  });

  // An investment renders as a list rather than a timeline, so a missing month does not
  // break the display the way it would on a career entry. Only the company is essential.
  it('requires only company and createdAt', () => {
    expect(required).toEqual(['company', 'createdAt']);
  });

  it('company is a non-empty capped string', () => {
    expect(properties?.company?.type).toBe('string');
    expect(properties?.company?.minLength).toBe(1);
    expect(properties?.company?.maxGraphemes).toBe(256);
  });

  it('carries the company resolver pair alongside the free-text name', () => {
    expect(properties?.companyDid?.format).toBe('did');
    expect(properties?.entityRef?.format).toBe('uri');
    expect(required).not.toContain('companyDid');
    expect(required).not.toContain('entityRef');
  });

  // The vehicle gets the same triple as the company: an investor almost always also
  // holds a position at their own vehicle, and free text alone would put two unlinked
  // representations of one org on a single profile.
  it('carries the full via / viaDid / viaEntityRef triple', () => {
    expect(properties?.via?.type).toBe('string');
    expect(properties?.via?.maxGraphemes).toBe(256);
    expect(properties?.viaDid?.format).toBe('did');
    expect(properties?.viaEntityRef?.format).toBe('uri');
    for (const field of ['via', 'viaDid', 'viaEntityRef']) {
      expect(required).not.toContain(field);
    }
  });

  it('role and stage and status reference the shared defs', () => {
    expect(properties?.role?.ref).toBe('id.sifa.defs#investmentRole');
    expect(properties?.stage?.ref).toBe('id.sifa.defs#investmentStage');
    expect(properties?.status?.ref).toBe('id.sifa.defs#investmentStatus');
  });

  it('amount is an optional structured value, never a free string', () => {
    expect(properties?.amount?.type).toBe('ref');
    expect(properties?.amount?.ref).toBe('id.sifa.defs#investmentAmount');
    expect(required).not.toContain('amount');
  });

  it('links reuse the shared artifactLink shape', () => {
    expect(properties?.links?.type).toBe('array');
    expect(properties?.links?.items?.ref).toBe('id.sifa.defs#artifactLink');
    expect(properties?.links?.maxLength).toBe(500);
  });

  // Deploying capital does not demonstrate a skill. The advisory half of an
  // investor's relationship with a company is a position, which already carries skills.
  it('has no skills field', () => {
    expect(properties?.skills).toBeUndefined();
  });

  it('supports self-labels like the sibling profile records', () => {
    expect(properties?.labels?.type).toBe('union');
    expect(properties?.labels?.refs).toContain('com.atproto.label.defs#selfLabels');
  });
});

describe('id.sifa.defs investment additions', () => {
  interface DefsDoc {
    defs: Record<
      string,
      {
        type: string;
        description?: string;
        knownValues?: string[];
        required?: string[];
        properties?: Record<
          string,
          { type: string; format?: string; knownValues?: string[]; maxLength?: number }
        >;
      }
    >;
  }
  const defs = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as DefsDoc;

  // GP is deliberately absent: running a fund is a job (already a position), and
  // offering it here would let a partner claim the fund's whole portfolio as personal
  // cheques. A partner's own GP commit is an LP record against their own fund.
  it('investmentRole covers angel, syndicate member and LP, but not GP', () => {
    expect(defs.defs.investmentRole?.type).toBe('string');
    expect(defs.defs.investmentRole?.knownValues).toEqual([
      'id.sifa.defs#angelInvestment',
      'id.sifa.defs#syndicateInvestment',
      'id.sifa.defs#limitedPartner',
      'id.sifa.defs#otherInvestment',
    ]);
    expect(defs.defs.investmentRole?.knownValues).not.toContain('id.sifa.defs#generalPartner');
  });

  it('investmentStatus can record a write-off', () => {
    expect(defs.defs.investmentStatus?.knownValues).toEqual([
      'id.sifa.defs#investmentActive',
      'id.sifa.defs#investmentExited',
      'id.sifa.defs#investmentWrittenOff',
      'id.sifa.defs#investmentUndisclosed',
    ]);
  });

  it('investmentStage records the stage at time of investment', () => {
    expect(defs.defs.investmentStage?.type).toBe('string');
    expect(defs.defs.investmentStage?.description).toMatch(/at.*time|when.*invest/i);
    expect(defs.defs.investmentStage?.knownValues?.length).toBeGreaterThan(3);
  });

  it.each([
    'angelInvestment',
    'syndicateInvestment',
    'limitedPartner',
    'otherInvestment',
    'investmentActive',
    'investmentExited',
    'investmentWrittenOff',
    'investmentUndisclosed',
  ])('declares the %s token', (token) => {
    expect(defs.defs[token]?.type).toBe('token');
    expect(defs.defs[token]?.description?.length).toBeGreaterThan(0);
  });

  it('investmentAmount requires both a value and an ISO 4217 currency', () => {
    expect(defs.defs.investmentAmount?.type).toBe('object');
    expect([...(defs.defs.investmentAmount?.required ?? [])].sort()).toEqual(['currency', 'value']);
    expect(defs.defs.investmentAmount?.properties?.value?.type).toBe('integer');
    expect(defs.defs.investmentAmount?.properties?.currency?.maxLength).toBe(3);
  });
});

describe('getProfileView positionView onBehalfOf', () => {
  interface ViewDoc {
    defs: Record<
      string,
      { properties?: Record<string, { type: string; format?: string; description?: string }> }
    >;
  }
  const view = JSON.parse(
    readFileSync(join(LEXICONS_DIR, 'getProfileView.json'), 'utf-8'),
  ) as ViewDoc;
  const props = view.defs.positionView?.properties;

  it('exposes the represented party alongside the role', () => {
    expect(props?.onBehalfOf?.type).toBe('string');
    expect(props?.onBehalfOfDid?.format).toBe('did');
    expect(props?.onBehalfOfEntityRef?.format).toBe('uri');
  });

  // The view resolves entityRef into a canonical entityName, so the represented party
  // needs the same resolved-name field or clients would render a bare URI.
  it('resolves the represented party to a display name, mirroring entityName', () => {
    expect(props?.onBehalfOfEntityName?.type).toBe('string');
    expect(props?.entityName).toBeDefined();
  });

  it('describes onBehalfOf as a representation disclosure', () => {
    expect(props?.onBehalfOf?.description).toMatch(/behalf|represent/i);
  });
});

describe('profile.self namePronunciation', () => {
  const selfDoc = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.self');
  const prop = selfDoc?.doc.defs.main.record?.properties?.namePronunciation;

  it('exists as an optional string field', () => {
    expect(prop).toBeDefined();
    expect(prop?.type).toBe('string');
    expect(selfDoc?.doc.defs.main.record?.required ?? []).not.toContain('namePronunciation');
  });

  it('uses the same caps as the structured name fields (64 graphemes / 640 length)', () => {
    expect(prop?.maxGraphemes).toBe(64);
    expect(prop?.maxLength).toBe(640);
  });
});

describe('profile.self namePronunciationAudio', () => {
  const selfDoc = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.self');
  const prop = selfDoc?.doc.defs.main.record?.properties?.namePronunciationAudio;

  it('is an optional audio blob', () => {
    expect(prop).toBeDefined();
    expect(prop?.type).toBe('blob');
    expect(selfDoc?.doc.defs.main.record?.required ?? []).not.toContain('namePronunciationAudio');
    expect(prop?.accept).toEqual(['audio/*']);
    expect(prop?.accept?.every((m) => m.startsWith('audio/'))).toBe(true);
  });

  it('sets no blob size cap (#833)', () => {
    expect(prop?.maxSize).toBeUndefined();
  });
});

describe('profile.self avatarSource', () => {
  const selfDoc = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.self');
  const prop = selfDoc?.doc.defs.main.record?.properties?.avatarSource;

  it('is an optional string field', () => {
    expect(prop).toBeDefined();
    expect(prop?.type).toBe('string');
    expect(selfDoc?.doc.defs.main.record?.required ?? []).not.toContain('avatarSource');
  });

  it('names the rpg.actor character record collection as its only known value', () => {
    expect(prop?.knownValues).toEqual(['actor.rpg.sprite']);
  });

  it('is bounded and documents the fallback to the avatar blob and the bsky avatar', () => {
    expect(prop?.maxLength).toBe(128);
    expect(prop?.description).toMatch(/fall back/i);
    expect(prop?.description).toContain('app.bsky.actor.profile.avatar');
  });
});

describe('profile.self showActivity', () => {
  const selfDoc = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.self');
  const prop = selfDoc?.doc.defs.main.record?.properties?.showActivity;

  it('is an optional boolean field', () => {
    expect(prop).toBeDefined();
    expect(prop?.type).toBe('boolean');
    expect(selfDoc?.doc.defs.main.record?.required ?? []).not.toContain('showActivity');
  });

  it('documents the default, the scope over future apps, and that records stay public', () => {
    expect(prop?.description).toMatch(/default true when absent/i);
    expect(prop?.description).toMatch(/future/i);
    expect(prop?.description).toMatch(/remain readable by any client/i);
  });
});

describe('defs#agentRef shared entity reference', () => {
  const defsDoc = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as LexiconDoc;
  const agentRef = defsDoc.defs.agentRef as LexiconDef & {
    properties?: Record<string, LexiconProperty>;
    required?: string[];
  };

  it('exists as an object def', () => {
    expect(agentRef).toBeDefined();
    expect(agentRef.type).toBe('object');
  });

  it('requires only name (an empty object must not validate as a no-op)', () => {
    expect(agentRef.required).toEqual(['name']);
  });

  it('name is a bounded string label', () => {
    const name = agentRef.properties?.name;
    expect(name?.type).toBe('string');
    expect(name?.maxGraphemes).toBe(256);
    expect(name?.maxLength).toBe(2560);
  });

  it('did is an optional did-format field', () => {
    const did = agentRef.properties?.did;
    expect(did?.type).toBe('string');
    expect(did?.format).toBe('did');
    expect(agentRef.required).not.toContain('did');
  });

  it('entityRef is an optional uri-format field', () => {
    const entityRef = agentRef.properties?.entityRef;
    expect(entityRef?.type).toBe('string');
    expect(entityRef?.format).toBe('uri');
    expect(agentRef.required).not.toContain('entityRef');
  });

  it('every property carries a description', () => {
    for (const key of ['name', 'did', 'entityRef']) {
      const desc = agentRef.properties?.[key]?.description;
      expect(desc, `${key} description`).toBeDefined();
      expect(desc!.length).toBeGreaterThan(0);
    }
  });
});

// Every org-referencing record gains an optional nested agentRef that mirrors
// its existing flat org fields (dual-write, #511). The flat fields stay so
// old consumers keep reading; agentRef gives new consumers one shape.
describe.each([
  'id.sifa.profile.position',
  'id.sifa.profile.education',
  'id.sifa.profile.certification',
  'id.sifa.profile.honor',
  'id.sifa.profile.volunteering',
  'id.sifa.profile.course',
  'id.sifa.profile.involvement',
  'id.sifa.profile.investment',
  'id.sifa.project.self',
])('%s declares the shared agentRef mirror', (lexiconId) => {
  const lexicon = recordLexicons.find((l) => l.doc.id === lexiconId);
  const properties = lexicon?.doc.defs.main.record?.properties;
  const required = lexicon?.doc.defs.main.record?.required ?? [];

  it('agentRef references id.sifa.defs#agentRef', () => {
    expect(properties?.agentRef?.type).toBe('ref');
    expect(properties?.agentRef?.ref).toBe('id.sifa.defs#agentRef');
  });

  it('agentRef is optional (additive mirror, not a new requirement)', () => {
    expect(required).not.toContain('agentRef');
  });

  it('agentRef carries a description naming the org role', () => {
    expect(properties?.agentRef?.description).toBeDefined();
    expect(properties?.agentRef?.description!.length).toBeGreaterThan(0);
  });
});

// course had institution + entityRef but no DID column; adding it lets the flat
// trio fully mirror agentRef (name/did/entityRef).
describe('id.sifa.profile.course institutionDid flat mirror', () => {
  const course = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.course');
  const properties = course?.doc.defs.main.record?.properties;
  const required = course?.doc.defs.main.record?.required ?? [];

  it('institutionDid is an optional did-format string', () => {
    expect(properties?.institutionDid?.type).toBe('string');
    expect(properties?.institutionDid?.format).toBe('did');
    expect(required).not.toContain('institutionDid');
  });
});

// project.self had only organizationDid; adding organization + entityRef gives
// it the full flat trio that agentRef mirrors.
describe('id.sifa.project.self flat organization mirror', () => {
  const project = recordLexicons.find((l) => l.doc.id === 'id.sifa.project.self');
  const properties = project?.doc.defs.main.record?.properties;
  const required = project?.doc.defs.main.record?.required ?? [];

  it('organization is an optional capped string', () => {
    expect(properties?.organization?.type).toBe('string');
    expect(properties?.organization?.maxGraphemes).toBe(256);
    expect(properties?.organization?.maxLength).toBe(2560);
    expect(required).not.toContain('organization');
  });

  it('entityRef is an optional uri-format string', () => {
    expect(properties?.entityRef?.type).toBe('string');
    expect(properties?.entityRef?.format).toBe('uri');
    expect(required).not.toContain('entityRef');
  });
});

// The `/c/` page owner editors have written `addresses` / `companySize` / `links`
// into id.sifa.org.profile records since the #159 org-page buildout, but the
// lexicon never declared them (the sifa-api route schema + record builder were
// the only source of truth). These assertions close that drift. All three are
// optional and additive -- no existing record becomes invalid.
describe('id.sifa.org.profile owner-editable page fields', () => {
  const org = recordLexicons.find((l) => l.doc.id === 'id.sifa.org.profile');
  const properties = org?.doc.defs.main.record?.properties;
  const required = org?.doc.defs.main.record?.required ?? [];

  it('addresses is an optional array of #orgAddress refs', () => {
    const addresses = properties?.addresses;
    expect(addresses?.type).toBe('array');
    expect(addresses?.maxLength).toBe(500);
    expect(addresses?.items?.type).toBe('ref');
    expect(addresses?.items?.ref).toBe('#orgAddress');
    expect(required).not.toContain('addresses');
  });

  it('#orgAddress mirrors community address but every field is optional', () => {
    // Item shape lives in its own object def (this lex-cli version rejects
    // inline objects in array items). Every field is optional -- country is
    // NOT ISO-gated here (unlike person locations, which ref
    // community.lexicon.location.address). This matches what the API writes.
    const orgAddress = org?.doc.defs.orgAddress;
    expect(orgAddress?.type).toBe('object');
    for (const field of ['country', 'postalCode', 'region', 'locality', 'street', 'name']) {
      expect(orgAddress?.properties?.[field]?.type).toBe('string');
    }
    expect(orgAddress?.required ?? []).toHaveLength(0);
  });

  it('companySize is an optional capped string with knownValues', () => {
    const companySize = properties?.companySize;
    expect(companySize?.type).toBe('string');
    expect(companySize?.maxLength).toBe(64);
    expect(required).not.toContain('companySize');
    expect(companySize?.knownValues).toEqual([
      '1-10',
      '11-50',
      '51-200',
      '201-500',
      '501-1000',
      '1001-5000',
      '5001-10000',
      '10001+',
    ]);
  });

  it('links is an optional array of #orgLink refs', () => {
    const links = properties?.links;
    expect(links?.type).toBe('array');
    expect(links?.maxLength).toBe(500);
    expect(links?.items?.type).toBe('ref');
    expect(links?.items?.ref).toBe('#orgLink');
    expect(required).not.toContain('links');
  });

  it('#orgLink requires a name and a uri-format url', () => {
    const orgLink = org?.doc.defs.orgLink;
    expect(orgLink?.type).toBe('object');
    expect(orgLink?.required).toEqual(['name', 'url']);
    expect(orgLink?.properties?.name?.type).toBe('string');
    expect(orgLink?.properties?.url?.type).toBe('string');
    expect(orgLink?.properties?.url?.format).toBe('uri');
  });

  it('industries is an optional array reusing id.sifa.defs#industryDomain', () => {
    const industries = properties?.industries;
    expect(industries?.type).toBe('array');
    expect(industries?.maxLength).toBe(500);
    expect(industries?.items?.type).toBe('ref');
    expect(industries?.items?.ref).toBe('id.sifa.defs#industryDomain');
    expect(required).not.toContain('industries');
  });

  it('founded is an optional short date-only string', () => {
    const founded = properties?.founded;
    expect(founded?.type).toBe('string');
    expect(founded?.format).toBeUndefined();
    expect(founded?.maxLength).toBe(10);
    expect(required).not.toContain('founded');
  });

  it('aliases is an optional array of capped strings', () => {
    const aliases = properties?.aliases;
    expect(aliases?.type).toBe('array');
    expect(aliases?.maxLength).toBe(500);
    expect(aliases?.items?.type).toBe('string');
    expect(aliases?.items?.maxGraphemes).toBe(200);
    expect(required).not.toContain('aliases');
  });
});

describe('employment verification lexicons (sifa-workspace#620)', () => {
  interface DefsDoc {
    defs: Record<
      string,
      { type: string; description?: string; knownValues?: string[]; required?: string[] }
    >;
  }
  const defs = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as DefsDoc;
  const attestation = lexicons.find((l) => l.doc.id === 'id.sifa.org.employmentAttestation');
  const aProps = attestation?.doc.defs.main.record?.properties;
  const aRequired = attestation?.doc.defs.main.record?.required ?? [];

  describe('id.sifa.defs additions', () => {
    it('employmentStatus is a string with the current and past tokens', () => {
      expect(defs.defs.employmentStatus?.type).toBe('string');
      expect(defs.defs.employmentStatus?.knownValues).toEqual([
        'id.sifa.defs#employmentCurrent',
        'id.sifa.defs#employmentPast',
      ]);
    });

    it('verificationMethod is a string with the four method tokens', () => {
      expect(defs.defs.verificationMethod?.type).toBe('string');
      expect(defs.defs.verificationMethod?.knownValues).toEqual([
        'id.sifa.defs#verifiedByEmail',
        'id.sifa.defs#verifiedByOrg',
        'id.sifa.defs#verifiedByDirectory',
        'id.sifa.defs#verifiedByPeer',
      ]);
    });

    it('attestationSource is a string with the manual and directory tokens', () => {
      expect(defs.defs.attestationSource?.type).toBe('string');
      expect(defs.defs.attestationSource?.knownValues).toEqual([
        'id.sifa.defs#attestationManual',
        'id.sifa.defs#attestationDirectory',
      ]);
    });

    it.each([
      'employmentCurrent',
      'employmentPast',
      'verifiedByEmail',
      'verifiedByOrg',
      'verifiedByDirectory',
      'verifiedByPeer',
      'attestationManual',
      'attestationDirectory',
    ])('declares the %s token', (token) => {
      expect(defs.defs[token]?.type).toBe('token');
      expect(defs.defs[token]?.description?.length).toBeGreaterThan(0);
    });

    it('the colleague token points organization accounts at the attestation', () => {
      expect(defs.defs.colleague?.description).toMatch(/employmentAttestation/);
    });
  });

  describe('id.sifa.org.employmentAttestation reshape', () => {
    it('requires only subject, status and createdAt', () => {
      expect(aRequired).toEqual(['subject', 'status', 'createdAt']);
    });

    it('position stays an optional strongRef resolved by AT-URI with the CID as a hint', () => {
      expect(aProps?.position?.type).toBe('ref');
      expect(aProps?.position?.ref).toBe('com.atproto.repo.strongRef');
      expect(aProps?.position?.description).toMatch(/AT-URI/);
      expect(aProps?.position?.description).toMatch(/join key/);
      expect(aProps?.position?.description).toMatch(/subject/);
    });

    it('title and startedAt are optional snapshots that make the attestation stale on drift', () => {
      expect(aProps?.title?.description).toMatch(/stale/);
      expect(aProps?.startedAt?.description).toMatch(/stale/);
      expect(aProps?.title?.description).not.toMatch(/void/);
    });

    it('status references id.sifa.defs#employmentStatus', () => {
      expect(aProps?.status?.type).toBe('ref');
      expect(aProps?.status?.ref).toBe('id.sifa.defs#employmentStatus');
    });

    it('source is an optional id.sifa.defs#attestationSource', () => {
      expect(aProps?.source?.type).toBe('ref');
      expect(aProps?.source?.ref).toBe('id.sifa.defs#attestationSource');
      expect(aRequired).not.toContain('source');
    });

    it('companyDid is kept but marked deprecated', () => {
      expect(aProps?.companyDid?.type).toBe('string');
      expect(aProps?.companyDid?.description).toMatch(/[Dd]eprecated/);
    });

    it('the record description states the entity, revocation and offboarding rules', () => {
      const description = attestation?.doc.defs.main.description ?? '';
      expect(description).toMatch(/entity/);
      expect(description).toMatch(/revocation/);
      expect(description).toMatch(/past/);
    });
  });

  describe('id.sifa.confirmation description covers the colleague relation', () => {
    const confirmation = lexicons.find((l) => l.doc.id === 'id.sifa.confirmation');
    it("no longer claims the record always lives in the named person's PDS", () => {
      expect(confirmation?.doc.description).not.toMatch(/never in the claimer's/);
      expect(confirmation?.doc.description).toMatch(/colleague/);
    });
  });

  describe('id.sifa.verification.employment record', () => {
    const verification = lexicons.find((l) => l.doc.id === 'id.sifa.verification.employment');
    const props = verification?.doc.defs.main.record?.properties;
    const required = verification?.doc.defs.main.record?.required ?? [];

    it('exists as a tid-keyed record', () => {
      expect(verification?.doc.defs.main.type).toBe('record');
      expect(verification?.doc.defs.main.key).toBe('tid');
    });

    it('requires subject, position, status, methods, title, startedAt, verifiedAt and createdAt', () => {
      expect(required).toEqual([
        'subject',
        'position',
        'status',
        'methods',
        'title',
        'startedAt',
        'verifiedAt',
        'createdAt',
      ]);
    });

    it('subject is a did and position is an externalRecordRef', () => {
      expect(props?.subject?.format).toBe('did');
      expect(props?.position?.type).toBe('ref');
      expect(props?.position?.ref).toBe('id.sifa.defs#externalRecordRef');
    });

    it('status reuses employmentStatus and methods is a bounded array of verificationMethod', () => {
      expect(props?.status?.ref).toBe('id.sifa.defs#employmentStatus');
      expect(props?.methods?.type).toBe('array');
      expect(props?.methods?.minLength).toBe(1);
      expect(props?.methods?.maxLength).toBe(4);
      expect(props?.methods?.items?.ref).toBe('id.sifa.defs#verificationMethod');
    });

    it('title is a capped snapshot and the date snapshots are short strings', () => {
      expect(props?.title?.maxGraphemes).toBe(256);
      expect(props?.startedAt?.maxLength).toBe(10);
      expect(props?.endedAt?.maxLength).toBe(10);
    });

    it('optional entityRef is a uri, organization is a did, evidence is a bounded array of externalRecordRef', () => {
      expect(props?.entityRef?.format).toBe('uri');
      expect(props?.organization?.format).toBe('did');
      expect(props?.evidence?.type).toBe('array');
      expect(props?.evidence?.maxLength).toBe(500);
      expect(props?.evidence?.items?.ref).toBe('id.sifa.defs#externalRecordRef');
      expect(required).not.toContain('entityRef');
      expect(required).not.toContain('organization');
      expect(required).not.toContain('evidence');
      expect(required).not.toContain('expiresAt');
    });

    it('carries no email address or domain field', () => {
      expect(Object.keys(props ?? {})).not.toContain('emailDomain');
      expect(Object.keys(props ?? {})).not.toContain('email');
    });

    it('the description states the issuer gate, revocation and expiry rules', () => {
      const description = verification?.doc.defs.main.description ?? '';
      expect(description).toMatch(/issuer/);
      expect(description).toMatch(/revocation/);
      expect(description).toMatch(/expiresAt/);
    });
  });

  describe('id.sifa.authOrg permission set', () => {
    interface PermissionSetDoc {
      defs: {
        main: {
          type: string;
          permissions: Array<{ type: string; resource: string; collection: string[] }>;
        };
      };
    }
    it('bundles the two organization collections', () => {
      const authOrg = JSON.parse(
        readFileSync(join(LEXICONS_DIR, 'authOrg.json'), 'utf-8'),
      ) as PermissionSetDoc;
      expect(authOrg.defs.main.type).toBe('permission-set');
      expect(authOrg.defs.main.permissions).toEqual([
        {
          type: 'permission',
          resource: 'repo',
          collection: ['id.sifa.org.profile', 'id.sifa.org.employmentAttestation'],
        },
      ]);
    });
  });

  describe('id.sifa.authProfile permission set', () => {
    interface PermissionSetDoc {
      defs: {
        main: {
          type: string;
          permissions: Array<{ type: string; resource: string; collection: string[] }>;
        };
      };
    }
    const authProfile = JSON.parse(
      readFileSync(join(LEXICONS_DIR, 'authProfile.json'), 'utf-8'),
    ) as PermissionSetDoc;
    const granted = authProfile.defs.main.permissions.flatMap((p) => p.collection);

    it('grants every profile record collection', () => {
      const profileCollections = readdirSync(join(LEXICONS_DIR, 'profile'))
        .filter((f) => f.endsWith('.json'))
        .map((f) => `id.sifa.profile.${f.replace(/\.json$/, '')}`);
      expect(profileCollections).toHaveLength(17);
      expect([...granted].sort()).toEqual([...profileCollections].sort());
    });

    it('grants nothing outside id.sifa.profile', () => {
      expect(authProfile.defs.main.type).toBe('permission-set');
      expect(authProfile.defs.main.permissions.every((p) => p.resource === 'repo')).toBe(true);
      expect(granted.filter((c) => !c.startsWith('id.sifa.profile.'))).toEqual([]);
    });
  });

  describe('id.sifa.authFollow permission set', () => {
    it('grants follows and nothing else', () => {
      const authFollow = JSON.parse(
        readFileSync(join(LEXICONS_DIR, 'authFollow.json'), 'utf-8'),
      ) as { defs: { main: { type: string; permissions: unknown[] } } };
      expect(authFollow.defs.main.type).toBe('permission-set');
      expect(authFollow.defs.main.permissions).toEqual([
        { type: 'permission', resource: 'repo', collection: ['id.sifa.graph.follow'] },
      ]);
    });
  });

  describe('id.sifa.authEndorse permission set', () => {
    it('grants endorsements and confirmations and nothing else', () => {
      const authEndorse = JSON.parse(
        readFileSync(join(LEXICONS_DIR, 'authEndorse.json'), 'utf-8'),
      ) as {
        defs: { main: { type: string; title: string; permissions: unknown[] } };
      };
      expect(authEndorse.defs.main.type).toBe('permission-set');
      expect(authEndorse.defs.main.title).toBe('Endorsements and confirmations');
      expect(authEndorse.defs.main.permissions).toEqual([
        {
          type: 'permission',
          resource: 'repo',
          collection: [
            'id.sifa.endorsement',
            'id.sifa.endorsement.confirmation',
            'id.sifa.confirmation',
          ],
        },
      ]);
    });
  });

  describe('profile write semantics for third-party writers', () => {
    interface ProfileRecordDoc {
      description: string;
      defs: {
        main: {
          description: string;
          record: { properties: Record<string, { description?: string }> };
        };
      };
    }
    const profileDocs = readdirSync(join(LEXICONS_DIR, 'profile'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({
        file: f,
        doc: JSON.parse(
          readFileSync(join(LEXICONS_DIR, 'profile', f), 'utf-8'),
        ) as ProfileRecordDoc,
      }));

    it('every profile record tells writers to update by read and merge', () => {
      for (const { file, doc } of profileDocs) {
        expect(doc.defs.main.description, file).toMatch(/read the current record/);
        expect(doc.defs.main.description, file).toMatch(/do not recognize/);
      }
    });

    it('every createdAt says to keep it on update and not to use a future time', () => {
      for (const { file, doc } of profileDocs) {
        const createdAt = doc.defs.main.record.properties.createdAt?.description ?? '';
        expect(createdAt, file).toMatch(/keep it unchanged on every update/);
        expect(createdAt, file).toMatch(/future time/);
      }
    });

    it('every isPrimary states the one-primary rule and the tie-break', () => {
      const withPrimary = profileDocs.filter((d) => d.doc.defs.main.record.properties.isPrimary);
      expect(withPrimary.map((d) => d.file).sort()).toEqual([
        'education.json',
        'externalAccount.json',
        'involvement.json',
        'location.json',
        'position.json',
        'presentation.json',
        'project.json',
        'publication.json',
      ]);
      for (const { file, doc } of withPrimary) {
        const isPrimary = doc.defs.main.record.properties.isPrimary?.description ?? '';
        expect(isPrimary, file).toMatch(/At most one record/);
        expect(isPrimary, file).toMatch(/latest createdAt/);
      }
    });

    it('location caps the number of records at 5', () => {
      const location = profileDocs.find((d) => d.file === 'location.json')?.doc;
      expect(location?.defs.main.description).toMatch(/at most 5 location records/);
    });

    it('records that name an organization say how to identify it', () => {
      for (const file of [
        'position.json',
        'education.json',
        'volunteering.json',
        'involvement.json',
        'investment.json',
      ]) {
        const doc = profileDocs.find((d) => d.file === file)?.doc;
        expect(doc?.defs.main.description, file).toMatch(/entityRef/);
        expect(doc?.defs.main.description, file).toMatch(/agentRef/);
      }
    });
  });

  describe('getProfileView positionView verification', () => {
    interface ViewDoc {
      defs: Record<
        string,
        {
          type: string;
          required?: string[];
          properties?: Record<string, LexiconProperty>;
        }
      >;
    }
    const view = JSON.parse(
      readFileSync(join(LEXICONS_DIR, 'getProfileView.json'), 'utf-8'),
    ) as ViewDoc;

    it('positionView.verification is an optional ref to #positionVerification', () => {
      expect(view.defs.positionView?.properties?.verification?.type).toBe('ref');
      expect(view.defs.positionView?.properties?.verification?.ref).toBe('#positionVerification');
      expect(view.defs.positionView?.required ?? []).not.toContain('verification');
    });

    it('#positionVerification carries methods, status, dates and the issued record uri', () => {
      const pv = view.defs.positionVerification;
      expect(pv?.type).toBe('object');
      expect(pv?.required).toEqual(['methods', 'status', 'verifiedAt']);
      expect(pv?.properties?.methods?.items?.ref).toBe('id.sifa.defs#verificationMethod');
      expect(pv?.properties?.status?.ref).toBe('id.sifa.defs#employmentStatus');
      expect(pv?.properties?.verifiedAt?.format).toBe('datetime');
      expect(pv?.properties?.expiresAt?.format).toBe('datetime');
      expect(pv?.properties?.uri?.format).toBe('at-uri');
    });
  });
});

describe('Projects link the events they organized', () => {
  const project = recordLexicons.find((l) => l.doc.id === 'id.sifa.profile.project');
  const events = project?.doc.defs.main.record?.properties?.events as
    | { type?: string; items?: { type?: string; ref?: string } }
    | undefined;
  const projectEvent = project?.doc.defs.projectEvent as
    | { required?: string[]; properties?: Record<string, { type?: string; ref?: string }> }
    | undefined;

  // Organizing an event is a project, speaking at it is a delivery. Both point at
  // the same community.lexicon.calendar.event, so a consumer can merge them.
  it('declares an optional events array of #projectEvent', () => {
    expect(events?.type).toBe('array');
    expect(events?.items?.ref).toBe('#projectEvent');
    expect(project?.doc.defs.main.record?.required ?? []).not.toContain('events');
  });

  it('projectEvent requires an event ref and allows a per-occurrence role', () => {
    expect(projectEvent?.required).toEqual(['event']);
    expect(projectEvent?.properties?.event?.ref).toBe('id.sifa.defs#externalRecordRef');
    expect(projectEvent?.properties?.role?.type).toBe('string');
  });

  it('exposes resolved events on getProfileView#projectView', () => {
    const view = JSON.parse(readFileSync(join(LEXICONS_DIR, 'getProfileView.json'), 'utf-8')) as {
      defs: Record<
        string,
        {
          required?: string[];
          properties?: Record<string, { type?: string; items?: { ref?: string } }>;
        }
      >;
    };
    expect(view.defs.projectView?.properties?.events?.items?.ref).toBe('#projectEventView');
    expect(view.defs.projectEventView?.required).toEqual(['uri']);
  });
});

describe('Meetings can name the event they happened at', () => {
  const meeting = recordLexicons.find((l) => l.doc.id === 'id.sifa.meeting');
  const props = meeting?.doc.defs.main.record?.properties as
    | Record<string, { type?: string; ref?: string; description?: string }>
    | undefined;

  // Each side opts in on its own record; "met at" shows only when both match.
  it('declares an optional event ref, resolved by AT-URI', () => {
    expect(props?.event?.type).toBe('ref');
    expect(props?.event?.ref).toBe('id.sifa.defs#externalRecordRef');
    expect(meeting?.doc.defs.main.record?.required).toEqual([
      'subject',
      'meetingToken',
      'createdAt',
    ]);
  });

  it('keeps the meetingToken length limit unchanged', () => {
    expect((props?.meetingToken as { maxLength?: number } | undefined)?.maxLength).toBe(512);
  });
});

describe('Media on project and presentation records (sifa-workspace#832)', () => {
  const defsDoc = JSON.parse(readFileSync(join(LEXICONS_DIR, 'defs.json'), 'utf-8')) as LexiconDoc;
  const MEDIA_REFS = [
    'id.sifa.defs#mediaImage',
    'id.sifa.defs#mediaVideo',
    'id.sifa.defs#mediaDocument',
  ];
  const MEDIA_RECORDS = [
    'id.sifa.profile.project',
    'id.sifa.project.self',
    'id.sifa.profile.presentation',
    'id.sifa.profile.presentationDelivery',
  ];
  const LINKS_RECORDS = ['id.sifa.profile.project', 'id.sifa.project.self'];

  function recordProps(id: string) {
    return recordLexicons.find((l) => l.doc.id === id)?.doc.defs.main.record?.properties;
  }

  describe('id.sifa.defs media item defs', () => {
    it.each([
      ['mediaImage', 'image', ['image/*']],
      ['mediaVideo', 'video', ['video/*']],
      ['mediaDocument', 'document', ['application/pdf']],
    ])(
      '%s is an object with a %s blob, required alt and optional caption',
      (name, blobField, accept) => {
        const def = defsDoc.defs[name];
        expect(def?.type).toBe('object');
        expect(def?.required).toEqual([blobField, 'alt']);
        expect(def?.properties?.[blobField]?.type).toBe('blob');
        expect(def?.properties?.[blobField]?.accept).toEqual(accept);
        expect(def?.properties?.alt?.type).toBe('string');
        expect(def?.properties?.alt?.minLength).toBe(1);
        expect(def?.properties?.alt?.maxGraphemes).toBe(2000);
        expect(def?.properties?.alt?.maxLength).toBe(20000);
        expect(def?.properties?.caption?.type).toBe('string');
        expect(def?.properties?.caption?.maxGraphemes).toBe(500);
        expect(def?.properties?.caption?.maxLength).toBe(5000);
        for (const prop of Object.values(def?.properties ?? {})) {
          expect(prop.description).toBeTruthy();
        }
      },
    );

    // Lexicons constrain meaning, not amounts: the PDS blob limit bounds size.
    it.each([
      ['mediaImage', 'image'],
      ['mediaVideo', 'video'],
      ['mediaDocument', 'document'],
    ])('%s blob has no maxSize', (name, blobField) => {
      expect(defsDoc.defs[name]?.properties?.[blobField]?.maxSize).toBeUndefined();
    });

    it('only mediaImage carries an aspectRatio, as a ref to #aspectRatio', () => {
      expect(defsDoc.defs.mediaImage?.properties?.aspectRatio?.type).toBe('ref');
      expect(defsDoc.defs.mediaImage?.properties?.aspectRatio?.ref).toBe('#aspectRatio');
      expect(defsDoc.defs.mediaVideo?.properties?.aspectRatio).toBeUndefined();
      expect(defsDoc.defs.mediaDocument?.properties?.aspectRatio).toBeUndefined();
    });

    it('aspectRatio has the app.bsky.embed.defs#aspectRatio shape', () => {
      const def = defsDoc.defs.aspectRatio;
      expect(def?.type).toBe('object');
      expect(def?.required).toEqual(['width', 'height']);
      expect(def?.properties?.width).toEqual({ type: 'integer', minimum: 1 });
      expect(def?.properties?.height).toEqual({ type: 'integer', minimum: 1 });
    });
  });

  describe('artifactLink kinds for externally hosted media', () => {
    const kinds = defsDoc.defs.artifactLink?.properties?.kind?.knownValues ?? [];

    it('adds image and document next to the existing video and slides kinds', () => {
      expect(kinds).toEqual(expect.arrayContaining(['image', 'document', 'video', 'slides']));
    });

    it('keeps every previously published kind', () => {
      expect(kinds).toEqual(
        expect.arrayContaining([
          'pull-request',
          'issue',
          'commit',
          'review',
          'release',
          'talk',
          'video',
          'slides',
          'article',
          'thread',
          'dataset',
          'edit',
          'other',
        ]),
      );
    });
  });

  describe.each(MEDIA_RECORDS)('%s media field', (id) => {
    const media = recordProps(id)?.media;

    it('is an optional array of the open media union', () => {
      expect(media?.type).toBe('array');
      expect(media?.items?.type).toBe('union');
      expect(media?.items?.refs).toEqual(MEDIA_REFS);
      expect((media?.items as { closed?: boolean } | undefined)?.closed).toBeUndefined();
      expect(
        recordLexicons.find((l) => l.doc.id === id)?.doc.defs.main.record?.required,
      ).not.toContain('media');
    });

    it('has no maxLength (apps set their own limits)', () => {
      expect(media?.maxLength).toBeUndefined();
    });

    it('description states the open-union and read-modify-write semantics', () => {
      expect(media?.description).toContain('$type');
      expect(media?.description).toContain('reads it first');
    });
  });

  describe.each(LINKS_RECORDS)('%s links field', (id) => {
    const links = recordProps(id)?.links;

    it('is an optional array of id.sifa.defs#artifactLink without maxLength', () => {
      expect(links?.type).toBe('array');
      expect(links?.items?.type).toBe('ref');
      expect(links?.items?.ref).toBe('id.sifa.defs#artifactLink');
      expect(links?.maxLength).toBeUndefined();
    });
  });

  it('the first mediaImage is the featured image on project records', () => {
    for (const id of LINKS_RECORDS) {
      expect(recordProps(id)?.media?.description).toContain('featured image');
    }
  });

  it('presentation records keep presentationLink links and coverImage unchanged', () => {
    const presentation = recordProps('id.sifa.profile.presentation');
    const delivery = recordProps('id.sifa.profile.presentationDelivery');
    expect(presentation?.links?.items?.ref).toBe('id.sifa.defs#presentationLink');
    expect(delivery?.links?.items?.ref).toBe('id.sifa.defs#presentationLink');
    expect(presentation?.coverImage?.type).toBe('blob');
    expect(presentation?.media?.description).toContain('coverImage');
  });
});

describe('getProfileView media views (sifa-workspace#832)', () => {
  const doc = JSON.parse(
    readFileSync(join(LEXICONS_DIR, 'getProfileView.json'), 'utf-8'),
  ) as LexiconDoc;
  const MEDIA_VIEW_REFS = ['#mediaImageView', '#mediaVideoView', '#mediaDocumentView'];

  it.each([
    ['mediaImageView', ['thumbUrl', 'largeUrl', 'alt', 'mimeType', 'size']],
    ['mediaVideoView', ['url', 'alt', 'mimeType', 'size', 'playable']],
    ['mediaDocumentView', ['url', 'alt', 'mimeType', 'size']],
  ])('%s is an object view requiring %j', (name, required) => {
    const def = doc.defs[name];
    expect(def?.type).toBe('object');
    expect(def?.required).toEqual(required);
    expect(def?.properties?.caption?.type).toBe('string');
    expect(def?.properties?.size?.type).toBe('integer');
    for (const prop of Object.values(def?.properties ?? {})) {
      expect(prop.description).toBeTruthy();
    }
  });

  it('image view URLs are renditions, not the original blob', () => {
    const props = doc.defs.mediaImageView?.properties;
    expect(props?.thumbUrl?.format).toBe('uri');
    expect(props?.largeUrl?.format).toBe('uri');
    expect(props?.aspectRatio?.ref).toBe('id.sifa.defs#aspectRatio');
    expect(doc.defs.mediaImageView?.description).toMatch(/original/i);
  });

  it('video view says when the AppView streams it for a native player', () => {
    const props = doc.defs.mediaVideoView?.properties;
    expect(props?.playable?.type).toBe('boolean');
    expect(props?.url?.format).toBe('uri');
  });

  it.each(['projectView', 'presentationView', 'presentationDeliveryView'])(
    '%s carries media as an open union of the three media views',
    (view) => {
      const media = doc.defs[view]?.properties?.media;
      expect(media?.type).toBe('array');
      expect(media?.items?.type).toBe('union');
      expect(media?.items?.refs).toEqual(MEDIA_VIEW_REFS);
      expect((media?.items as { closed?: boolean } | undefined)?.closed).toBeUndefined();
      expect(media?.description).toMatch(/absolute/i);
      expect(media?.description).toContain('id.sifa.getProfileView#mediaImageView');
      expect(doc.defs[view]?.required).not.toContain('media');
    },
  );

  it('only projectView names a featured image; talk views follow their record lexicons', () => {
    expect(doc.defs.projectView?.properties?.media?.description).toMatch(/first image/i);
    expect(doc.defs.presentationView?.properties?.media?.description).toContain('coverImageUrl');
    expect(doc.defs.presentationView?.properties?.media?.description).not.toMatch(/featured/i);
    expect(doc.defs.presentationDeliveryView?.properties?.media?.description).toMatch(/recording/i);
    expect(doc.defs.presentationDeliveryView?.properties?.media?.description).not.toMatch(
      /featured/i,
    );
  });

  it.each(['mediaImageView', 'mediaVideoView', 'mediaDocumentView'])(
    '%s states the $type it is emitted with',
    (name) => {
      expect(doc.defs[name]?.description).toContain(`id.sifa.getProfileView#${name}`);
    },
  );

  it('image URLs are absolute and undecodable images are omitted', () => {
    const props = doc.defs.mediaImageView?.properties;
    expect(props?.thumbUrl?.description).toMatch(/absolute/i);
    expect(props?.largeUrl?.description).toMatch(/absolute/i);
    expect(doc.defs.mediaImageView?.description).toMatch(/cannot re-encode .* omitted/i);
  });

  it('projectView links reuse the involvement link view, so they carry host verification', () => {
    const links = doc.defs.projectView?.properties?.links;
    expect(links?.type).toBe('array');
    expect(links?.items?.ref).toBe('#involvementLinkView');
    expect(doc.defs.involvementLinkView?.description).toMatch(/project/i);
  });
});

describe('getProfileView projectView labels (sifa-workspace#832, media blur)', () => {
  const doc = JSON.parse(
    readFileSync(join(LEXICONS_DIR, 'getProfileView.json'), 'utf-8'),
  ) as LexiconDoc;

  it('projectView carries the record self-label values as an optional string array', () => {
    const labels = doc.defs.projectView?.properties?.labels;
    expect(labels?.type).toBe('array');
    expect(labels?.items?.type).toBe('string');
    expect(doc.defs.projectView?.required).not.toContain('labels');
    expect(labels?.description).toMatch(/selfLabels/);
    expect(labels?.description).toMatch(/blur|hide/i);
    // Public text describes the field, not Sifa's plans (engineering standard 17).
    expect(labels?.description).not.toMatch(/first view|adopt|other record types/i);
  });

  it('bounds each value like selfLabels (128 bytes) and leaves the array uncapped per the #833 rule', () => {
    const labels = doc.defs.projectView?.properties?.labels;
    expect(labels?.maxLength).toBeUndefined();
    expect(labels?.items?.maxLength).toBe(128);
  });

  it('talk views carry no labels (their records have no selfLabels field)', () => {
    expect(doc.defs.presentationView?.properties?.labels).toBeUndefined();
    expect(doc.defs.presentationDeliveryView?.properties?.labels).toBeUndefined();
  });
});
