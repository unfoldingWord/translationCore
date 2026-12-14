/* eslint-env jest */
import React from 'react';
import { shallow, configure } from 'enzyme';
import Adapter from 'enzyme-adapter-react-16';
import { UnconnectedModelUpdatesDialogContainer as ModelUpdatesDialogContainer } from '../js/containers/ModelUpdatesDialogContainer';
import ToolContainer from '../js/containers/ToolContainer';

const MODELS = [{ name: 'uw-tw-qwen3-1.7b-Q5_K_M.gguf', size: 1260000000 }];

beforeAll(() => {
  configure({ adapter: new Adapter() });
});

afterEach(() => {
  delete window.AiAPIs;
});

describe('ModelUpdatesDialogContainer onFinished', () => {
  /**
   * Opens the dialog; checkForModelUpdates shows MODELS, or (with upToDate) calls onDone.
   * @param {object} propOverrides
   * @param {boolean} upToDate - true when there are no models to show
   * @return {Promise<{wrapper: object, props: object}>}
   */
  const openDialog = async (propOverrides = {}, upToDate = false) => {
    window.AiAPIs = {
      features: { localServer: true, modelUpdates: true },
      models: { checkForUpdates: jest.fn() },
      localServer: { getStatus: jest.fn(() => Promise.resolve({ available: true })) },
    };

    let shown;
    const props = {
      translate: key => key,
      onClose: jest.fn(),
      onFinished: jest.fn(),
      open: false,
      confirmOnlineAction: jest.fn(callback => callback()),
      checkForModelUpdates: jest.fn((onUpdates, onDone) => {
        shown = upToDate ? onDone() : onUpdates(MODELS);
      }),
      downloadModelUpdates: jest.fn(() => Promise.resolve()),
      ...propOverrides,
    };
    const wrapper = shallow(<ModelUpdatesDialogContainer {...props}/>);
    wrapper.setProps({ open: true });
    await shown;
    wrapper.update();
    return { wrapper, props };
  };

  test('is called when the dialog is closed without downloading', async () => {
    const { wrapper, props } = await openDialog();
    wrapper.instance()._handleClose();

    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onFinished).toHaveBeenCalledTimes(1);
  });

  test('is called when there is nothing to download', async () => {
    const { props } = await openDialog({}, true);

    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onFinished).toHaveBeenCalledTimes(1);
  });

  test('is called only after the download finishes', async () => {
    let finishDownload;
    const downloadModelUpdates = jest.fn(() => new Promise(resolve => {
      finishDownload = resolve;
    }));
    const { wrapper, props } = await openDialog({ downloadModelUpdates });

    wrapper.instance()._handleDownload();
    await Promise.resolve();

    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(downloadModelUpdates).toHaveBeenCalledTimes(1);
    expect(props.onFinished).not.toHaveBeenCalled();

    finishDownload();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(props.onFinished).toHaveBeenCalledTimes(1);
  });

  test('is called even when the download fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper, props } = await openDialog({ downloadModelUpdates: jest.fn(() => Promise.reject(new Error('offline'))) });

    wrapper.instance()._handleDownload();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(props.onFinished).toHaveBeenCalledTimes(1);
    console.error.mockRestore();
  });
});

describe('ToolContainer.showModelUpdates', () => {
  /** @return {object} a ToolContainer whose setState just merges the state */
  const makeToolContainer = () => {
    const container = new ToolContainer.WrappedComponent({});

    container.setState = state => {
      container.state = { ...container.state, ...state };
    };
    return container;
  };

  test('opens the model updates dialog and resolves when it is finished', async () => {
    const container = makeToolContainer();
    let resolved = false;
    const promise = container.showModelUpdates().then(() => {
      resolved = true;
    });

    expect(container.state.modelUpdatesOpen).toBe(true);

    container.handleModelUpdatesClosed();
    await Promise.resolve();
    expect(container.state.modelUpdatesOpen).toBe(false);
    expect(resolved).toBe(false); // a download may still be running

    container.handleModelUpdatesFinished();
    await promise;
    expect(resolved).toBe(true);
  });

  test('a second request resolves the first one', async () => {
    const container = makeToolContainer();
    const first = container.showModelUpdates();
    container.showModelUpdates();

    await expect(first).resolves.toBeUndefined();
  });

  test('resolves a waiting request on unmount', async () => {
    const container = makeToolContainer();
    const promise = container.showModelUpdates();
    container.componentWillUnmount();

    await expect(promise).resolves.toBeUndefined();
  });
});
