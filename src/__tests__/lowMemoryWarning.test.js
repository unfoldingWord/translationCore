/* eslint-env jest */
import { showLowMemoryWarning } from '../js/actions/ModelUpdatesActions';

jest.mock('../js/selectors', () => ({ getTranslate: () => (key, params) => `${key} ${JSON.stringify(params)}` }));

test('showLowMemoryWarning() waits for other alerts, and is shown once per session', () => {
  const dispatch = jest.fn();
  const warn = alertDialogVisibility =>
    showLowMemoryWarning({ availableMemory: 1.5e9 })(dispatch, () => ({ alertModalReducer: { alertDialogVisibility } }));

  warn(true); // another alert is open
  expect(dispatch).not.toHaveBeenCalled();

  warn(false);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0][0].alertMessage).toBe('updates.low_available_memory {"memory":"1.5 GB"}');

  warn(false);
  expect(dispatch).toHaveBeenCalledTimes(1);
});
