import * as vscode from 'vscode';
import { parse as parseYaml } from 'yaml';

// Tasks of a Taskfile (https://taskfile.dev), except internal and wildcard ones.
export var buildCommands = (contents: string) => {
  const scripts: Record<string, string[]> = {};
  Object.entries<any>(parseYaml(contents, { merge: true })?.tasks ?? {})
    .filter(([name, task]) => /^[\w.:/-]+$/.test(name) && !task?.internal)
    .forEach(([name]) => {
      scripts[name] = [`task ${name}`];
    });
  return scripts;
};
export var extractTaskfileCommands = async (filePath: string) => {
  const document = await vscode.workspace.openTextDocument(filePath);
  return buildCommands(document.getText());
};
