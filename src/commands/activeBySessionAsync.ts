import * as terminalBrowserify from '@vscode-utility/terminal-browserify';
import * as vscode from 'vscode';
import { Configuration } from '../configuration/configuration';
import { constants } from '../utils/constants';
import { updateStatusBar } from '../utils/show-status-bar';
import { showErrorMessageWithDetail, showGenerateConfiguration, killAllTerminal } from '../utils/utils';
import { substituteVariablesDeep } from '../utils/variable-substitution';
import { resolveVscodeVariablesDeep } from '../utils/vscode-variable-resolver';
import { applyEnvironmentsToTerminals, getSessionEnvironmentNames } from '../utils/environment-merge';
import { applyGlobalJoinOperator } from '../utils/join-operator-merge';
import { resolveRelativeCwdDeep } from '../utils/scope-merge';
import { logLaunch } from '../utils/launch-log';
import { getExistingTerminalAction, launchTerminals, prepareExistingTerminals, waitForRestoredTerminals } from '../utils/existing-terminals';

// isStartup: run by activateOnStartup, when VS Code may still be restoring terminals.
export var activeBySessionAsync = async (configuration: Configuration, activeSession, isSaveActiveSession = false, forceKeepExistingTerminals = false, isStartup = false) => {
  try {
    if (!configuration) {
      return;
    }
    const isDefinedSessionFile = await configuration.isDefinedSessionFile();
    if (!isDefinedSessionFile) {
      await showGenerateConfiguration(configuration);
      return;
    }
    const config = await configuration.loadEffective();
    const { keepExistingTerminals = false, sessions, theme = "default", noClear = false, variable, environments = {}, activeEnvironment = "", joinOperator } = config;
    if (!sessions) {
      vscode.window.showWarningMessage(constants.notExistAnySessions);
      return;
    }
    if (!activeSession) {
      vscode.window.showWarningMessage(constants.selectSessionToActive.replace("{session}", `${activeSession}`));
      return;
    }
    const selectedSession = sessions[activeSession];
    if (!selectedSession || selectedSession.length <= 0) {
      vscode.window.showWarningMessage(constants.notExistAnySpitTerminal.replace("{session}", activeSession));
      return;
    }
    const sessionEnvironmentNames = getSessionEnvironmentNames(config, activeSession);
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
      vscode.window.showWarningMessage(constants.notExistAnySpitTerminalAfterFilter.replace("{session}", activeSession));
      return;
    }
    const { focusTerminal, getCwdPath } = terminalBrowserify.TerminalApi.instance();
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: "Terminal Organizer",
        cancellable: false
      },
      async (progress) => {
        const flatActivatedSession = activatedSession.flat();
        if (!keepExistingTerminals && !forceKeepExistingTerminals) {
          progress.report({ message: "Killing previous terminals..." });
          await killAllTerminal();
        }
        if (isStartup && getExistingTerminalAction(config) !== "duplicate") {
          progress.report({ message: "Waiting for the restored terminals..." });
          await waitForRestoredTerminals(flatActivatedSession, configuration.id, activeSession);
        }
        const reused = await prepareExistingTerminals(config, flatActivatedSession, configuration.id, activeSession);
        progress.report({ message: "Validating the configuration file..." });
        for (let i = 0; i < flatActivatedSession.length; i++) {
          const sessionItem = flatActivatedSession[i];
          // Notes for the Activity Bar only - not a terminal option.
          delete sessionItem.description;
          progress.report({ message: `Checking that "${sessionItem.cwd}" exists...` });
          const cwdPath = await getCwdPath(sessionItem.cwd);
          if (cwdPath) {
            sessionItem.cwdPath = cwdPath;
          }
        }
        await logLaunch({
          configuration,
          title: `session "${activeSession}"`,
          effectiveConfig: config,
          sessionEnvironmentNames,
          rawTerminals: enabledItems.flat(),
          resolvedTerminals: flatActivatedSession,
          reusedTerminals: new Set(reused.keys())
        });
        launchTerminals({
          session: activatedSession,
          scopeId: configuration.id,
          sessionId: activeSession,
          theme,
          noClear,
          reused,
          onCreate: (item) => progress.report({ message: `Initializing the terminal session for "${item.name}"...` })
        });
        focusTerminal(flatActivatedSession);
        updateStatusBar(activeSession, configuration.isMultiScope ? configuration.label : undefined);
        progress.report({ message: "Waiting for the terminal session to render completely..." });
        if (isSaveActiveSession) {
          await configuration.save({ active: activeSession });
        }
        return "Initialization of the terminal session completed!";
      }
    );
  } catch (error) {
    showErrorMessageWithDetail(constants.activeSessionFailed, error);
  }
};
