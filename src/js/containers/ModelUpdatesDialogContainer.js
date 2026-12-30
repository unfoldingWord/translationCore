import React from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
// actions
import { confirmOnlineAction } from '../actions/OnlineModeConfirmActions';
import {
  checkForModelUpdates,
  downloadModelUpdates,
  formatBytes,
  getHardwareInfo,
} from '../actions/ModelUpdatesActions';
// components
import ModelUpdateDialog from '../components/dialogComponents/ModelUpdateDialog';
import {
  findOptionalLargestModel, findRecommendedModel, hasTooLittleMemoryForAi,
} from '../helpers/modelRecommendationHelpers';

/**
 * When opened, checks the AI models in ~/translationCore/models against the release, and lists the missing or
 * changed ones so the user can pick which to download. If the model recommended for this computer is in the
 * list, it's the only one checked. Otherwise only the updates to models already installed are checked. On a
 * computer with a newer processor and more than 16 GB, it also mentions the 4B model, unchecked. With too little
 * memory for any model, it recommends against using them, but they can still be downloaded.
 *
 * @class
 *
 * @property {func} translate - the localization function
 * @property {func} onClose - callback when the dialog is closed
 * @property {func} [onFinished] - callback when everything is done: the dialog closed without a download, or the
 *   download started from it finished (or failed or was canceled)
 * @property {bool} open - controls whether the dialog is open or closed
 */
class ModelUpdatesDialogContainer extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      models: [], selectedModels: [], recommendation: null, optionalModel: null, lowMemory: null,
    };
    this._handleClose = this._handleClose.bind(this);
    this._handleDownload = this._handleDownload.bind(this);
    this._handleSelectAll = this._handleSelectAll.bind(this);
    this._handleModelSelection = this._handleModelSelection.bind(this);
  }

  componentDidUpdate(prevProps) {
    if (this.props.open && !prevProps.open) {
      const { confirmOnlineAction, checkForModelUpdates } = this.props;

      confirmOnlineAction(() => {
        checkForModelUpdates(
          (models) => this._showModels(models),
          this._handleClose,
        );
      }, this._handleClose);
    }
  }

  /**
   * Shows the models, with the one recommended for this computer checked.
   * @param {Array<object>} models - from checkForModelUpdates()
   * @return {Promise<void>}
   */
  async _showModels(models) {
    const hardware = await getHardwareInfo();
    const recommendation = findRecommendedModel(models, hardware);
    const optionalModel = findOptionalLargestModel(models, hardware);
    const selectedModels = recommendation ?
      [recommendation.model.name] :
      models.filter(model => model.local).map(model => model.name);

    const lowMemory = hasTooLittleMemoryForAi(hardware) ? hardware.totalMemory : null;

    this.setState({
      models, selectedModels, recommendation, optionalModel, lowMemory,
    });
  }

  componentDidCatch(error, info) {
    console.error(error, info);
  }

  /**
   * Clears the models and closes the dialog.
   */
  _close() {
    this.setState({
      models: [], selectedModels: [], recommendation: null, optionalModel: null, lowMemory: null,
    });
    this.props.onClose();
  }

  /**
   * Closes the dialog without downloading.
   */
  _handleClose() {
    this._close();
    this.props.onFinished && this.props.onFinished();
  }

  _handleSelectAll() {
    const { models, selectedModels } = this.state;
    const allChecked = selectedModels.length === models.length;
    this.setState({ selectedModels: allChecked ? [] : models.map(model => model.name) });
  }

  _handleModelSelection(name) {
    const { selectedModels } = this.state;

    this.setState({
      selectedModels: selectedModels.includes(name) ?
        selectedModels.filter(selected => selected !== name) :
        [...selectedModels, name],
    });
  }

  _handleDownload() {
    const { models, selectedModels } = this.state;
    const toDownload = models.filter(model => selectedModels.includes(model.name));
    this._close();
    Promise.resolve(this.props.downloadModelUpdates(toDownload))
      .catch(e => console.error('ModelUpdatesDialogContainer - error downloading models', e))
      .then(() => this.props.onFinished && this.props.onFinished());
  }

  render() {
    const { open, translate } = this.props;
    const {
      models, selectedModels, recommendation, optionalModel, lowMemory,
    } = this.state;

    if (!models.length) {
      return <div/>;
    }

    return (
      <ModelUpdateDialog
        open={open}
        models={models}
        translate={translate}
        selectedModels={selectedModels}
        recommendation={recommendation}
        optionalModel={optionalModel}
        lowMemory={lowMemory}
        onModelSelection={this._handleModelSelection}
        onSelectAll={this._handleSelectAll}
        onDownload={this._handleDownload}
        onClose={this._handleClose}
        formatBytes={formatBytes}
      />
    );
  }
}

ModelUpdatesDialogContainer.propTypes = {
  translate: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
  onFinished: PropTypes.func,
  open: PropTypes.bool.isRequired,
  confirmOnlineAction: PropTypes.func.isRequired,
  checkForModelUpdates: PropTypes.func.isRequired,
  downloadModelUpdates: PropTypes.func.isRequired,
};

const mapDispatchToProps = {
  confirmOnlineAction,
  checkForModelUpdates,
  downloadModelUpdates,
};

// for tests, under another name so importing the default as ModelUpdatesDialogContainer isn't flagged
// (import/no-named-as-default, an error in CI builds)
export { ModelUpdatesDialogContainer as UnconnectedModelUpdatesDialogContainer };

export default connect(null, mapDispatchToProps)(ModelUpdatesDialogContainer);
