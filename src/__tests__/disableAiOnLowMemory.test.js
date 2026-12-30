/* eslint-env jest */
import fs from 'fs-extra';
import {
  disableAiOnLowMemory, showAiTurnedOff, showLowMemoryWarning,
} from '../js/actions/ModelUpdatesActions';
import { openTool } from '../js/actions/ToolActions';

jest.mock('../js/selectors', () => ({
  ...require.requireActual('../js/selectors'),
  getTranslate: () => (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));

const SETTINGS = '/tc/checking_settings.json';
const LOCAL_AI = {
  suggestionsEnabled: true, llmSuggestionsEnabled: true, llmUseLocalServer: true, currentModel: 'uw',
};
const LOW = {
  available: true, inUse: false, low: true, totalMemory: 8e9, availableMemory: 1.5e9,
};
const getState = () => ({ projectDetailsReducer: { projectSaveLocation: '/tc/projects/en_ult_tit_book' } });

/**
 * @param {object|null} settings - the saved checking settings
 * @param {object|Error} memory - what getMemoryStatus() returns, or throws
 */
const setup = (settings, memory) => {
  fs.__resetMockFS();
  settings && fs.outputJsonSync(SETTINGS, settings);
  window.AiAPIs = { localServer: { getMemoryStatus: jest.fn(() => (memory instanceof Error ? Promise.reject(memory) : Promise.resolve(memory))) } };
};

const run = () => disableAiOnLowMemory()(jest.fn(), getState);

afterEach(() => {
  delete window.AiAPIs;
});

describe('disableAiOnLowMemory()', () => {
  test('turns only AI off when memory is low', async () => {
    setup(LOCAL_AI, LOW);
    expect(await run()).toBe(1.5e9);
    expect(fs.readJsonSync(SETTINGS)).toEqual({ ...LOCAL_AI, llmSuggestionsEnabled: false });
  });

  test('also when the local server is only the default', async () => {
    const { llmUseLocalServer, ...settings } = LOCAL_AI; // eslint-disable-line no-unused-vars
    setup(settings, LOW);
    expect(await run()).toBe(1.5e9);
  });

  test.each([
    ['enough memory', LOCAL_AI, { ...LOW, low: false }],
    ['the server already in use', LOCAL_AI, { ...LOW, inUse: true }],
    ['no bundled server', LOCAL_AI, { ...LOW, available: false }],
    ['a remote AI server', { ...LOCAL_AI, llmUseLocalServer: false }, LOW],
    ['AI already off', { ...LOCAL_AI, llmSuggestionsEnabled: false }, LOW],
    ['a failed memory check', LOCAL_AI, new Error('no handler')],
  ])('leaves the settings alone with %s', async (_, settings, memory) => {
    setup(settings, memory);
    expect(await run()).toBeNull();
    expect(fs.readJsonSync(SETTINGS)).toEqual(settings);
  });

  test('does nothing without saved settings or with an older bridge', async () => {
    setup(null, LOW);
    expect(await run()).toBeNull();
    expect(fs.existsSync(SETTINGS)).toBe(false);
    window.AiAPIs = { localServer: {} };
    expect(await run()).toBeNull();
  });
});

test('openTool() turns AI off before the tool opens, but not for wordAlignment', async () => {
  const opened = [];

  // stops at OPEN_TOOL: only the order matters here
  const dispatch = (action) => {
    if (typeof action === 'function') {
      return action(dispatch, getState);
    }

    if (action.type === 'OPEN_TOOL') {
      opened.push([action.name, fs.readJsonSync(SETTINGS).llmSuggestionsEnabled]);
      throw new Error('stop');
    }
    return action;
  };

  for (const name of ['wordAlignment', 'translationWords']) {
    setup(LOCAL_AI, LOW);
    // eslint-disable-next-line no-await-in-loop
    await openTool(name)(dispatch, getState).catch(() => {});
  }
  expect(opened).toEqual([['wordAlignment', true], ['translationWords', false]]);
});

test('showAiTurnedOff() says so, and replaces the warning at the server start', () => {
  const dispatch = jest.fn();
  showAiTurnedOff(1.5e9)(dispatch, getState);
  expect(dispatch.mock.calls[0][0].alertMessage).toBe('updates.ai_turned_off_low_memory {"memory":"1.5 GB"}');
  showLowMemoryWarning({ availableMemory: 1.5e9 })(dispatch, getState);
  expect(dispatch).toHaveBeenCalledTimes(1);
});
