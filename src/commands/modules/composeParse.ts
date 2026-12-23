import * as path from 'path';
import * as vscode from 'vscode';
import { parse as parseYaml } from 'yaml';

// Files "docker compose" finds on its own, without -f.
var defaultFileNames = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

export var buildCommands = (contents: string, fileName: string) => {
  const scripts: Record<string, string[]> = {};
  const file = defaultFileNames.includes(fileName) ? "" : ` -f ${/^[\w.-]+$/.test(fileName) ? fileName : `"${fileName}"`}`;
  Object.keys(parseYaml(contents, { merge: true })?.services ?? {})
    .filter((service) => /^[\w.-]+$/.test(service))
    .forEach((service) => {
      scripts[service] = [`docker compose${file} up ${service}`];
    });
  return scripts;
};
export var extractComposeCommands = async (filePath: string) => {
  const document = await vscode.workspace.openTextDocument(filePath);
  return buildCommands(document.getText(), path.basename(filePath));
};
