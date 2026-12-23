import * as vscode from 'vscode';
import { activeByTerminalAsync } from './activeByTerminalAsync';
import { Configuration } from '../configuration/configuration';
import { constants } from '../utils/constants';
import { findTerminal } from '../utils/find-terminal-in-config';
import { getResolvedCommandLine } from '../utils/terminal-commands';
import { showErrorMessageWithDetail } from '../utils/utils';

// Read from the configuration, not from the tree item's description: that one
// is only a preview (unresolved, and empty when commands are hidden).
var getCommandLine = async (terminalTreeItem): Promise<string | undefined> => {
  const { sessionId, terminalArrayIndex, label } = terminalTreeItem || {};
  const configuration = await Configuration.resolve(terminalTreeItem);
  if (!configuration) {
    return undefined;
  }
  let terminal = await findTerminal(configuration, sessionId, terminalArrayIndex, label);
  if (!terminal) {
    // A terminal without a name is shown as "(empty)".
    const item = await findTerminal(configuration, sessionId, terminalArrayIndex, undefined);
    terminal = [item].flat().find((t) => t && !t.name);
  }
  const commandLine = terminal ? getResolvedCommandLine(terminal, await configuration.loadEffective(), configuration.folderPath) : "";
  if (!commandLine) {
    vscode.window.showWarningMessage(constants.terminalHasNoCommands);
    return undefined;
  }
  return commandLine;
};

export var sendToCurrentTerminalActivityAsync = async (terminalTreeItem) => {
  try {
    const { activeTerminal } = vscode.window;
    if (!activeTerminal) {
      const { sessionId, terminalArrayIndex, label } = terminalTreeItem;
      await activeByTerminalAsync(await Configuration.resolve(terminalTreeItem), sessionId, terminalArrayIndex, label);
      return;
    }
    const commandLine = await getCommandLine(terminalTreeItem);
    if (commandLine) {
      activeTerminal.sendText(commandLine, false);
    }
  } catch (error) {
    showErrorMessageWithDetail(constants.sendCommandFailed, error);
  }
};

export var copyCommandActivityAsync = async (terminalTreeItem) => {
  try {
    const commandLine = await getCommandLine(terminalTreeItem);
    if (commandLine) {
      await vscode.env.clipboard.writeText(commandLine);
    }
  } catch (error) {
    showErrorMessageWithDetail(constants.copyCommandFailed, error);
  }
};
