import * as assert from 'assert';
import { ChildProcess, spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { reportFailure } from '../report-failure';
import type { PhaseReport, Scenario } from './driver';

// Checks existingTerminalAction against terminals VS Code itself restores
// after a restart and after a window reload. The regular suite can't do that:
// VS Code doesn't keep its state between runs with extensionTestsPath. So this
// starts a normal window with a throwaway profile, in which Terminal Organizer
// is installed together with driver.ts, one per action, all at the same time.

const root = path.resolve(__dirname, '../../../');
const configuredNames = ['zz-a', 'zz-b', 'zz-c'];
const actions = ['duplicate', 'recreate', 'reuse'] as const;
type Action = (typeof actions)[number];
// Runs of each terminal's command after: first start, restart, reload.
const expectedRuns: Record<Action, number[]> = { duplicate: [1, 2, 3], recreate: [1, 2, 3], reuse: [1, 1, 1] };
// The second launch covers two phases, each waiting up to 100 s (see driver.ts).
const LAUNCH_TIMEOUT = 270000;
// Every window starts several shells, too much at once for a small CI machine.
const maxParallel = os.availableParallelism() >= 8 ? 4 : 2;

// Known limitation: a configured terminal moved to the editor area loses its
// name in a restart, so it's created once more. If this fails with 1 run,
// VS Code now keeps the name: update the README.
const getExpectedRuns = (action: Action, name: string, moveToEditor?: string) =>
    expectedRuns[action].map((runs, phase) => runs + (name === moveToEditor && phase > 0 ? 1 : 0));

const writeJson = (file: string, value: unknown) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
};

const prepare = (dir: string, action: Action, moveToEditor?: string) => {
    const extensions = path.join(dir, 'extensions');
    const organizer = path.join(extensions, 'terminal-organizer');
    ['package.json', 'dist', 'schema', 'img'].forEach((entry) => {
        if (fs.existsSync(path.join(root, entry))) {
            fs.cpSync(path.join(root, entry), path.join(organizer, entry), { recursive: true });
        }
    });
    const driver = path.join(extensions, 'restart-driver');
    writeJson(path.join(driver, 'package.json'), {
        name: 'restart-driver', publisher: 'test', version: '0.0.1', main: './driver.js',
        engines: { vscode: '^1.74.0' }, activationEvents: ['onStartupFinished']
    });
    fs.copyFileSync(path.join(__dirname, 'driver.js'), path.join(driver, 'driver.js'));

    writeJson(path.join(dir, 'user-data', 'User', 'settings.json'), {
        'security.workspace.trust.enabled': false,
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false,
        'workbench.startupEditor': 'none',
        // A dialog would keep the window open forever.
        'terminal.integrated.confirmOnExit': 'never',
        'terminal.integrated.confirmOnKill': 'never'
    });

    const terminal = (name: string) => ({ name, commands: [`echo x >> runs-${name}.txt`], autoExecuteCommands: true });
    const workspace = path.join(dir, 'workspace');
    writeJson(path.join(workspace, '.vscode', 'sessions.json'), {
        active: 'default',
        activateOnStartup: true,
        keepExistingTerminals: true,
        existingTerminalAction: action,
        noClear: true,
        sessions: { default: [terminal('zz-a'), [terminal('zz-b'), terminal('zz-c')]] }
    });
    const scenario: Scenario = {
        configuredNames,
        // The driver waits for exactly what check() expects.
        expectedRuns: Object.fromEntries(configuredNames.map((name) => [name, getExpectedRuns(action, name, moveToEditor)])),
        moveToEditor,
        // Stands for VS Code losing the name in a reload, which it does only
        // occasionally: the terminal has to be recognized by its process.
        renameBeforeReload: action !== 'duplicate' && !moveToEditor ? 'zz-b' : undefined
    };
    writeJson(path.join(workspace, 'scenario.json'), scenario);
    return workspace;
};

const killTree = (child: ChildProcess) => {
    if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', `${child.pid}`, '/T', '/F']);
    } else {
        child.kill('SIGKILL');
    }
};

const launch = (executable: string, dir: string, workspace: string) =>
    new Promise<void>((resolve, reject) => {
        // Run from VS Code's own terminal, these would tie the new instance to the running one.
        const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VSCODE_|ELECTRON_)/i.test(key)));
        const args = [
            workspace,
            `--user-data-dir=${path.join(dir, 'user-data')}`,
            `--extensions-dir=${path.join(dir, 'extensions')}`,
            // No questions from the system's keychain.
            '--use-inmemory-secretstorage',
            '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--disable-updates',
            ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
        ];
        const child = spawn(executable, args, { env, stdio: 'ignore' });
        const timer = setTimeout(() => {
            killTree(child);
            reject(new Error(`VS Code didn't finish within ${LAUNCH_TIMEOUT / 1000} s`));
        }, LAUNCH_TIMEOUT);
        child.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on('exit', () => {
            clearTimeout(timer);
            resolve();
        });
    });

// VS Code occasionally restores a terminal under its process name after a
// reload. The process survives it, so its id tells which terminal that is.
// This hides no failure of Terminal Organizer: if it doesn't recognize such a
// terminal, it creates another one, and there's one too many.
const withNamesBeforeReload = (reloaded: PhaseReport, before: PhaseReport): PhaseReport => ({
    ...reloaded,
    terminals: reloaded.terminals.map((t) => ({ ...t, name: before.terminals.find((b) => b.pid && b.pid === t.pid)?.name ?? t.name }))
});

const check = (action: Action, recorded: PhaseReport[], moveToEditor?: string) => {
    const [first, restarted] = recorded;
    const reloaded = withNamesBeforeReload(recorded[2], restarted);
    const reports = [first, restarted, reloaded];
    const named = (report: PhaseReport, name: string) => report.terminals.filter((t) => t.name === name);
    // The user's own terminals ("agent" and "manual") are counted, not looked up
    // by name: VS Code restores a terminal of the editor area under its process
    // name (e.g. "powershell"), and occasionally one of the panel that was
    // opened just before closing the window.
    const others = (report: PhaseReport) => report.terminals.filter((t) => !configuredNames.includes(t.name));
    reports.forEach((report, phase) => {
        const when = ['first start', 'restart', 'reload'][phase];
        configuredNames.forEach((name) => {
            // "duplicate" is the control: it proves the terminals were restored at all.
            const expected = action === 'duplicate' ? phase + 1 : 1;
            assert.strictEqual(named(report, name).length, expected, `${when}: open "${name}" terminals`);
            assert.strictEqual(report.runs[name], getExpectedRuns(action, name, moveToEditor)[phase], `${when}: runs of "${name}"`);
        });
        assert.strictEqual(others(report).length, moveToEditor && phase > 0 ? 3 : 2, `${when}: the user's own terminals are kept`);
        assert.strictEqual(report.editorTerminals.length, moveToEditor ? 2 : 1, `${when}: terminals stay in the editor area`);
    });
    // Processes survive a reload, so their ids tell which terminals were left alone.
    const otherPids = (report: PhaseReport) => others(report).map((t) => t.pid).sort();
    assert.deepStrictEqual(otherPids(reloaded), otherPids(restarted), "reload: the processes of the user's own terminals keep running");
    if (action !== 'duplicate') {
        configuredNames.forEach((name) => {
            const isSame = named(reloaded, name)[0].pid === named(restarted, name)[0].pid;
            assert.strictEqual(isSame, action === 'reuse', `reload: "${name}" process ${action === 'reuse' ? 'keeps running' : 'is replaced'}`);
        });
    }
};

const runScenario = async (executable: string, action: Action, moveToEditor?: string) => {
    const title = moveToEditor ? `${action}, "${moveToEditor}" moved to the editor area` : action;
    // Short, because macOS allows only 103 characters in the path of the socket
    // VS Code creates in the profile, and its temp folder alone takes about 50.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-rt-'));
    const workspace = prepare(dir, action, moveToEditor);
    const reports: PhaseReport[] = [];
    try {
        await launch(executable, dir, workspace);
        await launch(executable, dir, workspace);
        for (let phase = 0; phase < 3; phase++) {
            reports.push(JSON.parse(fs.readFileSync(path.join(workspace, `report-${phase}.json`), 'utf8')));
        }
        check(action, reports, moveToEditor);
    } catch (error) {
        console.error(`  ✖ ${title} (files kept in ${dir})`);
        console.error(error);
        const details = ['driver.log', 'report-0.json', 'report-1.json', 'report-2.json']
            .map((name) => path.join(workspace, name))
            .filter((file) => fs.existsSync(file))
            .map((file) => `${path.basename(file)}: ${fs.readFileSync(file, 'utf8').replace(/\n\s+/g, ' ')}`)
            .join('\n');
        console.error(details);
        reportFailure(`Restart: ${title}`, `${error instanceof Error ? error.message : error}\n${details}`);
        return false;
    }
    console.log(`  ✔ ${title}: first start, restart, reload`);
    if (process.env.RESTART_TEST_VERBOSE) {
        console.log(JSON.stringify(reports));
    }
    try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
        console.warn(`    couldn't remove ${dir}`);
    }
    return true;
};

async function main() {
    const executable = await downloadAndUnzipVSCode();
    const all: [Action, string?][] = [...actions.map((action): [Action] => [action]), ['reuse', 'zz-a']];
    // RESTART_TEST_ONLY=moved repeats only the last one, to look into a failure.
    const scenarios = process.env.RESTART_TEST_ONLY === 'moved' ? all.slice(-1) : all;
    const results: boolean[] = [];
    await Promise.all(
        Array.from({ length: maxParallel }, async () => {
            for (let next = scenarios.shift(); next; next = scenarios.shift()) {
                results.push(await runScenario(executable, ...next));
            }
        })
    );
    if (results.includes(false)) {
        process.exit(1);
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
