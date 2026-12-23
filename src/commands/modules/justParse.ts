import * as vscode from 'vscode';

// Without strings, a ":" on a recipe's line can only end its name and parameters.
var stripStrings = (line: string) => line.replace(/"(?:\\.|[^"\\])*"|'[^']*'|`[^`]*`/g, "_");
// "name", "$name", "+name" need a value; "name=default" and "*name" don't.
var isRequiredParameter = (parameter: string) => !parameter.startsWith("*") && !parameter.includes("=");

// Recipes of a justfile (https://just.systems) that "just --list" shows and
// that can be run without arguments.
export var buildCommands = (contents: string) => {
  const scripts: Record<string, string[]> = {};
  let isPrivate = false;
  contents.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|```[\s\S]*?```/g, "_").split(/\r?\n/).forEach((line) => {
    if (!line.trim() || /^[\s#]/.test(line)) {
      return;
    }
    if (line.startsWith("[")) {
      isPrivate = isPrivate || /\bprivate\b/.test(stripStrings(line));
      return;
    }
    const match = /^@?([A-Za-z_][\w-]*)((?:\s[^:]*)?):(?!=)/.exec(stripStrings(line));
    if (match && !isPrivate && !match[1].startsWith("_")) {
      const parameters = match[2].replace(/\([^)]*\)/g, "_").replace(/\s*=\s*/g, "=").trim();
      if (!parameters || !parameters.split(/\s+/).some(isRequiredParameter)) {
        scripts[match[1]] = [`just ${match[1]}`];
      }
    }
    isPrivate = false;
  });
  return scripts;
};
export var extractJustCommands = async (filePath: string) => {
  const document = await vscode.workspace.openTextDocument(filePath);
  return buildCommands(document.getText());
};
