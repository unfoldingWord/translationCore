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
});
