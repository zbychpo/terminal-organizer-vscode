import * as vscode from 'vscode';

// Which configured terminal an open one was launched from. Known for terminals
// launched in this window, also after it was reloaded - not for the ones VS Code
// restored after a restart, or the ones opened by hand.
export type TerminalOwner = { scopeId: string; sessionId: string; name?: string };

// A reload gives the extension new vscode.Terminal objects, and VS Code
// sometimes loses their names, but the shells keep running. So the owners are
// also saved by the shell's process id.
// hostPid is VS Code's own process: when it's a different one, this isn't a
// reload but a restart, and the same id may now belong to an unrelated shell.
// (vscode.env.sessionId can't tell, it changes in a reload too.)
type SavedOwners = { hostPid: number; terminals: ({ pid: number } & TerminalOwner)[] };
var stateKey = "terminalOwners";
var saveDelayMs = 300;
// How long after activation VS Code may still be restoring terminals.
var restoreWindowMs = 60000;

var owners = new WeakMap<vscode.Terminal, TerminalOwner>();
var pids = new WeakMap<vscode.Terminal, number>();
var restoredEmitter = new vscode.EventEmitter<vscode.Terminal>();
var scheduleSave: (() => void) | undefined;

// Fires when a terminal is recognized after a reload.
export var onDidRestoreTerminalOwner = restoredEmitter.event;

var rememberPid = async (terminal: vscode.Terminal) => {
  const pid = await terminal.processId;
  if (pid) {
    pids.set(terminal, pid);
    scheduleSave?.();
  }
};

export var getTerminalOwner = (terminal: vscode.Terminal) => owners.get(terminal);
export var setTerminalOwner = (terminal: vscode.Terminal, owner: TerminalOwner) => {
  owners.set(terminal, owner);
  if (scheduleSave) {
    void rememberPid(terminal);
  }
};

// Recognizes the terminals launched before a reload, and saves the owners from
// now on. Does nothing in a browser, where there's no parent process id.
export var trackTerminalOwners = (state: vscode.Memento, hostPid: number | undefined = process.ppid): vscode.Disposable => {
  if (!hostPid) {
    return new vscode.Disposable(() => undefined);
  }
  const saved = state.get<SavedOwners>(stateKey);
  const unclaimed = new Map<number, TerminalOwner>(
    saved?.hostPid === hostPid ? saved.terminals.map(({ pid, ...owner }): [number, TerminalOwner] => [pid, owner]) : []
  );

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    const byPid = new Map(unclaimed);
    vscode.window.terminals.forEach((terminal) => {
      const owner = owners.get(terminal);
      const pid = pids.get(terminal);
      if (owner && pid) {
        byPid.set(pid, owner);
      }
    });
    const value: SavedOwners = { hostPid, terminals: [...byPid].map(([pid, owner]) => ({ pid, ...owner })) };
    void state.update(stateKey, value);
  };
  const schedule = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, saveDelayMs);
  };
  scheduleSave = schedule;

  const claim = async (terminal: vscode.Terminal) => {
    if (unclaimed.size <= 0) {
      return;
    }
    const pid = await terminal.processId;
    const owner = pid ? unclaimed.get(pid) : undefined;
    if (!pid || !owner) {
      return;
    }
    unclaimed.delete(pid);
    pids.set(terminal, pid);
    if (!owners.has(terminal)) {
      owners.set(terminal, owner);
      restoredEmitter.fire(terminal);
    }
    schedule();
  };
  vscode.window.terminals.forEach((terminal) => void claim(terminal));
  const restoreTimer = setTimeout(() => {
    unclaimed.clear();
    schedule();
  }, restoreWindowMs);

  return vscode.Disposable.from(
    vscode.window.onDidOpenTerminal((terminal) => void claim(terminal)),
    // A closed terminal's process id can be given to another process.
    vscode.window.onDidCloseTerminal(schedule),
    new vscode.Disposable(() => {
      clearTimeout(saveTimer);
      clearTimeout(restoreTimer);
      if (scheduleSave === schedule) {
        scheduleSave = undefined;
      }
    })
  );
};
