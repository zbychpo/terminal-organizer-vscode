import * as path from 'path';
import * as vscode from 'vscode';
import { glob } from 'glob';
import { extractAntCommands } from './modules/antParse';
import { extractComposeCommands } from './modules/composeParse';
import { extractJustCommands } from './modules/justParse';
import { extractTaskfileCommands } from './modules/taskfileParse';
import { extractGradleCommands } from './modules/gradleParse';
import { extractGruntCommands } from './modules/gruntParse';
import { extractGulpCommands } from './modules/gulpParse';
import { extractJsonScriptCommands } from './modules/jsonScriptParse';
import { extractMakeCommands } from './modules/makeParse';
import { extractPipenvCommands } from './modules/pipenvParse';
import { extractTasksCommands } from './modules/tasksParse';
import { Configuration } from '../configuration/configuration';
import { configurationTemplate } from '../configuration/template';
import { constants } from '../utils/constants';
import { showErrorMessageWithDetail, getSessionQuickPickItems } from '../utils/utils';

var getGlobFiles = (fileType) => {
  switch (fileType) {
    case "npm":
      return ["**/package.json"];
    case "composer":
      return ["**/composer.json"];
    case "make":
      return ["**/[Mm]akefile"];
    case "gradle":
      return ["**/*.[Gg][Rr][Aa][Dd][Ll][Ee]"];
    case "pipenv":
      return ["**/[Pp][Ii][Pp][Ff][Ii][Ll][Ee]"];
    case "ant":
      return ["**/[Bb][Uu][Ii][Ll][Dd].[Xx][Mm][Ll]"];
    case "grunt":
      return ["**/[Gg][Rr][Uu][Nn][Tt][Ff][Ii][Ll][Ee].[Jj][Ss]"];
    case "gulp":
      return [
        "**/[Gg][Uu][Ll][Pp][Ff][Ii][Ll][Ee].{[Jj][Ss],[Tt][Ss],[Mm][Jj][Ss],[Bb][Aa][Bb][Ee][Ll].[Jj][Ss]}"
      ];
    case "tasks":
      return ["**/.vscode/tasks.json"];
    case "compose":
      return ["**/{compose,docker-compose}{,.*}.{yml,yaml}"];
    case "just":
      return ["**/{[Jj]ustfile,JUSTFILE,.justfile}"];
    case "taskfile":
      return ["**/[Tt]askfile{,.dist}.{yml,yaml}"];
    default:
      return undefined;
  }
};
var getCommands = async (fileType, filePath) => {
  switch (fileType) {
    case "npm":
      return extractJsonScriptCommands(filePath);
    case "composer":
      return extractJsonScriptCommands(filePath);
    case "make":
      return extractMakeCommands(filePath);
    case "gradle":
      return extractGradleCommands(filePath);
    case "pipenv":
      return extractPipenvCommands(filePath);
    case "ant":
      return extractAntCommands(filePath);
    case "grunt":
      return extractGruntCommands(filePath);
    case "gulp":
      return extractGulpCommands(filePath);
    case "tasks":
      return extractTasksCommands(filePath);
    case "compose":
      return extractComposeCommands(filePath);
    case "just":
      return extractJustCommands(filePath);
    case "taskfile":
      return extractTaskfileCommands(filePath);
    default:
      return undefined;
  }
};
var getFilePaths = async (workspaceFolders, globFiles) => {
  const filePaths = [];
  for (let i = 0; i < workspaceFolders.length; i++) {
    const wsFolder = workspaceFolders[i];
    for (let j = 0; j < globFiles.length; j++) {
      const globFile = globFiles[j];
      const files = await glob(globFile, {
        cwd: wsFolder.uri.fsPath,
        nodir: true,
        absolute: true,
        // Compose override files don't work on their own.
        ignore: ["**/node_modules/**", "**/{compose,docker-compose}.override.{yml,yaml}"]
      });
      filePaths.push(...files);
    }
  }
  return filePaths;
};
var chooseFilePath = async (filePaths) => {
  let selectedFilePath = filePaths[0];
  if (filePaths.length >= 1) {
    const options: vscode.QuickPickItem[] = filePaths.map((filePath) => {
      const dirname2 = path.dirname(filePath);
      const filename = path.basename(filePath);
      return { label: filename, detail: dirname2 };
    });
    const quickPickItem = await vscode.window.showQuickPick(options, {
      title: constants.selectFileTitle,
      placeHolder: constants.selectFilePlaceHolder,
      canPickMany: false,
      ignoreFocusOut: true
    });
    return quickPickItem ? path.join(quickPickItem.detail || "", quickPickItem.label) : undefined;
  }
  return selectedFilePath;
};
export var mergeImportedTerminals = (previousItems, importedItems) => {
  const importedByName = new Map(importedItems.map((item) => [item.name, item]));
  const consumedNames = new Set();
  const merged = previousItems.map((sessionItem) => {
    if (Array.isArray(sessionItem)) {
      return sessionItem.map((terminal) => {
        const replacement = importedByName.get(terminal.name);
        if (!replacement) {
          return terminal;
        }
        consumedNames.add(terminal.name);
        return Object.assign({}, terminal, replacement);
      });
    }
    const replacement = importedByName.get(sessionItem.name);
    if (!replacement) {
      return sessionItem;
    }
    consumedNames.add(sessionItem.name);
    return Object.assign({}, sessionItem, replacement);
  });
  const newItems = importedItems.filter((item) => !consumedNames.has(item.name));
  return merged.concat(newItems);
};
var chooseSessionName = async (configuration: Configuration) => {
  const config = await configuration.load();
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
export var importAsync = async (fileType) => {
  try {
    const { workspaceFolders } = vscode.workspace;
    if (!workspaceFolders || workspaceFolders.length <= 0) {
      vscode.window.showWarningMessage(constants.openWorkspace);
      return;
    }
    const globFiles = getGlobFiles(fileType);
    if (!globFiles || globFiles.length <= 0) {
      vscode.window.showWarningMessage(constants.notSupportFileType.replace("{fileType}", fileType));
      return;
    }
    const filePaths = await getFilePaths(workspaceFolders, globFiles);
    if (!filePaths || filePaths.length <= 0) {
      vscode.window.showWarningMessage(
        constants.notExistImportFile.replace("{fileType}", fileType).replace("{workspace}", workspaceFolders.map((w) => w.uri.fsPath).join(", "))
      );
      return;
    }
    let selectedFilePath = await chooseFilePath(filePaths);
    if (!selectedFilePath) {
      return;
    }
    const scripts = await getCommands(fileType, selectedFilePath);
    if (!scripts || Object.keys(scripts).length <= 0) {
      vscode.window.showWarningMessage(constants.notExistAnyCommands.replace("{filePath}", selectedFilePath));
      return;
    }
    const cwd = path.dirname(selectedFilePath);
    const terminalItems = Object.entries(scripts).map(([name, commands5]) => {
      const item = { name, cwd, commands: commands5 };
      return item;
    });
    // Imports into the project (scope) the picked file belongs to, e.g.
    // backend/package.json -> backend's sessions.json in a multi-root workspace.
    const configuration = Configuration.findScopeByPath(selectedFilePath) || (await Configuration.resolve());
    if (!configuration) {
      return;
    }
    let sessionName = await chooseSessionName(configuration);
    if (!sessionName) {
      return;
    }
    const isDefinedSessionFile = await configuration.isDefinedSessionFile();
    if (!isDefinedSessionFile) {
      await configuration.save({ ...configurationTemplate, sessions: { default: [] } });
    }
    const config = await configuration.load();
    if (!config.sessions) {
      config.sessions = { default: [] };
    }
    const previousTerminalItems = config.sessions[sessionName] || [];
    config.sessions[sessionName] = mergeImportedTerminals(previousTerminalItems, terminalItems);
    await configuration.save(config);
  } catch (error) {
    showErrorMessageWithDetail(constants.importFileFailed.replace("{fileType}", fileType), error);
  }
};
