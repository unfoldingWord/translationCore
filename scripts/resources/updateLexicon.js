/**
 * This script updates the lexicons bundled in tcResources from the lexicon repos on DCS (git.door43.org).
 * Syntax: node scripts/resources/updateLexicon.js <path to resources> [<owner>/<repo>] [--ref=<release tag>]
 *            [--dry-run] [--check-content]
 *
 * - With a repo (e.g. unfoldingWord/en_ugl) it updates that lexicon, or adds it if there is none yet.
 * - Without one it updates each lexicon in <path to resources>/<lang>/lexicons/ that has a newer version in
 *   unfoldingWord/<lang>_<ugl|uhal|uhl>. The Hebrew lexicon is uhl in tcResources, but its repo can have either name.
 *
 * The new folder is named for the version and org of the repo, e.g. v0.5_unfoldingWord. It replaces the older versions,
 *   whichever org they are from.
 * The source version is the tag of the release (e.g. v0.6), as in the app's "Check for content updates". There is a warning
 *   if dublin_core.version in the repo's manifest.yaml is different. A lexicon is only updated if the source is newer than the
 *   bundled version, because the app installs and uses the highest version. The same version is also updated if it was
 *   bundled in an older format (format.json, see LEXICON_FORMAT in tc-source-content-updater), with less of each entry.
 *
 * Only releases are used, never a branch such as master.
 *
 * --ref            tag of the release to use (e.g. v0.6), default is the latest production release
 * --dry-run        show what would be updated, without writing anything
 * --check-content  also download lexicons that aren't newer, and warn if their content differs from the bundled content
 */
const os = require('os');
const path = require('path-extra');
const fs = require('fs-extra');
const axios = require('axios');
const AdmZip = require('adm-zip');
const isEqual = require('deep-equal');
const yaml = require('yamljs');
const {
  apiHelpers, lexiconHelpers, resourcesHelpers,
} = require('tc-source-content-updater');

const DCS_URL = 'https://git.door43.org';
const LEXICON_OWNER = 'unfoldingWord';
const LEXICON_IDS = ['ugl', 'uhl'];
const {
  LEXICON_FORMAT, LEXICON_FORMAT_FILE, getLexiconFormat, getLexiconId, getLexiconRepoIds,
} = lexiconHelpers;
const CONTENTS_ZIP = 'contents.zip';
const INDEX_JSON = 'index.json';
const CONFIG_JSON = 'config.json';
const REQUEST_TIMEOUT = 5 * 60 * 1000;

/** reads repos from DCS (the tests use a substitute) */
const dcsSource = {
  /**
   * finds the commit of a release, so that everything is read from the same commit
   * @param {string} repo - e.g. unfoldingWord/en_ugl
   * @param {string} [ref] - tag of the release, default is the latest production release
   * @return {Promise<{sha: string, date: string, owner: string, release: string}|null>} null if there is no such repo or
   *   release. DCS ignores case in repo, so owner is the org name as DCS has it
   */
  async getCommit(repo, ref) {
    try {
      const url = `${DCS_URL}/api/v1/repos/${repo}`;
      const releasePath = ref ? `tags/${encodeURIComponent(ref)}` : 'latest';
      const [{ data: repoData }, { data: release }] = await Promise.all([
        axios.get(url, { timeout: REQUEST_TIMEOUT }),
        axios.get(`${url}/releases/${releasePath}`, { timeout: REQUEST_TIMEOUT }),
      ]);
      const tag = release.tag_name;
      const { data: commit } = await axios.get(`${url}/git/commits/${encodeURIComponent(tag)}`, { timeout: REQUEST_TIMEOUT });
      return {
        sha: commit.sha, date: commit.created, owner: repoData.owner.login, release: tag,
      };
    } catch (e) {
      if (e.response && e.response.status === 404) {
        return null;
      }
      throw e;
    }
  },
  async getManifest(repo, sha) {
    const url = `${DCS_URL}/${repo}/raw/commit/${sha}/manifest.yaml`;
    const { data } = await axios.get(url, { timeout: REQUEST_TIMEOUT, responseType: 'text' });
    return data;
  },
  async getArchive(repo, sha) {
    const url = `${DCS_URL}/${repo}/archive/${sha}.zip`;
    const { data } = await axios.get(url, { timeout: REQUEST_TIMEOUT, responseType: 'arraybuffer' });
    return Buffer.from(data);
  },
};

/**
 * gets what we need from a lexicon's manifest.yaml
 * @param {string} manifestText
 * @return {{languageId: string, lexiconId: string, version: string, contentPath: string}} version is only to check against
 *   the release tag, and is empty if there is none
 */
function parseManifest(manifestText) {
  const manifest = yaml.parse(manifestText) || {};
  const core = manifest.dublin_core || {};
  const languageId = core.language && core.language.identifier;
  const lexiconId = getLexiconId(core.identifier); // uhal is uhl
  const version = String(core.version === undefined ? '' : core.version).replace(/^v/i, '');

  if (!/^[a-z0-9-]+$/i.test(languageId || '')) {
    throw new Error(`manifest.yaml has an invalid dublin_core.language.identifier: ${languageId}`);
  }

  if (!LEXICON_IDS.includes(lexiconId)) {
    throw new Error(`manifest.yaml dublin_core.identifier should be one of ${LEXICON_IDS.join(', ')}, but is ${core.identifier}`);
  }

  const project = (manifest.projects || []).find(({ identifier }) => getLexiconId(identifier) === lexiconId);

  if (!project || !project.path) {
    throw new Error(`manifest.yaml has no path for project ${lexiconId}`);
  }
  return {
    languageId, lexiconId, version, contentPath: path.posix.normalize(project.path).replace(/\/$/, ''),
  };
}

/**
 * gets the version of a release from its tag
 * @param {string} tag - e.g. v0.6
 * @return {string} e.g. 0.6
 */
function getReleaseVersion(tag) {
  const match = /^v?(\d+(\.\d+){0,2})$/i.exec(tag || '');

  if (!match) {
    throw new Error(`The release tag should be a version such as v0.6, but is ${tag}`);
  }
  return match[1];
}

/**
 * reads the lexicon entries in a zip
 * @param {AdmZip} zip
 * @param {string} folder - folder of the entries in zip, e.g. content
 * @return {Object} parsed entries by id
 */
function readEntries(zip, folder) {
  const entries = {};
  const prefix = folder + '/';

  for (const zipEntry of zip.getEntries()) {
    const { entryName } = zipEntry;

    if (zipEntry.isDirectory || !entryName.startsWith(prefix)) {
      continue;
    }

    const match = entryName.substr(prefix.length).match(/^(\d+)\.json$/);

    if (!match) {
      throw new Error(`Unexpected file in lexicon content: ${entryName}`);
    }

    try {
      entries[match[1]] = JSON.parse(zipEntry.getData().toString('utf8'));
    } catch (e) {
      throw new Error(`Could not read ${entryName}: ${e.message}`);
    }
  }
  return entries;
}

/**
 * reads and validates the lexicon in a repo archive
 * @param {Buffer} archive
 * @param {string} contentPath - path of the entries in the repo
 * @return {{entries: Object, index: Buffer|null, emptyBriefs: string[]}} entries have everything that is in the repo
 */
function readRepoLexicon(archive, contentPath) {
  const zip = new AdmZip(archive);
  const root = zip.getEntries()[0].entryName.split('/')[0]; // DCS puts everything in a folder named after the repo
  const folder = path.posix.join(root, contentPath);
  const repoEntries = readEntries(zip, folder);
  const ids = Object.keys(repoEntries); // integer keys, so these are in numeric order

  if (!ids.length) {
    throw new Error(`No lexicon entries found in ${folder}`);
  }

  const invalid = ids.filter(id => {
    const { long } = repoEntries[id] || {};
    return typeof long !== 'string' || !long.trim();
  });

  if (invalid.length) {
    throw new Error(`Entries without a "long" text: ${summarizeIds(invalid)}`);
  }


  const indexEntry = zip.getEntry(path.posix.join(path.posix.dirname(folder), INDEX_JSON));
  return {
    entries: repoEntries,
    index: indexEntry ? indexEntry.getData() : null,
    emptyBriefs: ids.filter(id => !repoEntries[id].brief),
  };
}

/**
 * finds the newest bundled version of a lexicon, from any org
 * @param {string} resourcesPath
 * @param {string} languageId
 * @param {string} lexiconId
 * @return {{path: string, folder: string}|null}
 */
function getBundledLexicon(resourcesPath, languageId, lexiconId) {
  const lexiconPath = path.join(resourcesPath, languageId, 'lexicons', lexiconId);

  const folders = resourcesHelpers.listVersions(lexiconPath); // sorted by version, empty if there is no lexicon

  if (!folders.length) {
    return null;
  }

  const folder = folders[folders.length - 1];
  return { path: path.join(lexiconPath, folder), folder };
}

/**
 * reads the entries of a bundled lexicon
 * @param {{path: string}|null} bundled
 * @return {Object} parsed entries by id, empty if there is no lexicon
 */
function readBundledEntries(bundled) {
  const zipPath = bundled && path.join(bundled.path, CONTENTS_ZIP);
  return zipPath && fs.existsSync(zipPath) ? readEntries(new AdmZip(zipPath), 'content') : {};
}

/**
 * finds the lexicons in tcResources
 * @param {string} resourcesPath
 * @return {{languageId: string, lexiconId: string}[]}
 */
function findBundledLexicons(resourcesPath) {
  const found = [];

  for (const languageId of fs.readdirSync(resourcesPath).sort()) {
    for (const lexiconId of LEXICON_IDS) {
      if (getBundledLexicon(resourcesPath, languageId, lexiconId)) {
        found.push({ languageId, lexiconId });
      }
    }
  }
  return found;
}

/**
 * compares the entries in the bundled and new lexicons
 * @param {Object} oldEntries
 * @param {Object} newEntries
 * @return {{added: string[], changed: string[], missing: string[]}} entry ids
 */
function compareEntries(oldEntries, newEntries) {
  const isSame = (a, b) => isEqual(a, b);
  return {
    added: Object.keys(newEntries).filter(id => !oldEntries[id]),
    changed: Object.keys(newEntries).filter(id => oldEntries[id] && !isSame(oldEntries[id], newEntries[id])),
    missing: Object.keys(oldEntries).filter(id => !newEntries[id]),
  };
}

/**
 * writes contents.zip. It has an entry for the content/ folder (adm-zip gives it mode 40755), because without its mode
 *   the unzipped folder can't be opened.
 * TRICKY: don't use archiver for this, the adm-zip 0.4 that the app unzips with can't read the zips that archiver streams
 * @param {string} zipPath
 * @param {Object} entries
 * @param {Date} date - date for the files, so that the same commit gives the same zip
 */
function writeContentsZip(zipPath, entries, date) {
  const zip = new AdmZip();
  zip.addFile('content/', Buffer.alloc(0));

  for (const id of Object.keys(entries)) {
    zip.addFile(`content/${id}.json`, Buffer.from(JSON.stringify(entries[id])));
  }

  for (const zipEntry of zip.getEntries()) {
    zipEntry.header.time = date;
  }
  fs.writeFileSync(zipPath, zip.toBuffer());
}

/**
 * writes the new version folder, and then removes the older ones (of any org)
 * @param {string} resourcesPath
 * @param {Object} lexicon - languageId, lexiconId, folder (for the new version), entries, index and date
 * @param {{path: string, folder: string}|null} bundled
 * @return {string[]} warnings
 */
function installLexicon(resourcesPath, lexicon, bundled) {
  const {
    languageId, lexiconId, folder, entries, index, date,
  } = lexicon;
  const warnings = [];
  const lexiconPath = path.join(resourcesPath, languageId, 'lexicons', lexiconId);
  const tempPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-lexicon-'));

  try {
    const zipPath = path.join(tempPath, CONTENTS_ZIP);
    writeContentsZip(zipPath, entries, date);

    // read it back with the same library that the app unzips it with
    const written = readEntries(new AdmZip(zipPath), 'content');

    if (JSON.stringify(written) !== JSON.stringify(entries)) {
      throw new Error(`The new ${CONTENTS_ZIP} doesn't match the repo`);
    }

    const bundledFile = name => bundled && fs.existsSync(path.join(bundled.path, name)) && path.join(bundled.path, name);

    if (index) {
      fs.writeFileSync(path.join(tempPath, INDEX_JSON), index);
    } else if (bundledFile(INDEX_JSON)) {
      fs.copySync(bundledFile(INDEX_JSON), path.join(tempPath, INDEX_JSON));
      warnings.push(`the repo has no ${INDEX_JSON}, kept the bundled one`);
    } else if (lexiconId === 'uhl') {
      warnings.push(`no ${INDEX_JSON} in the repo or bundled`);
    }

    fs.writeJsonSync(path.join(tempPath, LEXICON_FORMAT_FILE), { format: LEXICON_FORMAT });

    if (bundledFile(CONFIG_JSON)) { // display settings (font and fontSize)
      fs.copySync(bundledFile(CONFIG_JSON), path.join(tempPath, CONFIG_JSON));
    }
    fs.copySync(tempPath, path.join(lexiconPath, folder));
  } finally {
    fs.removeSync(tempPath);
  }

  for (const oldFolder of resourcesHelpers.listVersions(lexiconPath)) {
    if (resourcesHelpers.compareVersions(oldFolder, folder) < 0) {
      fs.removeSync(path.join(lexiconPath, oldFolder));
    }
  }
  return warnings;
}

/**
 * updates one lexicon if the repo has a release with a newer version
 * @param {string} resourcesPath
 * @param {string} repo - e.g. unfoldingWord/en_ugl
 * @param {Object} options
 * @param {string} [options.ref] - tag of the release, default is the latest production release
 * @param {boolean} [options.dryRun]
 * @param {boolean} [options.checkContent]
 * @param {Object} [options.source] - where to read repos from
 * @param {{languageId: string, lexiconId: string}} [options.expected] - the lexicon that the repo should have
 * @return {Promise<Object>} what was done: action is updated, would update, skipped or no release found
 */
async function updateLexicon(resourcesPath, repo, options = {}) {
  const {
    ref, dryRun = false, checkContent = false, source = dcsSource, expected = null,
  } = options;
  const commit = await source.getCommit(repo, ref);

  if (!commit) {
    return { repo, action: 'no release found' };
  }

  const version = getReleaseVersion(commit.release);
  const {
    languageId, lexiconId, version: manifestVersion, contentPath,
  } = parseManifest(await source.getManifest(repo, commit.sha));

  if (expected && (expected.languageId !== languageId || expected.lexiconId !== lexiconId)) {
    throw new Error(`Expected ${expected.languageId} ${expected.lexiconId}, but manifest.yaml is for ${languageId} ${lexiconId}`);
  }

  const bundled = getBundledLexicon(resourcesPath, languageId, lexiconId);
  const folder = `v${version}${apiHelpers.OWNER_SEPARATOR}${commit.owner}`;
  const isOldFormat = !!bundled && bundled.folder === folder && getLexiconFormat(bundled.path) < LEXICON_FORMAT;
  const isNewer = !bundled || isOldFormat || resourcesHelpers.compareVersions(version, bundled.folder) > 0;
  const result = {
    repo, release: commit.release, commit: commit.sha, bundledFolder: bundled && bundled.folder, folder, action: 'skipped', warnings: [],
  };

  if (manifestVersion !== version) {
    result.warnings.push(`dublin_core.version in manifest.yaml is ${manifestVersion || 'missing'}, but the release is ${commit.release}`);
  }

  if (!isNewer && !checkContent) {
    return result;
  }

  const {
    entries, index, emptyBriefs,
  } = readRepoLexicon(await source.getArchive(repo, commit.sha), contentPath);
  const bundledEntries = readBundledEntries(bundled);
  const differences = compareEntries(bundledEntries, entries);
  const { missing } = differences;
  Object.assign(result, { count: Object.keys(entries).length, ...differences });

  if (!isNewer) {
    if (differences.added.length || differences.changed.length || missing.length) {
      result.warnings.push(`the content differs, but version ${version} isn't newer than ${bundled.folder}`);
    }
    return result;
  }

  if (emptyBriefs.length) {
    result.warnings.push(`entries with an empty "brief": ${summarizeIds(emptyBriefs)}`);
  }

  if (missing.length) {
    const message = `bundled entries that the repo doesn't have: ${summarizeIds(missing)}`;

    if (languageId === 'en') { // the other languages fall back to English
      throw new Error(message);
    }
    result.warnings.push(`${message} (the app will show these in English)`);
  }

  if (dryRun) {
    result.action = 'would update';
  } else {
    const lexicon = {
      languageId, lexiconId, folder, entries, index, date: new Date(commit.date),
    };
    result.warnings.push(...installLexicon(resourcesPath, lexicon, bundled));
    result.action = 'updated';
  }
  return result;
}

/**
 * updates all the lexicons in tcResources that have a newer version in the unfoldingWord org
 * @param {string} resourcesPath
 * @param {Object} options - see updateLexicon
 * @return {Promise<Object[]>} a result for each lexicon. If one fails its result has an error, and the others still update
 */
function updateAllLexicons(resourcesPath, options = {}) {
  return Promise.all(findBundledLexicons(resourcesPath).map(async expected => {
    let repo;

    try {
      let result;

      for (const repoId of getLexiconRepoIds(expected.lexiconId)) { // preferred name first
        repo = `${LEXICON_OWNER}/${expected.languageId}_${repoId}`;
        // eslint-disable-next-line no-await-in-loop
        result = await updateLexicon(resourcesPath, repo, { ...options, expected });

        if (result.commit) { // it has a release
          break;
        }
      }
      return result;
    } catch (error) {
      return {
        repo, action: 'failed', error,
      };
    }
  }));
}

/**
 * lists ids for a message, shortened if there are many
 * @param {string[]} ids
 * @return {string}
 */
function summarizeIds(ids) {
  const shown = ids.slice(0, 10).join(', ');
  return `${ids.length} (${shown}${ids.length > 10 ? ', ...' : ''})`;
}

/**
 * @param {Object} result - from updateLexicon
 */
function printResult(result) {
  const {
    repo, action, release, commit, bundledFolder, folder, count, added, changed, missing, warnings = [], error,
  } = result;
  const versions = folder ? `: bundled ${bundledFolder || 'none'}, repo ${folder}` : '';
  console.log(`${repo}${versions} - ${action}`);

  if (commit) {
    console.log(`  release ${release}, commit ${commit}`);
  }

  if (count) {
    console.log(`  ${count} entries: ${added.length} added, ${changed.length} changed, ${missing.length} missing`);
  }
  warnings.forEach(warning => console.warn(`  WARNING: ${warning}`));

  if (error) {
    console.error(`  ERROR: ${error.message}`);
  }
}

/**
 * @param {string[]} args - command line arguments
 * @return {Promise<number>} exit code
 */
async function main(args) {
  const flags = args.filter(arg => arg.startsWith('-'));
  const [resourcesPath, repo, ...extra] = args.filter(arg => !arg.startsWith('-'));
  const refFlag = flags.find(flag => flag.startsWith('--ref='));
  const unknown = flags.filter(flag => flag !== refFlag && !['--dry-run', '--check-content'].includes(flag));

  if (!resourcesPath || extra.length || unknown.length || (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo))) {
    console.error('Syntax: node scripts/resources/updateLexicon.js <path to resources> [<owner>/<repo>] ' +
      '[--ref=<release tag>] [--dry-run] [--check-content]');
    return 1;
  }

  if (!fs.existsSync(resourcesPath)) {
    console.error(`Folder not found: ${resourcesPath}`);
    return 1;
  }

  const options = { dryRun: flags.includes('--dry-run'), checkContent: flags.includes('--check-content') };

  if (refFlag) {
    options.ref = refFlag.substr('--ref='.length);
  }

  let results;

  if (repo) {
    results = [await updateLexicon(resourcesPath, repo, options).catch(error => ({
      repo, action: 'failed', error,
    }))];
  } else {
    results = await updateAllLexicons(resourcesPath, options);
  }
  results.forEach(printResult);

  const failed = results.some(({ action }) => action === 'failed' || (repo && action === 'no release found'));
  return failed ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  }).catch(e => {
    console.error(e);
    process.exitCode = 1;
  });
}

module.exports = {
  dcsSource,
  findBundledLexicons,
  parseManifest,
  updateAllLexicons,
  updateLexicon,
};
