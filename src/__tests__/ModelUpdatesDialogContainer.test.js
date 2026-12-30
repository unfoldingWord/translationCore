/* eslint-env jest */
import React from 'react';
import { shallow, configure } from 'enzyme';
import Adapter from 'enzyme-adapter-react-16';
import { UnconnectedModelUpdatesDialogContainer as ModelUpdatesDialogContainer } from '../js/containers/ModelUpdatesDialogContainer';
import ModelUpdateDialog from '../js/components/dialogComponents/ModelUpdateDialog';

const GB = 1000 * 1000 * 1000;
const translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

const MODELS = [
  { name: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', size: 2.5 * GB },
  {
    name: 'uw-tw-qwen3-0.6b-Q6_K.gguf', size: 495 * 1000 * 1000, local: { size: 1, modified: '2026-11-01' },
  },
  { name: 'uw-tw-qwen3-1.7b-Q5_K_M.gguf', size: 1.26 * GB },
  { name: 'uw-tw-qwen3-4b-Q5_K_M.gguf', size: 2.89 * GB },
];

/**
 * @param {object|null} hardware - what getStatus() reports as `hardware`
 */
const mockAiApis = (hardware) => {
  window.AiAPIs = {
    features: {
      messages: true, localServer: true, modelUpdates: true,
    },
    models: { checkForUpdates: jest.fn() },
    localServer: { getStatus: jest.fn(() => Promise.resolve({ available: true, hardware })) },
  };
};

/**
 * Opens the dialog with MODELS as the updates.
 * @return {Promise<object>} the shallow wrapper once the models are shown
 */
const openDialog = async () => {
  const props = {
    translate,
    onClose: jest.fn(),
    open: false,
    confirmOnlineAction: jest.fn(callback => callback()),
    checkForModelUpdates: jest.fn((onUpdates) => {
      openDialog.shown = onUpdates(MODELS);
    }),
    downloadModelUpdates: jest.fn(),
  };
  const wrapper = shallow(<ModelUpdatesDialogContainer {...props}/>);
  wrapper.setProps({ open: true });
  await openDialog.shown;
  wrapper.update();
  return wrapper;
};

beforeAll(() => {
  configure({ adapter: new Adapter() });
});

afterEach(() => {
  delete window.AiAPIs;
});

describe('ModelUpdatesDialogContainer recommendation', () => {
  test('checks only the larger model on a capable computer', async () => {
    mockAiApis({
      platform: 'darwin', arch: 'arm64', appleSilicon: true, totalMemory: 32 * GB, cpuCount: 8, avx2: null,
    });

    const dialog = (await openDialog()).find(ModelUpdateDialog);

    expect(dialog.prop('selectedModels')).toEqual(['uw-tw-qwen3-1.7b-Q5_K_M.gguf']);
    expect(dialog.prop('recommendation').model.name).toBe('uw-tw-qwen3-1.7b-Q5_K_M.gguf');
    expect(dialog.prop('recommendation').reasons).toEqual([]);
    expect(dialog.prop('optionalModel').name).toBe('uw-tw-qwen3-4b-Q5_K_M.gguf');
  });

  test('checks only the small model on a low-memory computer', async () => {
    mockAiApis({
      platform: 'win32', arch: 'x64', appleSilicon: false, totalMemory: 8 * GB, cpuCount: 8, avx2: true,
    });

    const dialog = (await openDialog()).find(ModelUpdateDialog);

    expect(dialog.prop('selectedModels')).toEqual(['uw-tw-qwen3-0.6b-Q6_K.gguf']);
    expect(dialog.prop('recommendation').reasons).toEqual(['low_memory']);
    expect(dialog.prop('optionalModel')).toBeNull();
  });

  test('recommends no model with too little memory, and says so', async () => {
    mockAiApis({
      platform: 'win32', arch: 'x64', appleSilicon: false, totalMemory: 4 * 1024 ** 3, cpuCount: 8, avx2: true,
    });

    const dialog = (await openDialog()).find(ModelUpdateDialog);

    expect(dialog.prop('recommendation')).toBeNull();
    expect(dialog.prop('optionalModel')).toBeNull();
    expect(dialog.prop('selectedModels')).toEqual(['uw-tw-qwen3-0.6b-Q6_K.gguf']); // only the installed one
    const message = dialog.dive().find('#ai-not-recommended').text();
    expect(message).toContain('updates.ai_not_recommended');
    expect(message).toContain('4 GB');
  });

  test('uses getHardware() and its GPUs when the bridge has it', async () => {
    mockAiApis(null);
    window.AiAPIs.localServer.getHardware = jest.fn(() => Promise.resolve({
      platform: 'win32', arch: 'x64', appleSilicon: false, totalMemory: 8 * GB, cpuCount: 4, avx2: true,
      cpuModel: 'Intel(R) Core(TM) i5-6440HQ CPU @ 2.60GHz',
      gpus: [{
        id: 'Vulkan1', name: 'NVIDIA GeForce RTX 3060', memoryMiB: 8192, integrated: false,
      }],
    }));

    const dialog = (await openDialog()).find(ModelUpdateDialog);

    expect(window.AiAPIs.localServer.getStatus).not.toHaveBeenCalled();
    expect(dialog.prop('selectedModels')).toEqual(['uw-tw-qwen3-1.7b-Q5_K_M.gguf']);
    expect(dialog.prop('recommendation').gpu.name).toBe('NVIDIA GeForce RTX 3060');
    expect(dialog.prop('optionalModel').name).toBe('uw-tw-qwen3-4b-Q5_K_M.gguf');
  });

  test('without hardware info, checks only updates to installed models', async () => {
    mockAiApis(null);
    const dialog = (await openDialog()).find(ModelUpdateDialog);

    expect(dialog.prop('recommendation')).toBeNull();
    expect(dialog.prop('selectedModels')).toEqual(['uw-tw-qwen3-0.6b-Q6_K.gguf']);
  });
});

describe('ModelUpdateDialog', () => {
  const render = (recommendation, optionalModel = null) => shallow(
    <ModelUpdateDialog
      open
      models={MODELS}
      translate={translate}
      selectedModels={[]}
      recommendation={recommendation}
      optionalModel={optionalModel}
      onModelSelection={jest.fn()}
      onSelectAll={jest.fn()}
      onDownload={jest.fn()}
      onClose={jest.fn()}
      formatBytes={bytes => `${bytes} B`}
    />,
  );

  test('shows the recommendation with its reasons and marks the model', () => {
    const wrapper = render({
      model: MODELS[1], size: '0.6b', reasons: ['low_memory', 'old_processor'],
    });
    const message = wrapper.find('#recommended-model').text();

    expect(message).toContain('updates.recommended_model');
    expect(message).toContain('uw-tw-qwen3-0.6b-Q6_K.gguf');
    expect(message).toContain('updates.recommended_model_low_memory');
    expect(message).toContain('updates.recommended_model_old_processor');
    expect(wrapper.find('Checkbox').at(1).prop('label')).toContain('updates.model_recommended_label');
    expect(wrapper.find('Checkbox').at(0).prop('label')).toBe(MODELS[0].name);
  });

  test('mentions the larger model the user could try, unchecked', () => {
    const wrapper = render({
      model: MODELS[2], size: '1.7b', reasons: [],
    }, MODELS[3]);
    const message = wrapper.find('#recommended-model').text();

    expect(message).toContain('updates.recommended_model');
    expect(message).toContain('updates.optional_larger_model');
    expect(message).toContain('uw-tw-qwen3-4b-Q5_K_M.gguf');
    expect(wrapper.find('Checkbox').at(3).prop('checked')).toBe(false);
  });

  test('says when a graphics card makes the larger model workable', () => {
    const wrapper = render({
      model: MODELS[2], size: '1.7b', reasons: [], gpu: { name: 'NVIDIA GeForce GTX 960M', memoryMiB: 4096 },
    });
    const message = wrapper.find('#recommended-model').text();

    expect(message).toContain('updates.recommended_model_gpu');
    expect(message).toContain('NVIDIA GeForce GTX 960M');
    expect(message).toContain('4 GB');
  });

  test('no message without a recommendation', () => {
    expect(render(null).find('#recommended-model').exists()).toBe(false);
    expect(render(null).find('#ai-not-recommended').exists()).toBe(false);
  });
});
