import * as path from 'path';
import * as vscode from 'vscode';
import { getTerminalOwner, onDidRestoreTerminalOwner } from './terminal-owners';

// Lets the other events of a move (tab opened, terminal activated) arrive, so
// the active terminal is the moved one.
var settleMs = 150;

// "powershell" for C:\...\powershell.exe: what VS Code calls a terminal whose
// name it has lost. A name given by the user is something else.
var isProcessName = (terminal: vscode.Terminal) => {
  const { shellPath } = terminal.creationOptions as vscode.TerminalOptions;
  return !!shellPath && terminal.name === path.basename(shellPath.replace(/\\/g, "/")).replace(/\.exe$/i, "");
};

// VS Code doesn't save the name of a terminal moved to the editor area, so
// after a restart it comes back as e.g. "powershell" and isn't recognized.
// Giving it the same name again makes VS Code save it. There's no API to rename
// a terminal, only a command for the active one - which a moved terminal is.
export var keepEditorTerminalNames = (): vscode.Disposable => {
  let named = new WeakSet<vscode.Terminal>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    const terminal = vscode.window.activeTerminal;
    const name = terminal && getTerminalOwner(terminal)?.name;
    const isEditorActive = vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTerminal;
    if (!terminal || !name || !isEditorActive || named.has(terminal) || (terminal.name !== name && !isProcessName(terminal))) {
      return;
    }
    named.add(terminal);
    try {
      await vscode.commands.executeCommand("workbench.action.terminal.renameWithArg", { name });
    } catch {
      // Not worth a message: the terminal just isn't recognized after a restart.
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void check(), settleMs);
  };
  schedule();
  return vscode.Disposable.from(
    vscode.window.tabGroups.onDidChangeTabs(({ opened, closed }) => {
      if (closed.some((tab) => tab.input instanceof vscode.TabInputTerminal)) {
        // Possibly moved back to the panel: it needs its name again next time.
        named = new WeakSet();
      }
      if (opened.some((tab) => tab.input instanceof vscode.TabInputTerminal)) {
        schedule();
      }
    }),
    vscode.window.onDidChangeActiveTerminal(schedule),
    onDidRestoreTerminalOwner(schedule),
    new vscode.Disposable(() => clearTimeout(timer))
  );
};
