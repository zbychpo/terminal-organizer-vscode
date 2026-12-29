import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

// A small extension installed next to Terminal Organizer by
// runRestartTest.ts. In each phase it records the open terminals, then moves
// the window to the next phase:
//   0 first start -> 1 after a full restart -> 2 after a window reload.
// It only observes: Terminal Organizer activates the session by itself.

export type TerminalSnapshot = { name: string; pid?: number };
export type PhaseReport = {
    terminals: TerminalSnapshot[];
    // Labels of the terminals open as editor tabs.
    editorTerminals: string[];
    // How many times each configured terminal has run its command so far.
    runs: Record<string, number>;
    // Terminals opened after this extension was activated: [ms, name].
    openedAt: [number, string][];
};
export type Scenario = { configuredNames: string[]; expectedRuns: Record<string, number[]>; moveToEditor?: string; renameBeforeReload?: string };

// Only reached when something is wrong: on a busy machine with few cores the
// shells alone can take most of a minute to start.
const READY_TIMEOUT = 100000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// processId never settles for a terminal whose process doesn't start.
const getPid = (terminal: vscode.Terminal) =>
    Promise.race([terminal.processId, sleep(10000).then(() => undefined)]) as Promise<number | undefined>;

// Written step by step, so a run that hangs shows where it stopped.
const log = (message: string) =>
    fs.appendFileSync(path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'driver.log'), `${new Date().toISOString()} ${message}\n`);

export async function activate() {
    try {
        await runPhase();
    } catch (error) {
        log(`failed: ${error instanceof Error ? error.stack : error}`);
        await vscode.commands.executeCommand('workbench.action.quit');
    }
}

async function runPhase() {
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const file = (name: string) => path.join(root, name);
    const phase = fs.existsSync(file('phase.txt')) ? Number(fs.readFileSync(file('phase.txt'), 'utf8')) : 0;
    const { configuredNames, expectedRuns, moveToEditor, renameBeforeReload }: Scenario = JSON.parse(fs.readFileSync(file('scenario.json'), 'utf8'));
    const start = Date.now();
    log(`phase ${phase}: started`);
    const openedAt: [number, string][] = [];
    let lastChange = start;
    vscode.window.onDidOpenTerminal((t) => {
        openedAt.push([Date.now() - start, t.name]);
        lastChange = Date.now();
    });
    vscode.window.onDidCloseTerminal(() => {
        lastChange = Date.now();
    });

    // Every run appends one "x" (UTF-16 in Windows PowerShell, hence no line count).
    const getRuns = () =>
        Object.fromEntries(configuredNames.map((name) => {
            const runFile = file(`runs-${name}.txt`);
            return [name, fs.existsSync(runFile) ? (fs.readFileSync(runFile).toString('latin1').match(/x/g) || []).length : 0];
        }));
    const isReady = () =>
        configuredNames.every((name) => getRuns()[name] >= expectedRuns[name][phase] &&
            // Whatever the renamed one is called now, only its process tells.
            ((phase === 2 && name === renameBeforeReload) || vscode.window.terminals.some((t) => t.name === name)));

    // Wait for what's expected, then long enough to notice anything extra
    // (Terminal Organizer itself waits up to 3 s for restored terminals).
    while (Date.now() - start < READY_TIMEOUT && !isReady()) {
        await sleep(200);
    }
    while (Date.now() - start < 6000 || Date.now() - lastChange < 3000) {
        await sleep(200);
    }

    log(`phase ${phase}: ${isReady() ? 'ready' : 'gave up waiting'}`);

    if (phase === 0) {
        if (moveToEditor) {
            vscode.window.terminals.find((t) => t.name === moveToEditor)!.show();
            await sleep(500);
            await vscode.commands.executeCommand('workbench.action.terminal.moveToEditor');
            // Terminal Organizer now gives it its name again.
            await sleep(2000);
            log('moved to the editor area');
        }
        // Terminals the user opened by hand. VS Code only restores terminals
        // that have received some input.
        const agent = vscode.window.createTerminal({ name: 'agent', location: vscode.TerminalLocation.Editor });
        const manual = vscode.window.createTerminal({ name: 'manual' });
        await Promise.all([getPid(agent), getPid(manual)]);
        agent.sendText('echo agent');
        manual.sendText('echo manual');
        await sleep(3000);
    }

    const report: PhaseReport = {
        terminals: await Promise.all(vscode.window.terminals.map(async (t) => ({ name: t.name, pid: await getPid(t) }))),
        editorTerminals: vscode.window.tabGroups.all
            .flatMap((group) => group.tabs)
            .filter((tab) => tab.input instanceof vscode.TabInputTerminal)
            .map((tab) => tab.label),
        runs: getRuns(),
        openedAt
    };
    fs.writeFileSync(file(`report-${phase}.json`), JSON.stringify(report, null, 2));
    fs.writeFileSync(file('phase.txt'), `${phase + 1}`);
    if (phase === 1 && renameBeforeReload) {
        vscode.window.terminals.find((t) => t.name === renameBeforeReload)!.show();
        await sleep(500);
        await vscode.commands.executeCommand('workbench.action.terminal.renameWithArg', { name: 'renamed' });
        await sleep(1000);
        log(`renamed: ${vscode.window.terminals.map((t) => t.name).join(', ')}`);
    }
    log(`phase ${phase}: reported, leaving`);
    try {
        await vscode.commands.executeCommand(phase === 1 ? 'workbench.action.reloadWindow' : 'workbench.action.quit');
    } catch {
        // "Canceled": the window went away before the command could return.
    }
}
