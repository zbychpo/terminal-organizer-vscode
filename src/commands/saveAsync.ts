import * as terminalBrowserify from '@vscode-utility/terminal-browserify';
import * as vscode from 'vscode';
import { Configuration } from '../configuration/configuration';
import { constants } from '../utils/constants';
import { substituteVariablesDeep } from '../utils/variable-substitution';
import { resolveVscodeVariablesDeep } from '../utils/vscode-variable-resolver';
import { showErrorMessageWithDetail, showTextDocument, getSessionQuickPickItems } from '../utils/utils';

var chooseSessionName2 = async (config) => {
  if (!config.sessions) {
    config.sessions = { default: [] };
  }
  const sessionsWithDescription = getSessionQuickPickItems(config.sessions);
  sessionsWithDescription.forEach((sessionItem) => {
    sessionItem.detail = `Overwrites scripts to session ${sessionItem.label}`;
  });
  const addNewSession: vscode.QuickPickItem = {
    label: "Add new session...",
    detail: "Create new session, and save scripts to it.",
    alwaysShow: true
  };
  const quickPickItem = await vscode.window.showQuickPick([addNewSession, ...sessionsWithDescription], {
    title: "Select the session you want to override or add new session",
    placeHolder: "Session name...",
    ignoreFocusOut: true
  });
  if (!quickPickItem) {
    return undefined;
  }
  let sessionName = quickPickItem.label;
  if (sessionName === addNewSession.label) {
    const sessionNameInput = await vscode.window.showInputBox({
      title: "Please enter the session name.",
      placeHolder: "e.g. build, migrate, start, deploy",
      ignoreFocusOut: true,
      validateInput: (value) => {
        if (!value) {
          return "The session name cannot be null or empty.";
        }
        if (sessionsWithDescription.some((s) => s.label === value)) {
          return "The session name already exists.";
        }
        return "";
      }
    });
    return sessionNameInput ? sessionNameInput : undefined;
  }
  return sessionName;
};
// VS Code only tells an open terminal's name, color, icon and cwd - never its
// commands. So a terminal the overwritten session already has (same name) keeps
// its whole definition; the open terminals only decide which ones are in the
// session, their order and their split groups. "removed" are the session's
// terminals that aren't open.
export var mergeSavedSession = (openSession: any[], existingSession: any[] = [], getName = (terminal) => terminal?.name) => {
  const remaining = existingSession.flat();
  const merge = (terminal) => {
    const index = remaining.findIndex((existing) => existing?.name && getName(existing) === terminal.name);
    return index < 0 ? terminal : remaining.splice(index, 1)[0];
  };
  const session = openSession.map((item) => (Array.isArray(item) ? item.map(merge) : merge(item)));
  return { session, removed: remaining };
};
export var saveAsync = async (target?) => {
  try {
    const configuration = await Configuration.resolve(target);
    if (!configuration) {
      return;
    }
    const isDefinedSessionFile = await configuration.isDefinedSessionFile();
    if (!isDefinedSessionFile) {
      vscode.window.showWarningMessage(constants.notExistConfiguration);
      return;
    }
    const config = await configuration.load();
    if (!config) {
      vscode.window.showWarningMessage(constants.notExistConfiguration);
      return;
    }
    let sessionName = await chooseSessionName2(config);
    if (!sessionName) {
      return;
    }
    const existingSession = config.sessions?.[sessionName] || [];
    const { variable } = await configuration.loadEffective();
    const { folderPath } = configuration;
    const { session, removed } = mergeSavedSession(
      terminalBrowserify.TerminalApi.instance().getCurrentTerminals(),
      existingSession,
      ({ name }) => substituteVariablesDeep(resolveVscodeVariablesDeep(name, folderPath), resolveVscodeVariablesDeep(variable, folderPath))
    );
    if (existingSession.length > 0) {
      const detail = [constants.overwriteSessionDetail];
      if (removed.length > 0) {
        detail.push(constants.overwriteSessionRemoved.replace("{terminals}", () => removed.map((t) => t?.name || "(empty)").join(", ")));
      }
      const selection = await vscode.window.showWarningMessage(
        constants.overwriteSessionTitle.replace("{session}", () => sessionName),
        { modal: true, detail: detail.join("\n\n") },
        constants.overwriteButton
      );
      if (selection !== constants.overwriteButton) {
        return;
      }
    }
    if (!config.sessions) {
      config.sessions = {
        default: []
      };
    }
    const newestSessions = { ...config.sessions, ...{ [sessionName]: session } };
    await configuration.save({ sessions: newestSessions });
    vscode.window.showInformationMessage(constants.saveSessionSuccess, constants.viewConfigurationButton).then((selection) => {
      if (selection === constants.viewConfigurationButton) {
        showTextDocument(configuration.sessionFilePath);
      }
    });
  } catch (error) {
    showErrorMessageWithDetail(constants.saveSessionFailed, error);
  }
};
