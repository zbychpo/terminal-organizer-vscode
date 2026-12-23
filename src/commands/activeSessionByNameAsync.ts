import * as vscode from 'vscode';
import { activeAsync } from './activeAsync';
import { activeBySessionAsync } from './activeBySessionAsync';
import { Configuration } from '../configuration/configuration';
import { constants } from '../utils/constants';
import { getScopesToSearch } from './runTerminalByNameAsync';
import { showErrorMessageWithDetail } from '../utils/utils';

// args: { session?, project?, keepExistingTerminals? } - e.g. from a keybinding.
// Without a session it's the same as Active Session (a picker).
export var activeSessionByNameAsync = async (args?) => {
  try {
    const { session, project, keepExistingTerminals = false } = args || {};
    const scopes = getScopesToSearch(project);
    if (!session) {
      await activeAsync(scopes.length === 1 ? { scopeId: scopes[0].id } : undefined);
      return;
    }
    const matches: Configuration[] = [];
    for (const configuration of scopes) {
      if ((await configuration.isDefinedSessionFile()) && Object.prototype.hasOwnProperty.call((await configuration.load())?.sessions || {}, session)) {
        matches.push(configuration);
      }
    }
    if (matches.length === 0) {
      vscode.window.showWarningMessage(constants.sessionNotFound.replace("{session}", () => session));
      return;
    }
    let configuration: Configuration | undefined = matches[0];
    if (matches.length > 1) {
      const picked = await vscode.window.showQuickPick(
        matches.map((match) => ({ label: match.label, detail: match.sessionFilePath, configuration: match })),
        { title: constants.selectSessionActiveTitle, placeHolder: constants.selectSessionActivePlaceHolder, ignoreFocusOut: true }
      );
      configuration = picked?.configuration;
    }
    if (configuration) {
      await activeBySessionAsync(configuration, session, true, keepExistingTerminals === true);
    }
  } catch (error) {
    showErrorMessageWithDetail(constants.activeSessionFailed, error);
  }
};
