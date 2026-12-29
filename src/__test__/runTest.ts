import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main() {
    // A throwaway profile with a short path: VS Code creates a socket in it, and
    // macOS allows only 103 characters - the default one, inside the repository,
    // is longer than that on GitHub Actions.
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-test-'));
    let hasFailed = false;
    try {
        const extensionDevelopmentPath = path.resolve(__dirname, '../../');
        const extensionTestsPath = path.resolve(__dirname, './suite/index');
        // Configuration.initialize() needs an open workspace folder to locate
        // .vscode/sessions.json - without one, every config-touching test
        // would silently no-op.
        const testWorkspace = path.resolve(__dirname, '../../.vscode-test/sample-workspace');
        // Not in the repository - an empty folder is enough.
        fs.mkdirSync(testWorkspace, { recursive: true });

        await runTests({
            extensionDevelopmentPath,
            extensionTestsPath,
            launchArgs: [
                testWorkspace,
                `--user-data-dir=${userDataDir}`,
                // Load only the extension under test - no other installed/built-in
                // extensions, so results aren't affected by unrelated extensions.
                '--disable-extensions'
            ]
        });
    } catch (err) {
        console.error('Failed to run tests');
        console.error(err);
        hasFailed = true;
    }
    try {
        fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
        console.warn(`Couldn't remove ${userDataDir}`);
    }
    if (hasFailed) {
        process.exit(1);
    }
}

main();
