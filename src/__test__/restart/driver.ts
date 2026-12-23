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
export type Scenario = { configuredNames: string[]; expectedRuns: number[]; moveToEditor?: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function activate() {
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const file = (name: string) => path.join(root, name);
    const phase = fs.existsSync(file('phase.txt')) ? Number(fs.readFileSync(file('phase.txt'), 'utf8')) : 0;
    const { configuredNames, expectedRuns, moveToEditor }: Scenario = JSON.parse(fs.readFileSync(file('scenario.json'), 'utf8'));
    const start = Date.now();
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
        configuredNames.every((name) => getRuns()[name] >= expectedRuns[phase] && vscode.window.terminals.some((t) => t.name === name));

    // Wait for what's expected, then long enough to notice anything extra
    // (Terminal Organizer itself waits up to 3 s for restored terminals).
    while (Date.now() - start < 40000 && !isReady()) {
        await sleep(200);
    }
    while (Date.now() - start < 6000 || Date.now() - lastChange < 3000) {
        await sleep(200);
    }

    if (phase === 0) {
        if (moveToEditor) {
            vscode.window.terminals.find((t) => t.name === moveToEditor)!.show();
            await sleep(500);
            await vscode.commands.executeCommand('workbench.action.terminal.moveToEditor');
            await sleep(500);
        }
        // Terminals the user opened by hand. VS Code only restores terminals
        // that have received some input.
        const agent = vscode.window.createTerminal({ name: 'agent', location: vscode.TerminalLocation.Editor });
        const manual = vscode.window.createTerminal({ name: 'manual' });
        await Promise.all([agent.processId, manual.processId]);
        agent.sendText('echo agent');
        manual.sendText('echo manual');
        await sleep(3000);
    }

    const report: PhaseReport = {
        terminals: await Promise.all(vscode.window.terminals.map(async (t) => ({ name: t.name, pid: await t.processId }))),
        editorTerminals: vscode.window.tabGroups.all
            .flatMap((group) => group.tabs)
            .filter((tab) => tab.input instanceof vscode.TabInputTerminal)
            .map((tab) => tab.label),
        runs: getRuns(),
        openedAt
    };
    fs.writeFileSync(file(`report-${phase}.json`), JSON.stringify(report, null, 2));
    fs.writeFileSync(file('phase.txt'), `${phase + 1}`);
    await vscode.commands.executeCommand(phase === 1 ? 'workbench.action.reloadWindow' : 'workbench.action.quit');
}
