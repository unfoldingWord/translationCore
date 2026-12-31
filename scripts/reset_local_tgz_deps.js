// Undoes update_local_tgz_deps.js: each dependency in package.json that points at a local .tgz build is removed with
// npm, then written to package.json as a release of the same version, e.g. .../some-rcl-v6.6.3-beta.1.tgz -> 6.6.3
//
// Usage: node ./scripts/reset_local_tgz_deps.js [--dry-run] [<package-name>@<version> ...]
//   --dry-run                  show what would change, but don't change anything
//   <package-name>@<version>   use this version for the package instead of the one in the .tgz name
//
// The releases are not installed or looked up on npm, since a new one can take a while to become available there. Run
// npm i --legacy-peer-deps once they are, which also adds them to package-lock.json. Until then npm ci fails.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PACKAGE_JSON = path.join(ROOT, 'package.json');
const PACKAGE_LOCK = path.join(ROOT, 'package-lock.json');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');

/**
 * Reads the <package-name>@<version> arguments.
 * @returns {Object<string, string>} versions by package name
 */
function getRequestedVersions() {
  const versions = {};

  for (const arg of args.filter(arg => arg !== '--dry-run')) {
    const match = arg.match(/^(.+)@(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/);

    if (!match) {
      throw new Error(`Unknown argument: ${arg} (expected --dry-run or <package-name>@<version>)`);
    }
    versions[match[1]] = match[2];
  }
  return versions;
}

/**
 * Gets the release version from the name of a .tgz build, without any prerelease part.
 * @param {string} tgzPath - path of a file named <name>-1.2.3.tgz or <name>-v1.2.3-beta.1.tgz
 * @returns {string|null}
 */
function getReleaseVersion(tgzPath) {
  const match = path.basename(tgzPath).match(/-v?(\d+\.\d+\.\d+)(?:-[^/]*)?\.tgz$/);
  return match ? match[1] : null;
}

/**
 * Removes the local builds with npm, then writes the release versions to package.json. If the removal fails,
 * package.json and package-lock.json are restored.
 * @param {Array<{name: string, version: string}>} packages
 */
function resetPackages(packages) {
  const backups = [PACKAGE_JSON, PACKAGE_LOCK]
    .filter(file => fs.existsSync(file))
    .map(file => ({ file, content: fs.readFileSync(file) }));
  const packageJson = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8')); // read before the removal, to keep the order
  const command = `npm uninstall --legacy-peer-deps ${packages.map(({ name }) => name).join(' ')}`;

  try {
    console.log(`Running ${command} ...`);
    execSync(command, { cwd: ROOT, stdio: 'inherit' });
  } catch (error) {
    backups.forEach(({ file, content }) => fs.writeFileSync(file, content));
    throw new Error(`${error.message}\nRestored package.json and package-lock.json. Run npm i --legacy-peer-deps to restore node_modules.`);
  }

  packages.forEach(({ name, version }) => {
    packageJson.dependencies[name] = version;
  });
  fs.writeFileSync(PACKAGE_JSON, `${JSON.stringify(packageJson, null, 2)}\n`);
  console.log('Updated package.json. Run npm i --legacy-peer-deps when these versions are available on npm.');
}

function main() {
  const requested = getRequestedVersions();
  const { dependencies } = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8'));
  const localNames = Object.keys(dependencies)
    .filter(name => dependencies[name].endsWith('.tgz') && !/^https?:/.test(dependencies[name]));
  const notLocal = Object.keys(requested).filter(name => !localNames.includes(name));

  if (notLocal.length) {
    throw new Error(`Not a local .tgz dependency: ${notLocal.join(', ')}`);
  }

  if (!localNames.length) {
    console.log('No local .tgz dependencies in package.json.');
    return;
  }

  const packages = [];

  for (const name of localNames) {
    const version = requested[name] || getReleaseVersion(dependencies[name]);

    if (!version) {
      console.error(`${name}: skipped, no version found in ${dependencies[name]}`);
      process.exitCode = 1;
      continue;
    }

    console.log(`${name}: ${dependencies[name]} -> ${version}`);
    packages.push({ name, version });
  }

  if (dryRun) {
    console.log('Dry run: no changes made.');
  } else if (packages.length) {
    resetPackages(packages);
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
