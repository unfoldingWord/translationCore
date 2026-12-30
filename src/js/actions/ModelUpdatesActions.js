import React from 'react';
import fs from 'fs-extra';
import path from 'path-extra';
import { getProjectSaveLocation, getTranslate } from '../selectors';
import { openAlertDialog, closeAlertDialog } from './AlertModalActions';

/**
 * @return {object|null} the AI models API from electronite/preloadAiApi.js, or null if this bridge doesn't have it
 */
export function getModelsApi() {
  const ai = typeof window !== 'undefined' ? (window.AiAPIs || null) : null;
  return (ai && ai.features && ai.features.modelUpdates && ai.models) || null;
}

/**
 * Model updates only matter when the bundled llama-server can run here (it isn't bundled for every platform,
 * e.g. Windows ia32).
 * @return {Promise<boolean>} true if the models API exists and the local server is available
 */
export async function isLocalServerAvailable() {
  const ai = typeof window !== 'undefined' ? (window.AiAPIs || null) : null;

  if (!getModelsApi() || !ai.features.localServer || typeof ai.localServer?.getStatus !== 'function') {
    return false;
  }

  try {
    const status = await ai.localServer.getStatus();
    return !!(status && status.available);
  } catch (e) {
    console.warn('isLocalServerAvailable() - could not get the local server status', e);
    return false;
  }
}

/**
 * @return {Promise<object|null>} this computer's hardware (electronite/hardwareInfo.js), with `gpus` when the bridge
 *   has localServer.getHardware(); otherwise getStatus().hardware without them. null if the bridge doesn't report it.
 */
export async function getHardwareInfo() {
  const ai = typeof window !== 'undefined' ? (window.AiAPIs || null) : null;

  if (!ai || !ai.features || !ai.features.localServer || !ai.localServer) {
    return null;
  }

  try {
    if (typeof ai.localServer.getHardware === 'function') {
      return (await ai.localServer.getHardware()) || null;
    }

    if (typeof ai.localServer.getStatus === 'function') {
      const status = await ai.localServer.getStatus();
      return (status && status.hardware) || null;
    }
  } catch (e) {
    console.warn('getHardwareInfo() - could not get the hardware from the local server', e);
  }
  return null;
}

/**
 * @param {number} bytes
 * @return {string} e.g. '1.2 GB'
 */
export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !isFinite(bytes)) {
    return '';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;

  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${unit ? value.toFixed(1) : value} ${units[unit]}`;
}

let lowMemoryWarningShown = false; // once per session is enough

/**
 * Warns that little memory was available when the bundled llama-server started. Shown once per session, and not over
 * another alert (it could be showing progress); then the next server start can show it.
 * @param {{availableMemory: number}} memory - bytes, from LlamaServerManager's onLowMemory
 * @return {function} thunk
 */
export function showLowMemoryWarning({ availableMemory }) {
  return (dispatch, getState) => {
    const { alertModalReducer } = getState();

    if (lowMemoryWarningShown || (alertModalReducer && alertModalReducer.alertDialogVisibility)) {
      return;
    }
    lowMemoryWarningShown = true;
    dispatch(openAlertDialog(getTranslate(getState())('updates.low_available_memory', { memory: formatBytes(availableMemory) })));
  };
}

/**
 * Turns AI suggestions off in the checking tools' saved settings when they use the bundled llama-server and little
 * memory is available. Call it before a checking tool opens, because it reads the settings then. They stay off
 * until the user checks "Use AI Suggestions" in a tool. Does nothing while the server is in use: then the user has
 * already chosen to use AI, and the loaded model takes up memory itself. Never throws.
 * @return {function} thunk that resolves to the available memory in bytes if AI was turned off, otherwise null
 */
export function disableAiOnLowMemory() {
  return async (dispatch, getState) => {
    try {
      const localServer = window.AiAPIs?.localServer;
      const projectSaveLocation = getProjectSaveLocation(getState());

      if (typeof localServer?.getMemoryStatus !== 'function' || !projectSaveLocation) {
        return null;
      }

      // the same file as getSettingsPath() in checking-tool-wrapper
      const settingsPath = path.join(projectSaveLocation, '../..', 'checking_settings.json');

      if (!fs.existsSync(settingsPath)) {
        return null; // AI suggestions are off until the user turns them on
      }

      const settings = fs.readJsonSync(settingsPath);
      // the tools use the local server when `llmUseLocalServer` was never saved
      const usesLocalAi = settings && settings.suggestionsEnabled !== false && settings.llmSuggestionsEnabled &&
        settings.llmUseLocalServer !== false;

      if (!usesLocalAi) {
        return null;
      }

      const memory = await localServer.getMemoryStatus();

      if (!memory || !memory.available || memory.inUse || !memory.low) {
        return null;
      }

      fs.outputJsonSync(settingsPath, { ...settings, llmSuggestionsEnabled: false }, { spaces: 2 });
      console.log('disableAiOnLowMemory() - turned AI suggestions off', memory);
      return memory.availableMemory;
    } catch (e) {
      console.warn('disableAiOnLowMemory() - could not check the memory', e);
      return null;
    }
  };
}

/**
 * Tells the user that disableAiOnLowMemory() turned AI suggestions off, and how to turn them on again. The warning
 * for starting the server with little memory isn't needed after this.
 * @param {number} availableMemory - bytes
 * @return {function} thunk
 */
export function showAiTurnedOff(availableMemory) {
  return (dispatch, getState) => {
    lowMemoryWarningShown = true;
    dispatch(openAlertDialog(getTranslate(getState())('updates.ai_turned_off_low_memory', { memory: formatBytes(availableMemory) })));
  };
}

/**
 * @param {string} heading
 * @param {string[]} lines - details, one per line
 * @return {JSX.Element} alert message (alerts don't show '\n' as line breaks)
 */
export function messageWithDetails(heading, lines) {
  return (
    <div>
      {heading}
      {lines.map((line, i) => (
        <React.Fragment key={i}>
          <br/>
          {line}
        </React.Fragment>
      ))}
    </div>
  );
}

/**
 * Checks the local AI models against the release (see electronite/modelUpdater.js).
 * Shows a "checking" alert while it runs, and an alert if everything is up to date or the check fails.
 * @param {function} onUpdates - called with the list of models to offer when there are updates
 * @param {function} onDone - called when there's nothing to show (up to date or failed)
 * @return {function} thunk
 */
export function checkForModelUpdates(onUpdates, onDone) {
  return async (dispatch, getState) => {
    const translate = getTranslate(getState());
    const modelsApi = getModelsApi();

    if (!modelsApi) {
      console.error('checkForModelUpdates() - the AI models API is not available');
      dispatch(openAlertDialog(translate('updates.failed_checking_for_model_updates')));
      onDone && onDone();
      return;
    }

    dispatch(openAlertDialog(translate('updates.checking_for_model_updates'), true));

    try {
      const { updates } = await modelsApi.checkForUpdates();

      if (updates && updates.length) {
        dispatch(closeAlertDialog());
        onUpdates(updates);
      } else {
        dispatch(openAlertDialog(translate('updates.models_up_to_date')));
        onDone && onDone();
      }
    } catch (e) {
      console.error('checkForModelUpdates() - error:', e);
      dispatch(openAlertDialog(messageWithDetails(
        translate('updates.failed_checking_for_model_updates'), [String(e && e.message || e)],
      )));
      onDone && onDone();
    }
  };
}

/**
 * Downloads the chosen models, showing progress (with a cancel button) in the alert dialog.
 * @param {Array<object>} models - from checkForModelUpdates()
 * @return {function} thunk
 */
export function downloadModelUpdates(models) {
  return async (dispatch, getState) => {
    const translate = getTranslate(getState());
    const modelsApi = getModelsApi();

    if (!modelsApi || !models || !models.length) {
      return;
    }

    let cancelled = false;

    const onCancel = () => {
      cancelled = true;
      modelsApi.cancelDownload();
      dispatch(openAlertDialog(translate('updates.models_download_canceled')));
    };

    const showProgress = (progress) => {
      if (cancelled) {
        return;
      }

      const percent = progress && progress.total ?
        Math.floor((progress.received * 100) / progress.total) : 0;
      const message = translate('updates.downloading_model', {
        name: progress ? progress.name : '',
        index: progress ? progress.index + 1 : 1,
        count: progress ? progress.count : models.length,
        percent,
        received: formatBytes(progress && progress.received),
        total: formatBytes(progress && progress.total),
      });
      const [heading, ...details] = message.split('\n');
      dispatch(openAlertDialog(messageWithDetails(heading, details), true, translate('buttons.cancel_button'), onCancel));
    };

    showProgress(null);

    try {
      const { errors = [] } = await modelsApi.download(models, showProgress);

      if (cancelled) {
        return;
      }

      if (errors.length) {
        const details = errors.map(error => `${error.name}: ${error.message}`);
        dispatch(openAlertDialog(messageWithDetails(translate('updates.models_unsuccessful_download'), details)));
      } else {
        dispatch(openAlertDialog(translate('updates.models_successful_download')));
      }
    } catch (e) {
      console.error('downloadModelUpdates() - error:', e);

      if (!cancelled) {
        dispatch(openAlertDialog(messageWithDetails(
          translate('updates.models_unsuccessful_download'), [String(e && e.message || e)],
        )));
      }
    }
  };
}
