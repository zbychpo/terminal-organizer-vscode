import * as net from 'net';
import * as vscode from 'vscode';
import { getCommandStatus, onDidChangeCommandStatus, setCommandStatus } from './command-status';
import { constants } from './constants';

// A terminal's "waitFor": conditions that must be met before its commands are
// sent. The terminal itself is created right away, so the layout doesn't change.
// - "port:5432" / "port:host:5432": something accepts connections there,
// - "terminal:NAME": the commands of that terminal, launched together with this
//   one, finished successfully.
export type WaitCondition = { kind: "port"; host?: string; port: number; text: string } | { kind: "terminal"; name: string; text: string };

export var parseWaitFor = (waitFor): { conditions: WaitCondition[]; invalid: string[] } => {
  const conditions: WaitCondition[] = [];
  const invalid: string[] = [];
  const entries = waitFor === undefined || waitFor === null || waitFor === "" ? [] : [waitFor].flat();
  entries.forEach((entry) => {
    const text = typeof entry === "string" ? entry.trim() : JSON.stringify(entry);
    const portMatch = /^port:(?:([^\s:]+):)?(\d+)$/.exec(text);
    const terminalMatch = /^terminal:\s*(.+)$/.exec(text);
    const port = Number(portMatch?.[2]);
    if (portMatch && port >= 1 && port <= 65535) {
      conditions.push({ kind: "port", host: portMatch[1], port, text });
    } else if (terminalMatch) {
      conditions.push({ kind: "terminal", name: terminalMatch[1], text });
    } else {
      invalid.push(text);
    }
  });
  return { conditions, invalid };
};

// Conditions per terminal of a launch. The ones that can never be met are left
// out and listed in "ignored": malformed, circular, or naming a terminal that
// isn't launched together with this one.
export var planWaits = (items: any[], reusedItems: Set<any> = new Set()) => {
  const waits = new Map<any, WaitCondition[]>();
  const ignored: { item: any; text: string; reason: "invalid" | "unknown" | "circular" }[] = [];
  const parsed = new Map<any, WaitCondition[]>();
  const findItem = (name: string) => items.find((item) => item?.name === name);
  items.filter((item) => item && !reusedItems.has(item)).forEach((item) => {
    const { conditions, invalid } = parseWaitFor(item.waitFor);
    invalid.forEach((text) => ignored.push({ item, text, reason: "invalid" }));
    parsed.set(
      item,
      conditions.filter((condition) => {
        const isKnown = condition.kind === "port" || !!findItem(condition.name);
        if (!isKnown) {
          ignored.push({ item, text: condition.text, reason: "unknown" });
        }
        return isKnown;
      })
    );
  });
  const dependsOn = (from, target, visited = new Set<any>()): boolean => {
    if (from === target) {
      return true;
    }
    if (visited.has(from)) {
      return false;
    }
    visited.add(from);
    return (parsed.get(from) || []).some((condition) => condition.kind === "terminal" && dependsOn(findItem(condition.name), target, visited));
  };
  parsed.forEach((conditions, item) => {
    const possible = conditions.filter((condition) => {
      const isCircular = condition.kind === "terminal" && dependsOn(findItem(condition.name), item);
      if (isCircular) {
        ignored.push({ item, text: condition.text, reason: "circular" });
      }
      return !isCircular;
    });
    if (possible.length > 0) {
      waits.set(item, possible);
    }
  });
  return { waits, ignored };
};

var canConnect = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    // Not available in the web extension.
    if (typeof net.connect !== "function") {
      resolve(false);
      return;
    }
    const socket = net.connect({ host, port });
    const done = (isOpen: boolean) => {
      socket.destroy();
      resolve(isOpen);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
// Without a host both loopback addresses are tried: some servers listen only on ::1.
export var isPortOpen = async (port: number, host?: string) => {
  const hosts = !host || host === "localhost" ? ["127.0.0.1", "::1"] : [host];
  return (await Promise.all(hosts.map((h) => canConnect(h, port)))).includes(true);
};

var portCheckIntervalMs = 500;
var shellIntegrationMs = 20000;
var stillWaitingMs = 120000;
// VS Code can report the end of a command without an exit code, and right
// after that once more with it.
var exitCodeMs = 1500;

export type StartWhenReadyParams = {
  terminal: vscode.Terminal;
  conditions: WaitCondition[];
  getTerminal: (name: string) => vscode.Terminal | undefined;
  // Already open terminals, whose commands this launch didn't start.
  isReused?: (terminal: vscode.Terminal) => boolean;
  start: () => void;
};

// Calls start() once every condition is met. It never gives up on its own:
// when a condition fails or takes long, a notification offers to start anyway.
// Closing the terminal, or running something else in it, cancels the wait.
export var startWhenReady = ({ terminal, conditions, getTerminal, isReused = () => false, start }: StartWhenReadyParams) => {
  const pending = new Set(conditions);
  const disposables: vscode.Disposable[] = [];
  const notified = new Set<string>();
  let isDone = false;

  const finish = (isStart: boolean) => {
    if (isDone) {
      return;
    }
    isDone = true;
    disposables.forEach((d) => d.dispose());
    if (getCommandStatus(terminal)?.state === "waiting") {
      setCommandStatus(terminal, undefined);
    }
    if (isStart) {
      start();
    }
  };
  const notify = async (reason: string) => {
    if (isDone || notified.has(reason)) {
      return;
    }
    notified.add(reason);
    const message = constants.waitForNotStarted.replace("{terminal}", () => terminal.name).replace("{reason}", () => reason);
    if ((await vscode.window.showWarningMessage(message, constants.startNowButton)) === constants.startNowButton) {
      finish(true);
    }
  };
  const after = (ms: number, action: () => void) => {
    const timer = setTimeout(action, ms);
    disposables.push({ dispose: () => clearTimeout(timer) });
  };
  const satisfy = (condition: WaitCondition) => {
    pending.delete(condition);
    if (pending.size === 0) {
      finish(true);
    }
  };

  setCommandStatus(terminal, { state: "waiting" });
  disposables.push(
    vscode.window.onDidCloseTerminal((closed) => closed === terminal && finish(false)),
    onDidChangeCommandStatus((changed) => changed === terminal && getCommandStatus(terminal)?.state === "running" && finish(false))
  );
  after(stillWaitingMs, () => void notify(constants.waitForStillWaiting.replace("{conditions}", () => [...pending].map((c) => c.text).join(", "))));

  conditions.forEach((condition) => {
    if (condition.kind === "port") {
      const check = async () => {
        const isOpen = await isPortOpen(condition.port, condition.host);
        if (isDone) {
          return;
        }
        if (isOpen) {
          satisfy(condition);
        } else {
          after(portCheckIntervalMs, check);
        }
      };
      void check();
      return;
    }
    const dependency = getTerminal(condition.name);
    if (!dependency) {
      satisfy(condition);
      return;
    }
    const withName = (text: string) => text.replace("{terminal}", () => condition.name);
    const checkStatus = () => {
      const status = getCommandStatus(dependency);
      if (status?.state === "succeeded" || ((!status || status.state === "finished") && isReused(dependency))) {
        satisfy(condition);
      } else if (status?.state === "finished") {
        after(exitCodeMs, () => {
          if (pending.has(condition) && getCommandStatus(dependency)?.state === "finished") {
            void notify(withName(constants.waitForNoExitCode));
          }
        });
      } else if (status?.state === "failed") {
        // It can still be run again in its terminal, so keep waiting.
        void notify(withName(constants.waitForDependencyFailed).replace("{exitCode}", `${status.exitCode}`));
      }
    };
    disposables.push(
      onDidChangeCommandStatus((changed) => changed === dependency && pending.has(condition) && checkStatus()),
      vscode.window.onDidCloseTerminal((closed) => closed === dependency && pending.has(condition) && void notify(withName(constants.waitForDependencyClosed)))
    );
    after(shellIntegrationMs, () => {
      if (pending.has(condition) && !dependency.shellIntegration) {
        void notify(withName(constants.waitForNoShellIntegration));
      }
    });
    checkStatus();
  });
};
