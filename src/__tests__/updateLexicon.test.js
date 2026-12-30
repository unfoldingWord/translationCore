/**
 * @jest-environment node
 */
/* eslint-env jest */
import os from 'os';
import path from 'path';
import fs from 'fs-extra';
import AdmZip from 'adm-zip';
import axios from 'axios';
import {
  dcsSource, findBundledLexicons, parseManifest, updateAllLexicons, updateLexicon,
} from '../../scripts/resources/updateLexicon';

// use real files and zips in a temp folder
jest.unmock('fs-extra');
jest.unmock('adm-zip');

const OLD_ENTRIES = { 1: { brief: 'old 1', long: 'old long 1' }, 2: { brief: 'two', long: 'long two' } };
const NEW_ENTRIES = {
  1: {
    brief: 'new 1', long: 'new long 1', senses: [{
      id: '1', synonyms: ['x'], references: ['jhn 3:16'],
    }], notes: [], entries: [{ refs: { JHN: '3:16' } }],
  },
  2: { brief: 'two', long: 'long two' },
  10: {
    brief: 'ἀγάπη', long: 'long 10', brief_modern: 'modern 10',
  },
};

let resourcesPath;

const getManifest = (languageId, lexiconId, version, contentPath = `./${lexiconId}/v0/content`) => `---
dublin_core:
  identifier: '${lexiconId}'
  language:
    direction: 'ltr'
    identifier: '${languageId}'
  source:
    -
      identifier: '${lexiconId}'
      version: '99'
  version: '${version}'

projects:

  -
    categories: [ 'lex' ]
    identifier: '${lexiconId}'
    path: '${contentPath}'
`;

function getArchive(name, entries, { contentPath = 'ugl/v0/content', index = null } = {}) {
  const zip = new AdmZip();
  zip.addFile(`${name}/README.md`, Buffer.from('readme'));

  for (const id of Object.keys(entries)) {
    const content = typeof entries[id] === 'string' ? entries[id] : JSON.stringify(entries[id]);
    zip.addFile(`${name}/${contentPath}/${id}.json`, Buffer.from(content));
  }

  if (index) {
    zip.addFile(`${name}/${path.posix.dirname(contentPath)}/index.json`, Buffer.from(JSON.stringify(index)));
  }
  return zip.toBuffer();
}

/** substitute for DCS: repos is { [repo]: { manifest, archive, release } }, release is by default the manifest's version */
function getSource(repos) {
  return {
    getCommit: jest.fn(repo => Promise.resolve(repos[repo] ? {
      sha: 'abc123', date: '2026-12-23T18:14:30Z', owner: repo.split('/')[0],
      release: repos[repo].release || `v${parseManifest(repos[repo].manifest).version}`,
    } : null)),
    getManifest: jest.fn(repo => Promise.resolve(repos[repo].manifest)),
    getArchive: jest.fn(repo => Promise.resolve(repos[repo].archive)),
  };
}

const lexiconPath = (languageId, lexiconId) => path.join(resourcesPath, languageId, 'lexicons', lexiconId);
const listVersions = (languageId, lexiconId) => fs.readdirSync(lexiconPath(languageId, lexiconId));

function addBundled(languageId, lexiconId, folder, entries = OLD_ENTRIES, files = {}) {
  const versionPath = path.join(lexiconPath(languageId, lexiconId), folder);
  const zip = new AdmZip();
  Object.keys(entries).forEach(id => zip.addFile(`content/${id}.json`, Buffer.from(JSON.stringify(entries[id]))));
  fs.ensureDirSync(versionPath);
  fs.writeFileSync(path.join(versionPath, 'contents.zip'), zip.toBuffer());
  Object.keys(files).forEach(name => fs.writeJsonSync(path.join(versionPath, name), files[name]));
}

const greekSource = (version, entries = NEW_ENTRIES) => getSource({ 'unfoldingWord/en_ugl': { manifest: getManifest('en', 'ugl', version), archive: getArchive('en_ugl', entries) } });

beforeEach(() => {
  resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), 'updateLexicon-test-'));
});

afterEach(() => {
  fs.removeSync(resourcesPath);
});

describe('parseManifest', () => {
  it('uses dublin_core.version, not the source version', () => {
    expect(parseManifest(getManifest('es-419', 'uhl', '1.1', './content'))).toEqual({
      languageId: 'es-419', lexiconId: 'uhl', version: '1.1', contentPath: 'content',
    });
  });

  it.each([
    ['language', getManifest('../en', 'ugl', '1')],
    ['lexicon', getManifest('en', 'tn', '1')],
    ['empty file', ''],
  ])('rejects an invalid manifest: %s', (name, manifest) => {
    expect(() => parseManifest(manifest)).toThrow('manifest.yaml');
  });
});

describe('dcsSource.getCommit', () => {
  const API = 'https://git.door43.org/api/v1/repos/unfoldingWord/en_ugl';
  let get;

  /** responses is { [url]: data }, any other url gets a 404 */
  const mockDcs = responses => {
    get = jest.spyOn(axios, 'get').mockImplementation(url => (responses[url] ?
      Promise.resolve({ data: responses[url] }) :
      Promise.reject(Object.assign(new Error('404'), { response: { status: 404 } }))));
  };

  const repo = { [API]: { owner: { login: 'unfoldingWord' }, default_branch: 'master' } };
  const master = { [`${API}/git/commits/master`]: { sha: 'master-sha', created: '2026-12-25' } };

  afterEach(() => get.mockRestore());

  it('uses the latest release by default', async () => {
    mockDcs({
      ...repo, ...master,
      [`${API}/releases/latest`]: { tag_name: 'v0.6' },
      [`${API}/git/commits/v0.6`]: { sha: 'release-sha', created: '2026-12-24' },
    });
    expect(await dcsSource.getCommit('unfoldingWord/en_ugl')).toEqual({
      sha: 'release-sha', date: '2026-12-24', owner: 'unfoldingWord', release: 'v0.6',
    });
  });

  it('uses the release with the given tag', async () => {
    mockDcs({
      ...repo,
      [`${API}/releases/tags/v0.5`]: { tag_name: 'v0.5' },
      [`${API}/git/commits/v0.5`]: { sha: 'old-sha', created: '2017-04-17' },
    });
    expect(await dcsSource.getCommit('unfoldingWord/en_ugl', 'v0.5')).toMatchObject({ sha: 'old-sha', release: 'v0.5' });
  });

  it.each([undefined, 'master'])('does not fall back to master if there is no release (ref %s)', async (ref) => {
    mockDcs({ ...repo, ...master });
    expect(await dcsSource.getCommit('unfoldingWord/en_ugl', ref)).toBeNull();
  });
});

describe('updateLexicon', () => {
  it('replaces the bundled version with a newer one', async () => {
    addBundled('en', 'ugl', 'v0.4_Door43-Catalog');

    const result = await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.5') });

    expect(result).toMatchObject({
      action: 'updated', bundledFolder: 'v0.4_Door43-Catalog', folder: 'v0.5_unfoldingWord', added: ['10'], changed: ['1'], missing: [], warnings: [],
    });
    expect(listVersions('en', 'ugl')).toEqual(['v0.5_unfoldingWord']);

    const zip = new AdmZip(path.join(lexiconPath('en', 'ugl'), 'v0.5_unfoldingWord', 'contents.zip'));
    const zipEntries = zip.getEntries();
    expect(zipEntries.map(({ entryName }) => entryName)).toEqual(['content/', 'content/1.json', 'content/10.json', 'content/2.json']);
    expect((zipEntries[0].attr >>> 16).toString(8)).toEqual('40755');
    expect(JSON.parse(zip.readAsText('content/1.json'))).toEqual(NEW_ENTRIES[1]);
    expect(JSON.parse(zip.readAsText('content/10.json'))).toEqual(NEW_ENTRIES[10]);
  });

  it('adds the lexicon if there are none in tcResources', async () => {
    const result = await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.5') });

    expect(result).toMatchObject({
      action: 'updated', bundledFolder: null, added: ['1', '2', '10'], changed: [], missing: [], warnings: [],
    });
    expect(listVersions('en', 'ugl')).toEqual(['v0.5_unfoldingWord']);
    expect(fs.readdirSync(path.join(lexiconPath('en', 'ugl'), 'v0.5_unfoldingWord'))).toEqual(['contents.zip', 'format.json']);
  });

  it('replaces the same version if it was bundled in an older format, once', async () => {
    addBundled('en', 'ugl', 'v0.5_unfoldingWord');
    const entries = { ...NEW_ENTRIES, 2: { ...OLD_ENTRIES[2], senses: [{ glosses: ['God'], id: '1' }] } };
    const update = () => updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.5', entries) });
    expect((await update()).action).toEqual('updated');
    const zip = new AdmZip(path.join(lexiconPath('en', 'ugl'), 'v0.5_unfoldingWord', 'contents.zip'));
    expect(JSON.parse(zip.readAsText('content/2.json'))).toEqual(entries[2]);
    expect((await update()).action).toEqual('skipped');
  });

  it('removes all the older versions, of any org, and only from that lexicon', async () => {
    addBundled('en', 'ugl', 'v0');
    addBundled('en', 'ugl', 'v0.3_Door43-Catalog');
    addBundled('en', 'ugl', 'v0.4_unfoldingWord');
    addBundled('en', 'uhl', 'v0.1_Door43-Catalog');
    await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.5') });
    expect(listVersions('en', 'ugl')).toEqual(['v0.5_unfoldingWord']);
    expect(listVersions('en', 'uhl')).toEqual(['v0.1_Door43-Catalog']);
  });

  it('names the folder for the org of the repo', async () => {
    addBundled('en', 'ugl', 'v0.4_unfoldingWord');
    const source = getSource({ 'test_org/en_ugl': { manifest: getManifest('en', 'ugl', '0.5'), archive: getArchive('en_ugl', NEW_ENTRIES) } });
    await updateLexicon(resourcesPath, 'test_org/en_ugl', { source });
    expect(listVersions('en', 'ugl')).toEqual(['v0.5_test_org']);
  });

  it.each(['0.4', '0.1'])('skips version %s without downloading it', async (version) => {
    addBundled('en', 'ugl', 'v0.4_Door43-Catalog');
    const source = greekSource(version);

    const result = await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source });

    expect(result.action).toEqual('skipped');
    expect(source.getArchive).not.toHaveBeenCalled();
    expect(listVersions('en', 'ugl')).toEqual(['v0.4_Door43-Catalog']);
  });

  it.each([
    ['0.4', '0.4'],
    ['latest', 'latest'],
    ['', 'missing'],
  ])('uses the version of the release tag, and warns if the manifest has "%s"', async (manifestVersion, shown) => {
    addBundled('en', 'ugl', 'v0.4_unfoldingWord', OLD_ENTRIES, { 'format.json': { format: 2 } });
    const manifest = getManifest('en', 'ugl', manifestVersion);
    const source = getSource({
      'unfoldingWord/en_ugl': {
        manifest, archive: getArchive('en_ugl', NEW_ENTRIES), release: 'v0.4.1',
      },
    });

    const result = await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source });

    expect(result).toMatchObject({ action: 'updated', folder: 'v0.4.1_unfoldingWord' });
    expect(result.warnings).toEqual([`dublin_core.version in manifest.yaml is ${shown}, but the release is v0.4.1`]);
    expect(listVersions('en', 'ugl')).toEqual(['v0.4.1_unfoldingWord']);
  });

  it('warns about the manifest version when it skips too', async () => {
    addBundled('en', 'ugl', 'v0.5_unfoldingWord', OLD_ENTRIES, { 'format.json': { format: 2 } });
    const source = getSource({ 'unfoldingWord/en_ugl': { manifest: getManifest('en', 'ugl', '0.6'), release: 'v0.5' } });
    const result = await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source });
    expect(result.action).toEqual('skipped');
    expect(result.warnings).toHaveLength(1);
  });

  it('rejects a release tag that is not a version', async () => {
    addBundled('en', 'ugl', 'v0.4_unfoldingWord');
    const source = getSource({ 'unfoldingWord/en_ugl': { manifest: getManifest('en', 'ugl', '0.5'), release: 'v0.5-rc1' } });
    await expect(updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source })).rejects.toThrow('v0.5-rc1');
    expect(listVersions('en', 'ugl')).toEqual(['v0.4_unfoldingWord']);
  });

  it('compares versions as numbers', async () => {
    addBundled('en', 'ugl', 'v0.9_Door43-Catalog');
    await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.10') });
    expect(listVersions('en', 'ugl')).toEqual(['v0.10_unfoldingWord']);
  });

  it('checkContent warns when the content differs but the version is not newer', async () => {
    addBundled('en', 'ugl', 'v0.4_Door43-Catalog');
    const result = await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.1'), checkContent: true });
    expect(result.action).toEqual('skipped');
    expect(result.warnings).toEqual(['the content differs, but version 0.1 isn\'t newer than v0.4_Door43-Catalog']);
  });

  it('dryRun writes nothing', async () => {
    addBundled('en', 'ugl', 'v0.4_Door43-Catalog');
    const result = await updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.5'), dryRun: true });
    expect(result.action).toEqual('would update');
    expect(listVersions('en', 'ugl')).toEqual(['v0.4_Door43-Catalog']);
  });

  it.each([
    ['invalid JSON', { 1: '{', 2: OLD_ENTRIES[2] }, 'Could not read'],
    ['an empty long', { 1: { brief: 'a', long: ' ' }, 2: OLD_ENTRIES[2] }, 'without a "long"'],
    ['an unexpected file', { ...NEW_ENTRIES, 'G11': OLD_ENTRIES[1] }, 'Unexpected file'],
    ['a missing English entry', { 1: OLD_ENTRIES[1] }, 'doesn\'t have: 1 (2)'],
  ])('leaves the bundled version alone if the repo has %s', async (name, entries, message) => {
    addBundled('en', 'ugl', 'v0.4_Door43-Catalog');
    await expect(updateLexicon(resourcesPath, 'unfoldingWord/en_ugl', { source: greekSource('0.5', entries) })).rejects.toThrow(message);
    expect(listVersions('en', 'ugl')).toEqual(['v0.4_Door43-Catalog']);
  });

  it('for other languages allows missing entries, and keeps the bundled index.json and config.json', async () => {
    const index = { 1: 'אָב' };
    const config = { font: 'Scheherazade', fontSize: 160 };
    addBundled('es-419', 'uhl', 'v0.2_Door43-Catalog', OLD_ENTRIES, { 'index.json': index, 'config.json': config });
    const source = getSource({
      'unfoldingWord/es-419_uhl': {
        manifest: getManifest('es-419', 'uhl', '1', './content'),
        archive: getArchive('es-419_uhl', { 1: { brief: '', long: 'largo' } }, { contentPath: 'content' }),
      },
    });

    const result = await updateLexicon(resourcesPath, 'unfoldingWord/es-419_uhl', { source });

    expect(result).toMatchObject({ action: 'updated', missing: ['2'] });
    expect(result.warnings).toHaveLength(3); // empty brief, missing entry, index.json
    const newPath = path.join(lexiconPath('es-419', 'uhl'), 'v1_unfoldingWord');
    expect(fs.readJsonSync(path.join(newPath, 'index.json'))).toEqual(index);
    expect(fs.readJsonSync(path.join(newPath, 'config.json'))).toEqual(config);
  });

  it('uses index.json from the repo', async () => {
    const index = { 1: 'new' };
    addBundled('en', 'uhl', 'v0.1_Door43-Catalog', OLD_ENTRIES, { 'index.json': { 1: 'old' } });
    const source = getSource({
      'unfoldingWord/en_uhl': {
        manifest: getManifest('en', 'uhl', '0.2'),
        archive: getArchive('en_uhl', NEW_ENTRIES, { contentPath: 'uhl/v0/content', index }),
      },
    });
    await updateLexicon(resourcesPath, 'unfoldingWord/en_uhl', { source });
    expect(fs.readJsonSync(path.join(lexiconPath('en', 'uhl'), 'v0.2_unfoldingWord', 'index.json'))).toEqual(index);
  });
});

describe('updateAllLexicons', () => {
  it('updates newer lexicons, and carries on past missing and failing repos', async () => {
    addBundled('en', 'ugl', 'v0.4_Door43-Catalog');
    addBundled('en', 'uhl', 'v0.2_Door43-Catalog');
    addBundled('fr', 'ugl', 'v0.1_Door43-Catalog');
    addBundled('ru', 'ugl', 'v0.1_Door43-Catalog');
    fs.ensureDirSync(path.join(resourcesPath, 'hi', 'bibles'));
    fs.writeJsonSync(path.join(resourcesPath, 'source-content-updater-manifest.json'), {});
    const source = getSource({
      'unfoldingWord/en_ugl': { manifest: getManifest('en', 'ugl', '0.5'), archive: getArchive('en_ugl', NEW_ENTRIES) },
      'unfoldingWord/en_uhl': { manifest: getManifest('en', 'uhl', '0.2') },
      'unfoldingWord/ru_ugl': { manifest: getManifest('fa', 'ugl', '9') }, // wrong language
    });

    expect(findBundledLexicons(resourcesPath)).toHaveLength(4);
    const results = await updateAllLexicons(resourcesPath, { source });

    expect(results.map(({ repo, action }) => [repo, action])).toEqual([
      ['unfoldingWord/en_ugl', 'updated'],
      ['unfoldingWord/en_uhl', 'skipped'],
      ['unfoldingWord/fr_ugl', 'no release found'],
      ['unfoldingWord/ru_ugl', 'failed'],
    ]);
    expect(listVersions('en', 'ugl')).toEqual(['v0.5_unfoldingWord']);
    expect(listVersions('ru', 'ugl')).toEqual(['v0.1_Door43-Catalog']);
  });

  it('uses the uhal repo of the Hebrew lexicon, for the uhl folder', async () => {
    addBundled('en', 'uhl', 'v0.2_unfoldingWord');
    const source = getSource({ 'unfoldingWord/en_uhal': { manifest: getManifest('en', 'uhal', '0.3', './uhl/v0/content'), archive: getArchive('en_uhal', NEW_ENTRIES, { contentPath: 'uhl/v0/content' }) } });
    const results = await updateAllLexicons(resourcesPath, { source });
    expect(results.map(({ repo, action }) => [repo, action])).toEqual([['unfoldingWord/en_uhal', 'updated']]);
    expect(listVersions('en', 'uhl')).toEqual(['v0.3_unfoldingWord']);
  });
});
