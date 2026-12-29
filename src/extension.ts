import * as vscode from 'vscode';
import { abortAllAsync } from './commands/abortAllAsync';
import { activeAsync } from './commands/activeAsync';
import { activeBySessionAsync } from './commands/activeBySessionAsync';
import { activeSessionByNameAsync } from './commands/activeSessionByNameAsync';
import { onDidChangeCommandStatus, trackCommandStatus } from './utils/command-status';
import { keepEditorTerminalNames } from './utils/editor-terminal-names';
import { onDidRestoreTerminalOwner, trackTerminalOwners } from './utils/terminal-owners';
import { activeByTerminalAsync } from './commands/activeByTerminalAsync';
import { activeMultipleSessionsAsync } from './commands/activeMultipleSessionsAsync';
import { addSessionAsync } from './commands/addSessionAsync';
import { addTerminalActivityAsync } from './commands/addTerminalActivityAsync';
import { addVariableAsync } from './commands/addVariableAsync';
import { addEnvironmentAsync } from './commands/addEnvironmentAsync';
import { addEnvironmentVariableAsync } from './commands/addEnvironmentVariableAsync';
import { changeMultiRootModeAsync } from './commands/changeMultiRootModeAsync';
import { searchNestedProjectsAsync } from './commands/searchNestedProjectsAsync';
import { clearAllAsync } from './commands/clearAllAsync';
import { showLog } from './utils/launch-log';
import { setEditTextStorageUri } from './utils/edit-text-in-editor';
import { addGlobalVariableAsync } from './commands/addGlobalVariableAsync';
import { editGlobalVariableAsync } from './commands/editGlobalVariableAsync';
import { removeGlobalVariableAsync } from './commands/removeGlobalVariableAsync';
import { editConfigAsync } from './commands/editConfigAsync';
import { editVariableAsync } from './commands/editVariableAsync';
import { editEnvironmentVariableAsync } from './commands/editEnvironmentVariableAsync';
import { editEnvironmentInheritanceAsync } from './commands/editEnvironmentInheritanceAsync';
import { assignSessionEnvironmentsActivityAsync, assignTerminalEnvironmentsActivityAsync } from './commands/assignEnvironmentsActivityAsync';
import { showItemMenuActivityAsync } from './commands/showItemMenuActivityAsync';
import { editTerminalActivityAsync } from './commands/editTerminalActivityAsync';
import { generateAsync } from './commands/generateAsync';
import { importAsync } from './commands/importAsync';
import { importVariablesAsync } from './commands/importVariablesAsync';
import { killAllAsync } from './commands/killAllAsync';
import { migrateAsync } from './commands/migrateAsync';
import { moveSessionActivityAsync } from './commands/moveSessionActivityAsync';
import { moveTerminalActivityAsync } from './commands/moveTerminalActivityAsync';
import { moveTerminalGroupActivityAsync } from './commands/moveTerminalGroupActivityAsync';
import { navigateAsync } from './commands/navigateAsync';
import { openAsync } from './commands/openAsync';
import { removeAsync } from './commands/removeAsync';
import { duplicateSessionActivityAsync } from './commands/duplicateSessionActivityAsync';
import { duplicateEnvironmentActivityAsync } from './commands/duplicateEnvironmentActivityAsync';
import { duplicateTerminalActivityAsync } from './commands/duplicateTerminalActivityAsync';
import { removeSessionActivityAsync } from './commands/removeSessionActivityAsync';
import { removeTerminalActivityAsync } from './commands/removeTerminalActivityAsync';
import { removeTerminalGroupActivityAsync } from './commands/removeTerminalGroupActivityAsync';
import { removeVariableAsync } from './commands/removeVariableAsync';
import { removeEnvironmentAsync } from './commands/removeEnvironmentAsync';
import { removeEnvironmentVariableAsync } from './commands/removeEnvironmentVariableAsync';
import { setActiveEnvironmentAsync } from './commands/setActiveEnvironmentAsync';
import { closeSessionActivityAsync, closeTerminalActivityAsync, restartSessionActivityAsync, showTerminalActivityAsync } from './commands/runningTerminalsActivityAsync';
import { copyCommandActivityAsync, sendToCurrentTerminalActivityAsync } from './commands/terminalCommandActivityAsync';
import { toggleEnvironmentVariableMaskAsync } from './commands/toggleEnvironmentVariableMaskAsync';
import { runTerminalByNameAsync } from './commands/runTerminalByNameAsync';
import { saveAsync } from './commands/saveAsync';
import { Configuration } from './configuration/configuration';
import { registerSchemaProvider, schemaUri } from './configuration/schemaProvider';
import { TreeDragAndDropController } from './explorer/drag-and-drop';
import { TreeProvider } from './explorer/tree-provider';
import { extCommands, ACTIVITY_VIEW_ID, sysCommands, constants } from './utils/constants';

export async function activate(context: vscode.ExtensionContext) {
  setEditTextStorageUri(context.globalStorageUri);
  context.subscriptions.push(trackTerminalOwners(context.workspaceState), keepEditorTerminalNames());
  await Configuration.initialize();
  registerSchemaProvider(context);
  context.subscriptions.push(
    // Generate the configuration
    vscode.commands.registerCommand(extCommands.generate, async (...args) => {
      await generateAsync(args?.[0]);
    }),
    // Open terminal session
    vscode.commands.registerCommand(extCommands.open, async (...args) => {
      await openAsync(args?.[0]);
    }),
    // Active terminal session
    vscode.commands.registerCommand(extCommands.active, async (...args) => {
      await activeAsync(args?.[0]);
    }),
    // Save terminal session
    vscode.commands.registerCommand(extCommands.save, async (...args) => {
      await saveAsync(args?.[0]);
    }),
    // Remove terminal session
    vscode.commands.registerCommand(extCommands.remove, async (...args) => {
      await removeAsync(args?.[0]);
    }),
    // Migrate terminal session
    vscode.commands.registerCommand(extCommands.migrate, async (...args) => {
      await migrateAsync(args?.[0]);
    }),
    // Clear all terminals
    vscode.commands.registerCommand(extCommands.clearAll, async () => {
      await clearAllAsync();
    }),
    // Abort all terminals
    vscode.commands.registerCommand(extCommands.abortAll, async () => {
      await abortAllAsync();
    }),
    // Kill all terminals
    vscode.commands.registerCommand(extCommands.killAll, async () => {
      await killAllAsync();
    }),
    // Run terminal by name
    vscode.commands.registerCommand(extCommands.runTerminalByName, async (args) => {
      await runTerminalByNameAsync(args);
    }),
    // Activate session by name
    vscode.commands.registerCommand(extCommands.activeSessionByName, async (args) => {
      await activeSessionByNameAsync(args);
    }),
    trackCommandStatus()
  );
  const treeProvider = new TreeProvider();
  context.subscriptions.push(
    vscode.window.createTreeView(ACTIVITY_VIEW_ID, { treeDataProvider: treeProvider, dragAndDropController: new TreeDragAndDropController() }),
    vscode.commands.registerCommand(extCommands.refresh, async () => treeProvider.refresh()),
    vscode.commands.registerCommand(extCommands.addSessionActivity, async (treeItem) => {
      await addSessionAsync(treeItem);
    }),
    vscode.commands.registerCommand(extCommands.addTerminalActivity, async (treeItem) => {
      await addTerminalActivityAsync(treeItem);
    }),
    vscode.commands.registerCommand(extCommands.activeSessionActivity, async (sessionTreeItem) => {
      const { sessionId } = sessionTreeItem;
      await activeBySessionAsync(await Configuration.resolve(sessionTreeItem), sessionId, true);
    }),
    vscode.commands.registerCommand(extCommands.activeMultipleSessionsActivity, async (treeItem) => {
      await activeMultipleSessionsAsync(treeItem);
    }),
    vscode.commands.registerCommand(extCommands.duplicateSessionActivity, async (sessionTreeItem) => {
      await duplicateSessionActivityAsync(sessionTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.removeSessionActivity, async (sessionTreeItem) => {
      await removeSessionActivityAsync(sessionTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.moveSessionUpActivity, async (sessionTreeItem) => {
      await moveSessionActivityAsync(sessionTreeItem, -1);
    }),
    vscode.commands.registerCommand(extCommands.moveSessionDownActivity, async (sessionTreeItem) => {
      await moveSessionActivityAsync(sessionTreeItem, 1);
    }),
    vscode.commands.registerCommand(extCommands.editTerminalActivity, async (terminalTreeItem) => {
      await editTerminalActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.duplicateTerminalActivity, async (terminalTreeItem) => {
      await duplicateTerminalActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.removeTerminalActivity, async (terminalTreeItem) => {
      await removeTerminalActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.removeTerminalGroupActivity, async (terminalArrayTreeItem) => {
      await removeTerminalGroupActivityAsync(terminalArrayTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.moveTerminalUpActivity, async (terminalTreeItem) => {
      await moveTerminalActivityAsync(terminalTreeItem, -1);
    }),
    vscode.commands.registerCommand(extCommands.moveTerminalDownActivity, async (terminalTreeItem) => {
      await moveTerminalActivityAsync(terminalTreeItem, 1);
    }),
    vscode.commands.registerCommand(extCommands.moveTerminalGroupUpActivity, async (terminalArrayTreeItem) => {
      await moveTerminalGroupActivityAsync(terminalArrayTreeItem, -1);
    }),
    vscode.commands.registerCommand(extCommands.moveTerminalGroupDownActivity, async (terminalArrayTreeItem) => {
      await moveTerminalGroupActivityAsync(terminalArrayTreeItem, 1);
    }),
    vscode.commands.registerCommand(extCommands.collapseAllActivity, async () => {
      await vscode.commands.executeCommand(sysCommands.activityCollapseAll);
    }),
    vscode.commands.registerCommand(extCommands.navigateActivity, async (sessionTreeItem) => {
      await navigateAsync(sessionTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.helpAndFeedbackActivity, async () => {
      await vscode.env.openExternal(vscode.Uri.parse(constants.helpAndFeedbackUrl));
    }),
    vscode.commands.registerCommand(extCommands.sendToNewTerminalActivity, async (sessionTreeItem) => {
      const { sessionId, terminalArrayIndex, label, contextValue } = sessionTreeItem;
      const configuration = await Configuration.resolve(sessionTreeItem);
      if (contextValue === "terminal-array-context") {
        await activeByTerminalAsync(configuration, sessionId, terminalArrayIndex, undefined);
      } else {
        await activeByTerminalAsync(configuration, sessionId, terminalArrayIndex, label);
      }
    }),
    vscode.commands.registerCommand(extCommands.sendToCurrentTerminalActivity, async (terminalTreeItem) => {
      await sendToCurrentTerminalActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.copyCommandActivity, async (terminalTreeItem) => {
      await copyCommandActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.closeSessionActivity, async (sessionTreeItem) => {
      await closeSessionActivityAsync(sessionTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.restartSessionActivity, async (sessionTreeItem) => {
      await restartSessionActivityAsync(sessionTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.showTerminalActivity, async (terminalTreeItem) => {
      await showTerminalActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.closeTerminalActivity, async (terminalTreeItem) => {
      await closeTerminalActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.importFromNPMActivity, async () => {
      await importAsync("npm");
    }),
    vscode.commands.registerCommand(extCommands.importFromComposerActivity, async () => {
      await importAsync("composer");
    }),
    vscode.commands.registerCommand(extCommands.importFromMakeActivity, async () => {
      await importAsync("make");
    }),
    vscode.commands.registerCommand(extCommands.importFromGradleActivity, async () => {
      await importAsync("gradle");
    }),
    vscode.commands.registerCommand(extCommands.importFromPipenvActivity, async () => {
      await importAsync("pipenv");
    }),
    vscode.commands.registerCommand(extCommands.importFromAntActivity, async () => {
      await importAsync("ant");
    }),
    vscode.commands.registerCommand(extCommands.importFromGruntActivity, async () => {
      await importAsync("grunt");
    }),
    vscode.commands.registerCommand(extCommands.importFromGulpActivity, async () => {
      await importAsync("gulp");
    }),
    vscode.commands.registerCommand(extCommands.importFromTasksActivity, async () => {
      await importAsync("tasks");
    }),
    vscode.commands.registerCommand(extCommands.importFromComposeActivity, async () => {
      await importAsync("compose");
    }),
    vscode.commands.registerCommand(extCommands.importFromJustActivity, async () => {
      await importAsync("just");
    }),
    vscode.commands.registerCommand(extCommands.importFromTaskfileActivity, async () => {
      await importAsync("taskfile");
    }),
    vscode.commands.registerCommand(extCommands.editConfigActivity, async (configTreeItem) => {
      await editConfigAsync(configTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.addVariableActivity, async (treeItem) => {
      await addVariableAsync(treeItem);
    }),
    vscode.commands.registerCommand(extCommands.importVariablesActivity, async (treeItem) => {
      await importVariablesAsync(treeItem);
    }),
    vscode.commands.registerCommand(extCommands.editVariableActivity, async (variableTreeItem) => {
      await editVariableAsync(variableTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.removeVariableActivity, async (variableTreeItem) => {
      await removeVariableAsync(variableTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.addEnvironmentActivity, async (treeItem) => {
      await addEnvironmentAsync(treeItem);
    }),
    vscode.commands.registerCommand(extCommands.duplicateEnvironmentActivity, async (environmentTreeItem) => {
      await duplicateEnvironmentActivityAsync(environmentTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.removeEnvironmentActivity, async (environmentTreeItem) => {
      await removeEnvironmentAsync(environmentTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.setActiveEnvironmentActivity, async (environmentTreeItem) => {
      await setActiveEnvironmentAsync(environmentTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.addEnvironmentVariableActivity, async (environmentTreeItem) => {
      await addEnvironmentVariableAsync(environmentTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.editEnvironmentVariableActivity, async (environmentVariableTreeItem) => {
      await editEnvironmentVariableAsync(environmentVariableTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.removeEnvironmentVariableActivity, async (environmentVariableTreeItem) => {
      await removeEnvironmentVariableAsync(environmentVariableTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.editEnvironmentInheritanceActivity, async (environmentTreeItem) => {
      await editEnvironmentInheritanceAsync(environmentTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.assignSessionEnvironmentsActivity, async (sessionTreeItem) => {
      await assignSessionEnvironmentsActivityAsync(sessionTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.assignTerminalEnvironmentsActivity, async (terminalTreeItem) => {
      await assignTerminalEnvironmentsActivityAsync(terminalTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.showItemMenuActivity, async (treeItem) => {
      await showItemMenuActivityAsync(context.extension.packageJSON, treeItem);
    }),
    vscode.commands.registerCommand(extCommands.showLog, () => {
      showLog();
    }),
    vscode.commands.registerCommand(extCommands.addGlobalVariableActivity, async () => {
      await addGlobalVariableAsync();
    }),
    vscode.commands.registerCommand(extCommands.editGlobalVariableActivity, async (variableTreeItem) => {
      await editGlobalVariableAsync(variableTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.removeGlobalVariableActivity, async (variableTreeItem) => {
      await removeGlobalVariableAsync(variableTreeItem);
    }),
    vscode.commands.registerCommand(extCommands.changeMultiRootModeActivity, async () => {
      await changeMultiRootModeAsync();
    }),
    vscode.commands.registerCommand(extCommands.searchNestedProjectsActivity, async () => {
      await searchNestedProjectsAsync();
    }),
    vscode.commands.registerCommand(extCommands.toggleEnvironmentVariableMaskActivity, async (environmentVariableTreeItem) => {
      await toggleEnvironmentVariableMaskAsync(environmentVariableTreeItem);
    })
  );
  context.subscriptions.push(Configuration.watch(() => treeProvider.refresh()));
  // The tree marks open terminals and what their commands are doing.
  // Debounced: a session opens/closes several at once.
  let terminalsTimer: ReturnType<typeof setTimeout> | undefined;
  const onTerminalsChange = () => {
    clearTimeout(terminalsTimer);
    terminalsTimer = setTimeout(() => treeProvider.refresh(), 150);
  };
  context.subscriptions.push(
    vscode.window.onDidOpenTerminal(onTerminalsChange),
    vscode.window.onDidCloseTerminal(onTerminalsChange),
    onDidChangeCommandStatus(onTerminalsChange),
    onDidRestoreTerminalOwner(onTerminalsChange),
    { dispose: () => clearTimeout(terminalsTimer) }
  );
  // Each project (scope) is migrated and auto-activated on its own. Only the
  // first one to activate may kill existing terminals - later ones keep them,
  // so two projects with activateOnStartup don't close each other's terminals.
  let hasActivatedOnStartup = false;
  for (const configuration of Configuration.all()) {
    if (!(await configuration.isDefinedSessionFile())) {
      continue;
    }
    const { $schema = "" } = await configuration.load();
    if ($schema && $schema !== schemaUri.toString()) {
      await migrateAsync({ scopeId: configuration.id });
    }
    const { activateOnStartup = false, active } = await configuration.loadEffective();
    if (activateOnStartup) {
      await activeBySessionAsync(configuration, active, false, hasActivatedOnStartup, true);
      hasActivatedOnStartup = true;
    }
  }
}
export async function deactivate() {
  vscode.window.showInformationMessage("[Terminal Organizer] Goodbye.");
}
