import * as vscode from 'vscode';
import { Configuration } from '../configuration/configuration';
import { constants } from './constants';

// What the last command of an open terminal is doing. "running", "succeeded",
// "failed" and "finished" (no exit code reported) come from VS Code's shell
// integration (VS Code 1.93+, not every shell) - without it a terminal has no
// status. "waiting" is set by wait-for.ts.
export type CommandState = "waiting" | "running" | "succeeded" | "failed" | "finished";
export type CommandStatus = { state: CommandState; exitCode?: number };

var statuses = new WeakMap<vscode.Terminal, CommandStatus>();
var configuredCommandLines = new WeakMap<vscode.Terminal, string>();
var changeEmitter = new vscode.EventEmitter<vscode.Terminal>();
export var onDidChangeCommandStatus = changeEmitter.event;

export var getCommandStatus = (terminal: vscode.Terminal) => statuses.get(terminal);
export var setCommandStatus = (terminal: vscode.Terminal, status: CommandStatus | undefined) => {
  if (status) {
    statuses.set(terminal, status);
  } else {
    statuses.delete(terminal);
  }
  changeEmitter.fire(terminal);
};
// The command line a terminal was launched with - only that one is notified about.
export var setConfiguredCommandLine = (terminal: vscode.Terminal, commandLine: string) => {
  configuredCommandLines.set(terminal, commandLine);
};

var normalize = (commandLine: string | undefined) => (commandLine || "").replace(/\s+/g, " ").trim();
// Empty lines and the clear command sent on launch don't count.
export var isTrackedCommandLine = (commandLine: string | undefined) => !/^(cls|clear)?$/i.test(normalize(commandLine));

export var toFinishedStatus = (exitCode: number | undefined): CommandStatus =>
  exitCode === undefined ? { state: "finished" } : { state: exitCode === 0 ? "succeeded" : "failed", exitCode };

// Ctrl+C: SIGINT, or STATUS_CONTROL_C_EXIT on Windows (signed and unsigned).
var interruptedExitCodes = [130, -1073741510, 3221225786];
export var shouldNotify = (mode: string | undefined, { state, exitCode }: CommandStatus) => {
  if (exitCode !== undefined && interruptedExitCodes.includes(exitCode)) {
    return false;
  }
  return state === "failed" ? mode === "failure" || mode === "always" : state === "succeeded" && mode === "always";
};

var notify = async (terminal: vscode.Terminal, status: CommandStatus) => {
  const isFailure = status.state === "failed";
  const message = (isFailure ? constants.commandFailed : constants.commandSucceeded)
    .replace("{terminal}", () => terminal.name)
    .replace("{exitCode}", `${status.exitCode}`);
  const show = isFailure ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
  if ((await show(message, constants.showTerminalButton)) === constants.showTerminalButton) {
    terminal.show();
  }
};

export var trackCommandStatus = (): vscode.Disposable => {
  const { onDidStartTerminalShellExecution, onDidEndTerminalShellExecution } = vscode.window;
  if (!onDidStartTerminalShellExecution || !onDidEndTerminalShellExecution) {
    return { dispose: () => undefined };
  }
  return vscode.Disposable.from(
    onDidStartTerminalShellExecution(({ terminal, execution }) => {
      if (isTrackedCommandLine(execution.commandLine.value)) {
        setCommandStatus(terminal, { state: "running" });
      }
    }),
    onDidEndTerminalShellExecution(({ terminal, execution, exitCode }) => {
      const commandLine = execution.commandLine.value;
      if (!isTrackedCommandLine(commandLine)) {
        return;
      }
      const status = toFinishedStatus(exitCode);
      setCommandStatus(terminal, status);
      const configured = configuredCommandLines.get(terminal);
      // A terminal being closed ends its command too.
      if (configured && normalize(configured) === normalize(commandLine) && terminal.exitStatus === undefined && vscode.window.terminals.includes(terminal)) {
        if (shouldNotify(Configuration.getExperimentalConfig<string>("commandFinishNotification"), status)) {
          void notify(terminal, status);
        }
      }
    })
  );
};
