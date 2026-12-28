import configureMockStore from 'redux-mock-store';
import thunk from 'redux-thunk';
import sourceContentUpdater, { apiHelpers } from 'tc-source-content-updater';
import { downloadSourceContentUpdates, getListOfSourceContentToUpdate } from '../SourceContentUpdatesActions';
import { USER_RESOURCES_PATH } from '../../common/constants';
import consts from '../ActionTypes';

const mockUgl = {
  languageId: 'en', resourceId: 'ugl', owner: 'unfoldingWord', version: '0.6', subject: 'Greek_Lexicon',
};
const mockUpdates = [{ languageId: 'en', resources: [mockUgl] }];

jest.mock('../../selectors', () => ({
  ...jest.requireActual('../../selectors'),
  getTranslate: () => key => key,
  getCurrentToolName: () => null,
}));
jest.mock('../../helpers/ResourcesHelpers', () => ({
  ...jest.requireActual('../../helpers/ResourcesHelpers'),
  updateSourceContentUpdaterManifest: jest.fn(),
}));

const mockStore = configureMockStore([thunk]);
const updater = sourceContentUpdater.prototype;

describe('SourceContentUpdatesActions lexicons', () => {
  let getLocalResourceList;
  let getLatestResources;
  let downloadAllResources;

  beforeEach(() => {
    getLocalResourceList = jest.spyOn(apiHelpers, 'getLocalResourceList').mockReturnValue([]);
    getLatestResources = jest.spyOn(updater, 'getLatestResources').mockResolvedValue(mockUpdates);
    downloadAllResources = jest.spyOn(updater, 'downloadAllResources').mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function expectLexiconsIncluded() {
    expect(getLocalResourceList).toHaveBeenCalledWith(USER_RESOURCES_PATH, expect.objectContaining({ includeLexicons: true }));
    expect(getLatestResources).toHaveBeenCalledWith([], expect.objectContaining({ includeLexicons: true }));
  }

  it('are included when checking for updates', async () => {
    const store = mockStore({});
    await store.dispatch(getListOfSourceContentToUpdate(jest.fn()));
    expectLexiconsIncluded();
    expect(store.getActions()).toContainEqual({ type: consts.NEW_LIST_OF_SOURCE_CONTENT_TO_UPDATE, resources: mockUpdates });
  });

  it('are included when retrying a download, and skipped if already installed', async () => {
    const uhl = {
      ...mockUgl, resourceId: 'uhl', version: '0.3',
    };
    await mockStore({}).dispatch(downloadSourceContentUpdates([mockUgl, uhl], true));
    expectLexiconsIncluded();
    expect(downloadAllResources).toHaveBeenLastCalledWith(USER_RESOURCES_PATH, [mockUgl, uhl]);

    getLocalResourceList.mockReturnValue([{ ...mockUgl, version: 'v0.6' }]);
    await mockStore({}).dispatch(downloadSourceContentUpdates([mockUgl, uhl], true));
    expect(downloadAllResources).toHaveBeenLastCalledWith(USER_RESOURCES_PATH, [uhl]);
  });
});
