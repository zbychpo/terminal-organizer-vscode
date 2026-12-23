import * as vscode from 'vscode';
import { activeBySessionAsync } from './activeBySessionAsync';
import { Configuration } from '../configuration/configuration';
import { constants } from '../utils/constants';
import { closeTerminals, findOpenTerminals, resolveTerminalName } from '../utils/existing-terminals';
import { showErrorMessageWithDetail } from '../utils/utils';

// The open terminals of a session tree item, or of a terminal one.
var findItemTerminals = async (configuration: Configuration, treeItem, isSession: boolean) => {
  const { sessionId, label } = treeItem;
  const { sessions, variable } = await configuration.loadEffective();
  const names = isSession ? (sessions?.[sessionId] || []).flat().map((t) => t?.name) : [label];
  return findOpenTerminals({
    scopeId: configuration.id,
    sessionId,
    names: names.map((name) => resolveTerminalName(name, variable, configuration.folderPath)),
    isWholeSession: isSession
  });
};

export var closeSessionActivityAsync = async (sessionTreeItem) => {
  try {
    const configuration = await Configuration.resolve(sessionTreeItem);
    if (!configuration) {
      return;
    }
    const terminals = await findItemTerminals(configuration, sessionTreeItem, true);
    if (terminals.length <= 0) {
      vscode.window.showInformationMessage(constants.sessionNotRunning.replace("{session}", () => sessionTreeItem.sessionId));
      return;
    }
    await closeTerminals(terminals);
  } catch (error) {
    showErrorMessageWithDetail(constants.closeSessionFailed, error);
  }
};

// Closes only this session's terminals and launches it again. Other terminals
// are kept, whatever keepExistingTerminals says.
export var restartSessionActivityAsync = async (sessionTreeItem) => {
  try {
    const configuration = await Configuration.resolve(sessionTreeItem);
    if (!configuration) {
      return;
    }
    await closeTerminals(await findItemTerminals(configuration, sessionTreeItem, true));
    await activeBySessionAsync(configuration, sessionTreeItem.sessionId, false, true);
  } catch (error) {
    showErrorMessageWithDetail(constants.restartSessionFailed, error);
  }
};

export var showTerminalActivityAsync = async (terminalTreeItem) => {
  try {
    const configuration = await Configuration.resolve(terminalTreeItem);
    if (!configuration) {
      return;
    }
    const [terminal] = await findItemTerminals(configuration, terminalTreeItem, false);
    if (!terminal) {
      vscode.window.showInformationMessage(constants.terminalNotRunning.replace("{terminal}", () => terminalTreeItem.label));
      return;
    }
    terminal.show();
  } catch (error) {
    showErrorMessageWithDetail(constants.showTerminalFailed, error);
  }
};

export var closeTerminalActivityAsync = async (terminalTreeItem) => {
  try {
    const configuration = await Configuration.resolve(terminalTreeItem);
    if (!configuration) {
      return;
    }
    const terminals = await findItemTerminals(configuration, terminalTreeItem, false);
    if (terminals.length <= 0) {
      vscode.window.showInformationMessage(constants.terminalNotRunning.replace("{terminal}", () => terminalTreeItem.label));
      return;
    }
    await closeTerminals(terminals);
  } catch (error) {
    showErrorMessageWithDetail(constants.closeTerminalFailed, error);
  }
};
