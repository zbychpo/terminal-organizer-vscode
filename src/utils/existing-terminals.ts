import * as terminalBrowserify from '@vscode-utility/terminal-browserify';
import * as vscode from 'vscode';
import { Configuration } from '../configuration/configuration';
import { setConfiguredCommandLine } from './command-status';
import { constants } from './constants';
import { getLogChannel } from './launch-log';
import { planWaits, startWhenReady } from './wait-for';
import { substituteVariablesDeep } from './variable-substitution';
import { resolveVscodeVariablesDeep } from './vscode-variable-resolver';

// What to do, when keepExistingTerminals is on, with an open terminal that
// matches one of the terminals of the session being activated:
// - duplicate: nothing, a new terminal is created next to it,
// - recreate: close it and create it again,
// - reuse: leave it as it is and don't create a new one.
export type ExistingTerminalAction = "duplicate" | "recreate" | "reuse";
export var existingTerminalActions: ExistingTerminalAction[] = ["duplicate", "recreate", "reuse"];

// Without keepExistingTerminals every terminal is closed first, so there's
// nothing to match.
export var getExistingTerminalAction = (config): ExistingTerminalAction => {
  const { keepExistingTerminals, existingTerminalAction } = config || {};
  return keepExistingTerminals && existingTerminalActions.includes(existingTerminalAction) ? existingTerminalAction : "duplicate";
};

// Which configured terminal an open one was launched from. Known only for
// terminals launched in this window - not for the ones VS Code restored after
// a restart/reload, or the ones opened by hand.
export type TerminalOwner = { scopeId: string; sessionId: string; name?: string };
var owners = new WeakMap<vscode.Terminal, TerminalOwner>();
export var getTerminalOwner = (terminal: vscode.Terminal) => owners.get(terminal);
export var setTerminalOwner = (terminal: vscode.Terminal, owner: TerminalOwner) => {
  owners.set(terminal, owner);
};

// Pairs a session's terminals with the open ones, one to one. A terminal with
// a known owner only matches the configured terminal it was launched from (even
// when it was renamed since), so projects and sessions using the same terminal
// name don't take each other's terminals. The others are matched by name.
export var matchExistingTerminals = (
  items: any[],
  terminals: readonly vscode.Terminal[],
  scopeId: string,
  sessionId: string,
  getOwner: (terminal: vscode.Terminal) => TerminalOwner | undefined = getTerminalOwner
): Map<any, vscode.Terminal> => {
  const matches = new Map<any, vscode.Terminal>();
  const available = new Set(terminals.filter((terminal) => terminal.exitStatus === undefined));
  const pair = (isMatch: (terminal: vscode.Terminal, name: string) => boolean) => {
    items.forEach((item) => {
      if (!item?.name || matches.has(item)) {
        return;
      }
      const found = [...available].find((terminal) => isMatch(terminal, item.name));
      if (found) {
        matches.set(item, found);
        available.delete(found);
      }
    });
  };
  pair((terminal, name) => {
    const owner = getOwner(terminal);
    return !!owner && owner.scopeId === scopeId && owner.sessionId === sessionId && owner.name === name;
  });
  pair((terminal, name) => !getOwner(terminal) && terminal.name === name);
  return matches;
};

var closeTerminal = async (terminal: vscode.Terminal) => {
  if (Configuration.getExperimentalConfig("killProcess")) {
    // Private in the package's typings; it handles its own errors.
    await (terminalBrowserify.TerminalApi.instance() as any).killProcessAsync(terminal);
  }
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      listener.dispose();
      resolve();
    };
    const listener = vscode.window.onDidCloseTerminal((closed) => {
      if (closed === terminal) {
        done();
      }
    });
    const timer = setTimeout(done, 2000);
    if (vscode.window.terminals.includes(terminal)) {
      terminal.dispose();
    } else {
      done();
    }
  });
};

export var closeTerminals = async (terminals: vscode.Terminal[]) => {
  await Promise.all(terminals.map(closeTerminal));
};

// A configured name as the launched terminal has it.
export var resolveTerminalName = (name: string | undefined, variable, folderPath?: string): string | undefined =>
  name?.includes("${") ? substituteVariablesDeep(resolveVscodeVariablesDeep(name, folderPath), resolveVscodeVariablesDeep(variable, folderPath)) : name;

export type FindOpenTerminalsParams = {
  scopeId: string;
  sessionId: string;
  // Resolved names of the configured terminals to look for.
  names: (string | undefined)[];
  // Also the ones launched from this session under any other name, e.g.
  // removed from it since.
  isWholeSession?: boolean;
};

// All open terminals of a session, or of some of its terminals. As in
// matchExistingTerminals(), the name only counts for terminals without a known
// owner - but every match is returned, not one per configured terminal.
export var findOpenTerminals = (
  { scopeId, sessionId, names, isWholeSession = false }: FindOpenTerminalsParams,
  terminals: readonly vscode.Terminal[] = vscode.window.terminals,
  getOwner: (terminal: vscode.Terminal) => TerminalOwner | undefined = getTerminalOwner
): vscode.Terminal[] =>
  terminals.filter((terminal) => {
    if (terminal.exitStatus !== undefined) {
      return false;
    }
    const owner = getOwner(terminal);
    if (!owner) {
      return !!terminal.name && names.includes(terminal.name);
    }
    return owner.scopeId === scopeId && owner.sessionId === sessionId && (isWholeSession || (!!owner.name && names.includes(owner.name)));
  });

// Applies existingTerminalAction before a session is launched. Returns the
// open terminals to use instead of creating new ones ("reuse" only).
export var prepareExistingTerminals = async (config, items: any[], scopeId: string, sessionId: string): Promise<Map<any, vscode.Terminal>> => {
  const action = getExistingTerminalAction(config);
  if (action === "duplicate") {
    return new Map();
  }
  const matches = matchExistingTerminals(items, vscode.window.terminals, scopeId, sessionId);
  if (action === "recreate") {
    await closeTerminals([...matches.values()]);
    return new Map();
  }
  matches.forEach((terminal, item) => setTerminalOwner(terminal, { scopeId, sessionId, name: item.name }));
  return matches;
};

// On startup VS Code may still be restoring terminals when the extension is
// activated: waits until all of the session's terminals are open or, when some
// are missing, until none has been opened for quietMs (up to maxMs).
export var waitForRestoredTerminals = (items: any[], scopeId: string, sessionId: string, quietMs = 500, maxMs = 3000) =>
  new Promise<void>((resolve) => {
    const isComplete = () => matchExistingTerminals(items, vscode.window.terminals, scopeId, sessionId).size === items.length;
    if (isComplete()) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(quietTimer);
      clearTimeout(maxTimer);
      listener.dispose();
      resolve();
    };
    let quietTimer = setTimeout(done, quietMs);
    const maxTimer = setTimeout(done, maxMs);
    const listener = vscode.window.onDidOpenTerminal(() => {
      if (isComplete()) {
        done();
        return;
      }
      clearTimeout(quietTimer);
      quietTimer = setTimeout(done, quietMs);
    });
  });

export type LaunchTerminalsParams = {
  // Resolved session: terminals and split-terminal groups.
  session: any[];
  scopeId: string;
  sessionId: string;
  theme: string;
  noClear: boolean;
  // Open terminals to use as they are, by session item.
  reused?: Map<any, vscode.Terminal>;
  onCreate?: (item) => void;
  // A single terminal/group: its "waitFor" may name terminals of the session
  // that aren't launched with it, which is not worth a warning.
  isPartOfSession?: boolean;
};

var ignoredWaitReasons = {
  invalid: constants.waitForInvalid,
  unknown: constants.waitForUnknownTerminal,
  circular: constants.waitForCircular
};

// Creates a session's terminals, except the reused ones. A split-terminal
// group with only some of its terminals open gets the missing ones split off
// an open one. A terminal with "waitFor" is created empty, and gets its
// commands when the conditions are met - after this function returns.
export var launchTerminals = ({ session, scopeId, sessionId, theme, noClear, reused = new Map(), onCreate, isPartOfSession = false }: LaunchTerminalsParams) => {
  const api = terminalBrowserify.TerminalApi.instance();
  const { createTerminal } = api;
  const items = session.flat();
  const { waits, ignored } = planWaits(items, new Set(reused.keys()));
  const terminals = new Map<any, vscode.Terminal>(reused);
  const themeService = new terminalBrowserify.ThemeService(theme);
  // As createTerminal() joins them.
  const getCommandLine = (item) => (item.commands || []).join(` ${api.getJoinOperator(item.joinOperator)} `);
  const create = (item, kind: Parameters<typeof createTerminal>[2]) => {
    onCreate?.(item);
    const { waitFor: _waitFor, ...options } = item;
    const conditions = waits.get(item);
    const terminal = conditions
      ? createTerminal(
          themeService,
          {
            ...options,
            commands: [],
            message: [options.message, constants.waitForTerminalMessage.replace("{conditions}", () => conditions.map((c) => c.text).join(", "))].filter(Boolean).join("\r\n")
          },
          kind,
          true
        )
      : createTerminal(themeService, options, kind, noClear);
    setTerminalOwner(terminal, { scopeId, sessionId, name: item.name });
    setConfiguredCommandLine(terminal, getCommandLine(item));
    terminals.set(item, terminal);
    return terminal;
  };
  session.forEach((sessionItem) => {
    if (!Array.isArray(sessionItem)) {
      if (!reused.has(sessionItem)) {
        create(sessionItem, { kind: "standalone" });
      }
      return;
    }
    const openItem = sessionItem.find((item) => reused.has(item));
    const parentItem = openItem || sessionItem[0];
    const parentTerminal = reused.get(openItem) || create(parentItem, { kind: "parent" });
    for (let i = sessionItem.length - 1; i >= 0; i--) {
      if (sessionItem[i] !== parentItem && !reused.has(sessionItem[i])) {
        create(sessionItem[i], { kind: "children", parentTerminal });
      }
    }
  });
  const reusedTerminals = new Set(reused.values());
  waits.forEach((conditions, item) => {
    const terminal = terminals.get(item)!;
    startWhenReady({
      terminal,
      conditions,
      getTerminal: (name) => terminals.get(items.find((other) => other.name === name)),
      isReused: (other) => reusedTerminals.has(other),
      start: () => {
        // Private in the package's typings.
        const clearCommand = noClear ? "" : (api as any).getClearCommand();
        if (clearCommand) {
          terminal.sendText(` ${clearCommand}`, true);
        }
        terminal.sendText(getCommandLine(item), !!item.autoExecuteCommands);
      }
    });
  });
  const warnings = ignored
    .filter(({ reason }) => !(isPartOfSession && reason === "unknown"))
    .map(({ item, text, reason }) => ignoredWaitReasons[reason].replace("{terminal}", () => item.name).replace("{condition}", () => text));
  if (warnings.length > 0) {
    warnings.forEach((warning) => getLogChannel().warn(warning));
    vscode.window.showWarningMessage(warnings.join(" "));
  }
};
