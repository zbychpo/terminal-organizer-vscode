import * as vscode from 'vscode';

// Only cmd.exe separates commands with "&": in Windows PowerShell it's a syntax
// error, elsewhere it runs a command in the background.
export var getDefaultJoinOperator = (shellPath?: string) => (/(^|[\\/])cmd(\.exe)?$/i.test((shellPath || vscode.env.shell || "").trim()) ? "&" : ";");

// Sets the operator each terminal's commands are joined with: its own, else the
// global one, else the default of the shell it runs in.
export var applyGlobalJoinOperator = (input, globalJoinOperator) => {
  if (Array.isArray(input)) {
    return input.map((item) => applyGlobalJoinOperator(item, globalJoinOperator));
  }
  if (input && typeof input === "object") {
    return { ...input, joinOperator: input.joinOperator || globalJoinOperator || getDefaultJoinOperator(input.shellPath) };
  }
  return input;
};
