/* eslint-env jest */
import path from 'path';
import fs from 'fs-extra';
import { getMissingResources } from '../js/helpers/ResourcesHelpers';
import { STATIC_RESOURCES_PATH, USER_RESOURCES_PATH } from '../js/common/constants';

const bundledPath = path.join(STATIC_RESOURCES_PATH, 'en', 'lexicons', 'ugl');
const installedPath = path.join(USER_RESOURCES_PATH, 'en', 'lexicons', 'ugl');
const entryPath = version => path.join(version, 'content', '1.json');

describe('getMissingResources installs bundled lexicons', () => {
  beforeEach(() => {
    fs.__resetMockFS();
    fs.outputJsonSync(path.join(bundledPath, entryPath('v0.5_unfoldingWord')), { brief: 'new' });
  });

  it('when none is installed', () => {
    getMissingResources();
    expect(fs.readJsonSync(path.join(installedPath, entryPath('v0.5_unfoldingWord')))).toEqual({ brief: 'new' });
  });

  it('when an older version from another org is installed', () => {
    fs.outputJsonSync(path.join(installedPath, entryPath('v0.4_Door43-Catalog')), { brief: 'old' });
    getMissingResources();
    expect(fs.readJsonSync(path.join(installedPath, entryPath('v0.5_unfoldingWord')))).toEqual({ brief: 'new' });
  });

  ['v0.6_unfoldingWord', 'v0.10_unfoldingWord', 'v0.5_Door43-Catalog'].forEach(installed => {
    it(`but not when ${installed} is installed`, () => {
      fs.outputJsonSync(path.join(installedPath, entryPath(installed)), { brief: 'downloaded' });
      getMissingResources();
      expect(fs.readdirSync(installedPath)).toEqual([installed]);
      expect(fs.readJsonSync(path.join(installedPath, entryPath(installed)))).toEqual({ brief: 'downloaded' });
    });
  });

  describe('in the current format', () => {
    beforeEach(() => {
      fs.outputJsonSync(path.join(bundledPath, 'v0.5_unfoldingWord', 'format.json'), { format: 2 });
    });

    it('when the same version is installed in an older format', () => {
      fs.outputJsonSync(path.join(installedPath, entryPath('v0.5_unfoldingWord')), { brief: 'old' });
      fs.outputJsonSync(path.join(installedPath, 'v0.5_unfoldingWord', 'content', '2.json'), { brief: 'old' });
      getMissingResources();
      expect(fs.readJsonSync(path.join(installedPath, entryPath('v0.5_unfoldingWord')))).toEqual({ brief: 'new' });
      expect(fs.existsSync(path.join(installedPath, 'v0.5_unfoldingWord', 'content', '2.json'))).toBeFalsy();
      expect(fs.readJsonSync(path.join(installedPath, 'v0.5_unfoldingWord', 'format.json'))).toEqual({ format: 2 });
    });

    ['v0.6_unfoldingWord', 'v0.5_Door43-Catalog'].forEach(installed => {
      it(`but not when ${installed} is installed in an older format`, () => {
        fs.outputJsonSync(path.join(installedPath, entryPath(installed)), { brief: 'downloaded' });
        getMissingResources();
        expect(fs.readdirSync(installedPath)).toEqual([installed]);
      });
    });

    it('but not when the same version is installed in the same format', () => {
      fs.outputJsonSync(path.join(installedPath, entryPath('v0.5_unfoldingWord')), { brief: 'downloaded' });
      fs.outputJsonSync(path.join(installedPath, 'v0.5_unfoldingWord', 'format.json'), { format: 2 });
      getMissingResources();
      expect(fs.readJsonSync(path.join(installedPath, entryPath('v0.5_unfoldingWord')))).toEqual({ brief: 'downloaded' });
    });
  });

  it('and copies the display settings to a newer installed version', () => {
    fs.outputFileSync(path.join(bundledPath, 'v0.5_unfoldingWord', 'config.json'), '{"fontSize":"1.2em"}');
    fs.outputJsonSync(path.join(installedPath, entryPath('v0.6_unfoldingWord')), { brief: 'downloaded' });
    getMissingResources();
    expect(fs.readFileSync(path.join(installedPath, 'v0.6_unfoldingWord', 'config.json'))).toEqual('{"fontSize":"1.2em"}');
    expect(fs.readdirSync(installedPath)).toEqual(['v0.6_unfoldingWord']);
  });
});
