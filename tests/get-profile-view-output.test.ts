import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Lexicons, type LexiconDoc } from '@atproto/lexicon';

// The fields sifa-api's getProfileView emits must be in the published view, so
// third-party clients can rely on them and the validator checks their types
// (unknown fields are accepted without any check).
const LEXICONS_DIR = join(import.meta.dirname, '..', 'lexicons', 'id', 'sifa');
const load = (file: string) =>
  JSON.parse(readFileSync(join(LEXICONS_DIR, file), 'utf-8')) as LexiconDoc;
const lexicons = new Lexicons([load('defs.json'), load('getProfileView.json')]);
const NSID = 'id.sifa.getProfileView';

const member = {
  did: 'did:plc:member',
  handle: 'did:plc:member',
  hasSifaProfile: true,
  claimed: false,
  confirmed: false,
  confirmedStale: false,
  role: 'Maintainer',
};

const mediaImage = {
  $type: 'id.sifa.getProfileView#mediaImageView',
  thumbUrl: 'https://sifa.id/api/blob/did:plc:tester/bafkreiimage?v=thumb',
  largeUrl: 'https://sifa.id/api/blob/did:plc:tester/bafkreiimage?v=large',
  alt: 'Timber pavilion at dusk',
  caption: 'Main hall, 2026',
  aspectRatio: { width: 3, height: 2 },
  mimeType: 'image/jpeg',
  size: 418_000,
};
const mediaVideo = {
  $type: 'id.sifa.getProfileView#mediaVideoView',
  url: 'https://sifa.id/api/blob/did:plc:tester/bafkreivideo?v=video',
  alt: 'Walkthrough of the pavilion',
  mimeType: 'video/mp4',
  size: 48_000_000,
  playable: true,
};
const mediaDocument = {
  $type: 'id.sifa.getProfileView#mediaDocumentView',
  url: 'https://sifa.id/api/blob/did:plc:tester/bafkreidoc?v=document',
  alt: 'Slides, 24 pages',
  mimeType: 'application/pdf',
  size: 2_100_000,
};

const delivery = {
  rkey: 'd1',
  media: [{ ...mediaVideo, playable: false }],
  eventName: 'AtmosphereConf',
  location: 'Vancouver, Canada',
  locationCountry: 'Canada',
  locationRegion: 'British Columbia',
  locationLocality: 'Vancouver',
  countryCode: 'CA',
  sameAs: 'at://did:plc:other/id.sifa.profile.presentationDelivery/d9',
  links: [],
  coSpeakers: [
    {
      did: 'did:plc:cospeaker',
      handle: 'cospeaker.example.com',
      hasSifaProfile: true,
      claimed: true,
      confirmed: true,
      confirmedStale: false,
    },
  ],
};

function view(): Record<string, unknown> {
  return {
    did: 'did:plc:tester',
    handle: 'tester.example.com',
    honorificPrefix: 'Dr.',
    honorificSuffix: 'PhD, OBE',
    showHonorifics: false,
    namePronunciation: 'TES-ter',
    namePronunciationAudioUrl: 'https://pds.example.com/xrpc/com.atproto.sync.getBlob?did=x&cid=y',
    skills: [
      {
        rkey: 's1',
        name: 'TypeScript',
        subCategory: 'Languages',
        cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm',
        endorsementCount: 3,
        endorsed: true,
        endorsedAs: ['JavaScript'],
      },
    ],
    projects: [
      {
        rkey: 'p1',
        name: 'Sifa',
        members: [member],
        sameAs: 'at://did:plc:other/id.sifa.profile.project/p9',
        links: [
          { url: 'https://example.com/hero.jpg', kind: 'image', verified: false },
          { url: 'https://example.com/brochure.pdf', kind: 'document', label: 'Brochure' },
        ],
        media: [mediaImage, mediaVideo, mediaDocument],
        labels: ['nudity'],
      },
    ],
    presentations: [
      {
        rkey: 't1',
        title: 'A talk',
        coverImageUrl: 'https://cdn.example.com/cover.jpg',
        media: [mediaDocument, mediaImage],
        deliveries: [delivery],
      },
    ],
    presentationDeliveries: [delivery],
    honors: [
      {
        rkey: 'h1',
        title: 'Best talk',
        kind: 'id.sifa.defs#honorAward',
        links: [{ url: 'https://example.com/results', kind: 'article', label: 'Results' }],
      },
    ],
  };
}

function withValue(path: (string | number)[], value: unknown): Record<string, unknown> {
  const root = view();
  let target: Record<string | number, unknown> = root;
  for (const key of path.slice(0, -1)) target = target[key] as Record<string | number, unknown>;
  target[path[path.length - 1] as string | number] = value;
  return root;
}

describe('getProfileView output: fields sifa-api emits', () => {
  it('accepts a view with every emitted field', () => {
    expect(() => lexicons.assertValidXrpcOutput(NSID, view())).not.toThrow();
  });

  it.each([
    ['namePronunciation over 64 graphemes', ['namePronunciation'], 'a'.repeat(65)],
    ['namePronunciationAudioUrl not a URI', ['namePronunciationAudioUrl'], 'not a uri'],
    ['endorsementCount not an integer', ['skills', 0, 'endorsementCount'], 'three'],
    ['endorsed not a boolean', ['skills', 0, 'endorsed'], 'yes'],
    ['endorsedAs not a string array', ['skills', 0, 'endorsedAs'], [1]],
    ['skill cid not a CID', ['skills', 0, 'cid'], 'not-a-cid'],
    ['project members not an array', ['projects', 0, 'members'], 'x'],
    ['project member without a did', ['projects', 0, 'members', 0], { handle: 'x' }],
    ['project sameAs not an AT-URI', ['projects', 0, 'sameAs'], 'https://example.com'],
    ['coverImageUrl not a URI', ['presentations', 0, 'coverImageUrl'], 'nope'],
    ['delivery countryCode not a string', ['presentationDeliveries', 0, 'countryCode'], 3],
    [
      'co-speaker confirmed not a boolean',
      ['presentationDeliveries', 0, 'coSpeakers', 0, 'confirmed'],
      'no',
    ],
    ['honor links item without a url', ['honors', 0, 'links'], [{ label: 'x' }]],
    ['media item without $type', ['projects', 0, 'media', 0], { ...mediaImage, $type: undefined }],
    [
      'media item with a fragment-only $type',
      ['projects', 0, 'media', 0],
      { ...mediaImage, $type: '#mediaImageView' },
    ],
    [
      'media image with a relative thumbUrl',
      ['projects', 0, 'media', 0, 'thumbUrl'],
      '/api/blob/x/y?v=thumb',
    ],
    ['media image without alt', ['projects', 0, 'media', 0], { ...mediaImage, alt: undefined }],
    ['media image size not an integer', ['projects', 0, 'media', 0, 'size'], 10.5],
    [
      'media video without playable',
      ['projects', 0, 'media', 1],
      { ...mediaVideo, playable: undefined },
    ],
    ['media document url not a URI', ['projects', 0, 'media', 2, 'url'], 'nope'],
    ['project links item without a url', ['projects', 0, 'links'], [{ kind: 'image' }]],
    ['project labels not a string array', ['projects', 0, 'labels'], [{ val: 'nudity' }]],
    ['honor kind not a string', ['honors', 0, 'kind'], 1],
    ['honorificPrefix not a string', ['honorificPrefix'], 1],
    ['showHonorifics not a boolean', ['showHonorifics'], 'no'],
    ['honorificSuffix over 128 graphemes', ['honorificSuffix'], 'a'.repeat(129)],
  ] as const)('rejects %s', (_name, path, value) => {
    expect(() => lexicons.assertValidXrpcOutput(NSID, withValue([...path], value))).toThrow();
  });
});
