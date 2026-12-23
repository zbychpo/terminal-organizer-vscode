import * as terminalBrowserify from '@vscode-utility/terminal-browserify';
import * as vscode from 'vscode';
import { Configuration } from '../configuration/configuration';
import { constants } from '../utils/constants';
import { updateStatusBar } from '../utils/show-status-bar';
import { showErrorMessageWithDetail, getSessionQuickPickItems, showGenerateConfiguration, killAllTerminal } from '../utils/utils';
import { substituteVariablesDeep } from '../utils/variable-substitution';
import { resolveVscodeVariablesDeep } from '../utils/vscode-variable-resolver';
import { applyEnvironmentsToTerminals, getSessionEnvironmentNames } from '../utils/environment-merge';
import { applyGlobalJoinOperator } from '../utils/join-operator-merge';
import { resolveRelativeCwdDeep } from '../utils/scope-merge';
import { logLaunch } from '../utils/launch-log';
import { launchTerminals, prepareExistingTerminals } from '../utils/existing-terminals';

// target: the folder Uri when run from the Explorer's context menu (also used
// as the fallback cwd), a scope tree item, or undefined.
export var activeAsync = async (target?) => {
  try {
    const configuration = await Configuration.resolve(target, { title: constants.selectSessionActiveTitle });
    if (!configuration) {
      return;
    }
    const workspacePath = target instanceof vscode.Uri ? target.fsPath : configuration.ownsDefaultCwd ? configuration.folderPath : undefined;
    const isDefinedSessionFile = await configuration.isDefinedSessionFile();
    if (!isDefinedSessionFile) {
      await showGenerateConfiguration(configuration);
      return;
    }
    const config = await configuration.loadEffective();
    const { keepExistingTerminals = false, sessions, theme = "default", noClear = false, active = "", variable, environments = {}, activeEnvironment = "", joinOperator } = config;
    if (!sessions) {
      vscode.window.showWarningMessage(constants.notExistAnySessions);
      return;
    }
    const sessionsWithDescription = getSessionQuickPickItems(sessions);
    const size = sessionsWithDescription?.length || 0;
    // The only session is used even when "active" names another one.
    let selectedSessionKey = size === 1 ? sessionsWithDescription[0].label : active;
    if (size > 1) {
      const quickPickItem = await vscode.window.showQuickPick(sessionsWithDescription, {
        title: constants.selectSessionActiveTitle,
        placeHolder: constants.selectSessionActivePlaceHolder,
        canPickMany: false,
        ignoreFocusOut: true
      });
      if (!quickPickItem) {
        return;
      }
      selectedSessionKey = quickPickItem.label;
    }
    if (!selectedSessionKey) {
      vscode.window.showWarningMessage(constants.selectSessionToActive.replace("{session}", selectedSessionKey));
      return;
    }
    const selectedSession = sessions[selectedSessionKey];
    if (!selectedSession || selectedSession.length <= 0) {
      vscode.window.showWarningMessage(constants.notExistAnySpitTerminal.replace("{session}", selectedSessionKey));
      return;
    }
    const sessionEnvironmentNames = getSessionEnvironmentNames(config, selectedSessionKey);
    const enabledItems = selectedSession.map((sessionItem) => {
      if (Array.isArray(sessionItem)) {
        const filtered = sessionItem.filter((i) => !i.disabled);
        return filtered.length <= 0 ? undefined : filtered;
      } else {
        return sessionItem.disabled ? undefined : sessionItem;
      }
    }).filter(Boolean);
    const activatedSession = resolveRelativeCwdDeep(substituteVariablesDeep(
      resolveVscodeVariablesDeep(
        applyEnvironmentsToTerminals(
          applyGlobalJoinOperator(
            enabledItems,
            joinOperator
          ),
          environments,
          activeEnvironment,
          sessionEnvironmentNames
        ),
        configuration.folderPath
      ),
      resolveVscodeVariablesDeep(variable, configuration.folderPath)
    ), configuration.folderPath, configuration.ownsDefaultCwd);
    if (!activatedSession || activatedSession.length <= 0) {
      vscode.window.showWarningMessage(constants.notExistAnySpitTerminalAfterFilter.replace("{session}", selectedSessionKey));
      return;
    }
    const { focusTerminal, getCwdPath } = terminalBrowserify.TerminalApi.instance();
    vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: "Terminal Organizer",
        cancellable: false
      },
      async (progress) => {
        if (!keepExistingTerminals) {
          progress.report({ message: "Killing previous terminals..." });
          await killAllTerminal();
        }
        const flatActivatedSession = activatedSession.flat();
        const reused = await prepareExistingTerminals(config, flatActivatedSession, configuration.id, selectedSessionKey);
        progress.report({ message: "Validating the configuration file..." });
        const cwdFallbacks = new Set<number>();
        for (let i = 0; i < flatActivatedSession.length; i++) {
          const sessionItem = flatActivatedSession[i];
          // Notes for the Activity Bar only - not a terminal option.
          delete sessionItem.description;
          progress.report({ message: `Checking that "${sessionItem.cwd}" exists...` });
          const cwdPath = await getCwdPath(sessionItem.cwd);
          if (cwdPath) {
            sessionItem.cwdPath = cwdPath;
          } else {
            if (sessionItem.cwd) {
              cwdFallbacks.add(i);
            }
            sessionItem.cwd = workspacePath;
            sessionItem.cwdPath = workspacePath;
          }
        }
        await logLaunch({
          configuration,
          title: `session "${selectedSessionKey}"`,
          effectiveConfig: config,
          sessionEnvironmentNames,
          rawTerminals: enabledItems.flat(),
          resolvedTerminals: flatActivatedSession,
          reusedTerminals: new Set(reused.keys()),
          cwdFallbacks,
          fallbackCwd: workspacePath
        });
        launchTerminals({
          session: activatedSession,
          scopeId: configuration.id,
          sessionId: selectedSessionKey,
          theme,
          noClear,
          reused,
          onCreate: (item) => progress.report({ message: `Initializing the terminal session for "${item.name}"...` })
        });
        focusTerminal(flatActivatedSession);
        updateStatusBar(selectedSessionKey, configuration.isMultiScope ? configuration.label : undefined);
        progress.report({ message: "Waiting for the terminal session to render completely..." });
        await configuration.save({ active: selectedSessionKey });
        return "Initialization of the terminal session completed!";
      }
    );
  } catch (error) {
    showErrorMessageWithDetail(constants.activeSessionFailed, error);
  }
};
