import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { showPopover } from '../actions/PopoverActions';
import { setToolSettings } from '../actions/SettingsActions';
import { openIgnorableAlert } from '../actions/AlertActions';
import {
  loadLexiconEntry,
  updateTargetVerse,
  loadResourceArticle,
  makeSureBiblesLoadedForTool,
} from '../actions/ResourcesActions';
import {
  getSelectedToolApi,
  getSelectedToolContainer,
  getProjectSaveLocation,
  getSourceBook,
  getSupportingToolApis,
  getTargetBook,
  getUsername,
  getProjects,
  getToolGatewayLanguage,
  getCurrentToolName,
  getProjectBookId,
  getToolGlOwner,
} from '../selectors';
import ProjectAPI from '../helpers/ProjectAPI';
import CoreAPI from '../helpers/CoreAPI';
import { promptForInvalidCheckFeedback } from '../helpers/FeedbackHelpers';
import complexScriptFonts from '../common/complexScriptFonts';
import { addObjectPropertyToManifest } from '../actions/ProjectDetailsActions';
import { getOriginalLangOwner } from '../helpers/ResourcesHelpers';
import { DEFAULT_ORIG_LANG_OWNER } from '../common/constants';
import * as LangHelpers from '../helpers/LanguageHelpers';
import ConnectedModelUpdatesDialog from './ModelUpdatesDialogContainer';

const styles = {
  container: {
    display: 'flex', flex: 'auto', height: 'calc(100vh - 30px)',
  },
  innerDiv: { flex: 'auto', display: 'flex' },
};

class ToolContainer extends Component {
  constructor(props) {
    super(props);
    this.makeToolProps = this.makeToolProps.bind(this);
    this.legacyToolsReducer = this.legacyToolsReducer.bind(this);
    this.showModelUpdates = this.showModelUpdates.bind(this);
    this.handleModelUpdatesClosed = this.handleModelUpdatesClosed.bind(this);
    this.handleModelUpdatesFinished = this.handleModelUpdatesFinished.bind(this);
    this.state = { modelUpdatesOpen: false };
    // resolves the promise from showModelUpdates() once the model updates dialog (and any download) is done
    this.resolveModelUpdates = null;
  }

  componentWillUnmount() {
    this.handleModelUpdatesFinished();
  }

  /**
   * Opens the dialog for downloading AI models for the local AI server (the same as Actions / Check for model
   * updates), for tools that need models.
   * @return {Promise<void>} resolves when the dialog is closed and any download started from it has finished
   */
  showModelUpdates() {
    this.handleModelUpdatesFinished(); // a request still waiting is done

    return new Promise(resolve => {
      this.resolveModelUpdates = resolve;
      this.setState({ modelUpdatesOpen: true });
    });
  }

  handleModelUpdatesClosed() {
    this.setState({ modelUpdatesOpen: false });
  }

  handleModelUpdatesFinished() {
    const resolve = this.resolveModelUpdates;
    this.resolveModelUpdates = null;
    resolve && resolve();
  }

  UNSAFE_componentWillReceiveProps(nextProps) {
    const { toolApi, supportingToolApis } = nextProps;

    // update api props
    const toolProps = this.makeToolProps(nextProps);

    for (const key of Object.keys(supportingToolApis)) {
      supportingToolApis[key].triggerWillReceiveProps(toolProps);
    }

    if (toolApi) {
      const activeToolProps = {
        ...toolProps,
        tools: supportingToolApis,
      };
      toolApi.triggerWillReceiveProps(activeToolProps);
    }
  }

  /**
   * Builds the tC api for use in the tool
   * @param {object} [nextProps] - the component props. If empty the current props will be used.
   * @return {object}
   */
  makeToolProps(nextProps = undefined) {
    if (!nextProps) {
      nextProps = this.props;
    }

    const {
      bookId,
      coreApi,
      username,
      projects,
      projectApi,
      sourceBook,
      targetBook,
      currentToolName,
      gatewayLanguageCode,
      gatewayLanguageOwner,
      currentLanguage: { code },
    } = nextProps;

    const gl = LangHelpers.getLanguageByCode(gatewayLanguageCode);
    const gatewayLanguageDirection = gl.ltr ? 'ltr' : 'rtl';

    return {
      // project api
      project: projectApi,

      // flattened project api methods that may be deprecated in the future.
      readProjectDataDir: projectApi.readDataDir,
      readProjectDataDirSync: projectApi.readDataDirSync,
      writeProjectData: projectApi.writeDataFile,
      writeProjectDataSync: projectApi.writeDataFileSync,
      readProjectData: projectApi.readDataFile,
      readProjectDataSync: projectApi.readDataFileSync,
      projectDataPathExists: projectApi.dataPathExists,
      projectDataPathExistsSync: projectApi.dataPathExistsSync,
      deleteProjectFile: projectApi.deleteDataFile,

      // tC api
      showAlert: coreApi.showAlert,
      showDialog: coreApi.showDialog,
      showLoading: coreApi.showLoading,
      closeLoading: coreApi.closeLoading,
      showIgnorableAlert: coreApi.showIgnorableAlert,
      closeAlert: coreApi.closeAlert,
      showModelUpdates: this.showModelUpdates,
      appLanguage: code,
      projects,
      username,
      gatewayLanguageCode,
      gatewayLanguageDirection,
      gatewayLanguageOwner,

      // project data
      bookId,
      targetBook,
      sourceBook,
      currentToolName,
      toolName: currentToolName,
      complexScriptFonts,

      // deprecated props
      showIgnorableDialog: (...args) => {
        console.warn('DEPRECATED: showIgnorableDialog is deprecated. Use showIgnorableAlert instead');
        return coreApi.showIgnorableAlert(...args);
      },
    };
  }

  /**
   * Builds a legacy tool reducer for tW.
   * This is a temporary hack
   */
  legacyToolsReducer() {
    const { currentToolName, supportingToolApis } = this.props;
    return {
      currentToolName,
      apis: supportingToolApis,
    };
  }

  render() {
    const {
      Tool,
      translate,
      supportingToolApis,
    } = this.props;

    const props = { ...this.props };

    delete props.translate;
    delete props.openIgnorableAlert;
    delete props.coreApi;

    const activeToolProps = {
      ...this.makeToolProps(),
      tools: supportingToolApis,
    };

    return (
      <div style={styles.container}>
        <div style={styles.innerDiv}>
          <Tool
            {...props}
            {...activeToolProps}
          />
        </div>
        <ConnectedModelUpdatesDialog
          open={this.state.modelUpdatesOpen}
          translate={translate}
          onClose={this.handleModelUpdatesClosed}
          onFinished={this.handleModelUpdatesFinished}
        />
      </div>
    );
  }
}

ToolContainer.propTypes = {
  Tool: PropTypes.any,
  toolApi: PropTypes.any,
  targetBook: PropTypes.object,
  sourceBook: PropTypes.object,
  projects: PropTypes.array.isRequired,
  translate: PropTypes.func.isRequired,
  currentLanguage: PropTypes.object.isRequired,
  openIgnorableAlert: PropTypes.func.isRequired,
  currentToolName: PropTypes.string.isRequired,
  supportingToolApis: PropTypes.object.isRequired,
  projectSaveLocation: PropTypes.string.isRequired,
};

ToolContainer.contextTypes = { store: PropTypes.any };

const mapStateToProps = state => {
  const projectPath = getProjectSaveLocation(state);
  const currentToolName = getCurrentToolName(state);
  const bookId = getProjectBookId(state);
  const gatewayLanguageCode = getToolGatewayLanguage(state, currentToolName);
  const gatewayLanguageOwner = getToolGlOwner(state, currentToolName);
  const originalLanguageOwner = getOriginalLangOwner(gatewayLanguageOwner);
  let sourceBook = getSourceBook(state, originalLanguageOwner);

  if (!sourceBook) {
    sourceBook = getSourceBook(state, DEFAULT_ORIG_LANG_OWNER);
  }

  return {
    bookId,
    currentToolName,
    gatewayLanguageCode,
    gatewayLanguageOwner,
    projects: getProjects(state).map(p => new ProjectAPI(p.projectSaveLocation)),
    projectApi: new ProjectAPI(projectPath),
    Tool: getSelectedToolContainer(state),
    supportingToolApis: getSupportingToolApis(state),
    toolApi: getSelectedToolApi(state),
    targetBook: getTargetBook(state),
    sourceBook,
    projectSaveLocation: projectPath,
    username: getUsername(state),
    loginReducer: state.loginReducer,
    settingsReducer: state.settingsReducer,
    resourcesReducer: state.resourcesReducer,
    projectDetailsReducer: state.projectDetailsReducer,
  };
};

const mapDispatchToProps = (dispatch) => ({
  coreApi: new CoreAPI(dispatch),
  openIgnorableAlert: (id, message, ignorable) => {
    dispatch(openIgnorableAlert(id, message, ignorable));
  },
  makeSureBiblesLoadedForTool: (contextId) => {
    dispatch(makeSureBiblesLoadedForTool(contextId));
  },
  loadResourceArticle(resourceType, articleId, languageId, category, async, ownerStr) {
    dispatch(loadResourceArticle(resourceType, articleId, languageId, category, async, ownerStr));
  },
  updateTargetVerse(chapter, verse, text) {
    dispatch(updateTargetVerse(chapter, verse, text));
  },
  setToolSettings(NAMESPACE, settingsPropertyName, toolSettingsData) {
    dispatch(setToolSettings(NAMESPACE, settingsPropertyName, toolSettingsData));
  },
  showPopover(title, bodyText, positionCoord) {
    dispatch(showPopover(title, bodyText, positionCoord));
  },
  onInvalidCheck(contextId, selectedGL, moveToNext, changeToNextContextId) {
    dispatch(promptForInvalidCheckFeedback(contextId, selectedGL, moveToNext, changeToNextContextId));
  },
  loadLexiconEntry(lexiconId, entryId) {
    dispatch(loadLexiconEntry(lexiconId, entryId));
  },
  addObjectPropertyToManifest(propertyName, value) {
    dispatch(addObjectPropertyToManifest(propertyName, value));
  },
});

export default connect(
  mapStateToProps,
  mapDispatchToProps,
)(ToolContainer);
