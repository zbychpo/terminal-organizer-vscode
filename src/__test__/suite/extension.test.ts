import * as assert from 'assert';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { substituteVariable, substituteVariablesDeep, resolveVariableReferences } from '../../utils/variable-substitution';
import { resolveVscodeVariable, resolveVscodeVariablesDeep } from '../../utils/vscode-variable-resolver';
import { getItemMenuEntries } from '../../commands/showItemMenuActivityAsync';
import { applyEnvironmentToTerminals, resolveEnvironmentVariables, hasCircularInheritance, resolveMaskedVariableNames, applyEnvironmentsToTerminals, getTerminalEnvironmentNames, resolveEnvironmentListMaskedNames } from '../../utils/environment-merge';
import { swapAdjacent } from '../../utils/reorder';
import { mergeImportedTerminals } from '../../commands/importAsync';
import { buildCommands as buildTasksCommands } from '../../commands/modules/tasksParse';
import { buildCommands as buildComposeCommands } from '../../commands/modules/composeParse';
import { buildCommands as buildJustCommands } from '../../commands/modules/justParse';
import { buildCommands as buildTaskfileCommands } from '../../commands/modules/taskfileParse';
import { TreeDragAndDropController } from '../../explorer/drag-and-drop';
import { moveTreeItem } from '../../utils/move-tree-item';
import { applyTerminalFieldUpdate, describeField, validateJsonStringArray, validateJsonStringRecord } from '../../commands/editTerminalActivityAsync';
import { getTerminalDescriptionText, toStoredDescription } from '../../utils/terminal-description';
import { toggleMask } from '../../commands/toggleEnvironmentVariableMaskAsync';
import { configurationTemplate } from '../../configuration/template';
import { Configuration } from '../../configuration/configuration';
import { TreeProvider } from '../../explorer/tree-provider';
import { findEnvironmentSource, getLogChannel, logLaunch } from '../../utils/launch-log';
import { closeSessionActivityAsync, closeTerminalActivityAsync, restartSessionActivityAsync } from '../../commands/runningTerminalsActivityAsync';
import { findOpenTerminals, getExistingTerminalAction, launchTerminals, matchExistingTerminals, prepareExistingTerminals, waitForRestoredTerminals } from '../../utils/existing-terminals';
import { keepEditorTerminalNames } from '../../utils/editor-terminal-names';
import { getTerminalOwner, onDidRestoreTerminalOwner, setTerminalOwner, trackTerminalOwners } from '../../utils/terminal-owners';
import { getCommandStatus, isTrackedCommandLine, setCommandStatus, shouldNotify, toFinishedStatus, trackCommandStatus } from '../../utils/command-status';
import { isPortOpen, parseWaitFor, planWaits } from '../../utils/wait-for';
import { activeSessionByNameAsync } from '../../commands/activeSessionByNameAsync';
import { activeAsync } from '../../commands/activeAsync';
import { sendToCurrentTerminalActivityAsync } from '../../commands/terminalCommandActivityAsync';
import { applyGlobalJoinOperator, getDefaultJoinOperator } from '../../utils/join-operator-merge';
import { importAsync } from '../../commands/importAsync';
import { constants } from '../../utils/constants';
import { mergeSavedSession } from '../../commands/saveAsync';
import { getResolvedCommandLine } from '../../utils/terminal-commands';
import { applyGlobalVariables, mergeScopeConfigurations, resolveRelativeCwdDeep } from '../../utils/scope-merge';

const EXTENSION_ID = 'zbigniewpowroznik.terminal-organizer-vscode';
const LATEST_SCHEMA_URI = 'terminal-organizer-vscode-schema:/v11/terminal-organizer-vscode.json';

// On a busy machine VS Code sometimes replaces a new terminal's name with its
// process name (e.g. "powershell"), so tests look for the name it was created with.
const createdName = (terminal: vscode.Terminal) => terminal.creationOptions.name ?? terminal.name;

suite('Terminal Organizer Extension Test Suite', () => {
    vscode.window.showInformationMessage('Start all tests.');

    test('Extension should be present', () => {
        assert.ok(vscode.extensions.getExtension(EXTENSION_ID));
    });

    test('Extension should activate', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        await ext!.activate();
        assert.strictEqual(ext!.isActive, true);
    });

    test('Commands should be registered', async () => {
        const commands = await vscode.commands.getCommands(true);
        const expected = [
            'terminal-organizer-vscode.generate',
            'terminal-organizer-vscode.open',
            'terminal-organizer-vscode.active',
            'terminal-organizer-vscode.save',
            'terminal-organizer-vscode.remove',
            'terminal-organizer-vscode.migrate',
            'terminal-organizer-vscode.clear-all',
            'terminal-organizer-vscode.abort-all',
            'terminal-organizer-vscode.kill-all',
            'terminal-organizer-vscode.run-terminal-by-name'
        ];
        expected.forEach((cmd) => {
            assert.ok(commands.includes(cmd), `Missing command: ${cmd}`);
        });
    });

    test('Activity view container should be contributed', () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        const viewsContainers = ext?.packageJSON?.contributes?.viewsContainers?.activitybar ?? [];
        assert.ok(
            viewsContainers.some((c: { id: string }) => c.id === 'terminalOrganizerActivitybar'),
            'terminalOrganizerActivitybar view container is not contributed'
        );
    });

    test('Bundled sessions.json schema should be resolvable and valid', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        await ext!.activate();

        const schemaUri = vscode.Uri.parse(LATEST_SCHEMA_URI);
        const doc = await vscode.workspace.openTextDocument(schemaUri);
        const schema = JSON.parse(doc.getText());

        assert.strictEqual(schema.$schema, 'http://json-schema.org/draft-07/schema#');
        assert.ok(schema.definitions?.terminalItem?.properties?.disabled, 'definitions.terminalItem is missing the "disabled" property');
    });

    test('Bundled schema defines "environments"/"environmentItem" and the top-level "activeEnvironment" property', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        await ext!.activate();

        const schemaUri = vscode.Uri.parse(LATEST_SCHEMA_URI);
        const doc = await vscode.workspace.openTextDocument(schemaUri);
        const schema = JSON.parse(doc.getText());

        assert.ok(schema.definitions?.environments, 'definitions.environments is missing');
        assert.ok(schema.definitions?.environmentItem, 'definitions.environmentItem is missing');
        assert.ok(
            schema.definitions?.environmentItem?.properties?.inherits,
            'definitions.environmentItem is missing the "inherits" property'
        );
        assert.ok(
            schema.definitions['terminal-organizer-vscode'].properties.activeEnvironment,
            'top-level "activeEnvironment" property is missing'
        );
        assert.strictEqual(
            schema.definitions['terminal-organizer-vscode'].properties.environments.$ref,
            '#/definitions/environments'
        );
    });

    test('jsonValidation contribution should point at the bundled schema', () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        const jsonValidation = ext?.packageJSON?.contributes?.jsonValidation ?? [];
        assert.ok(
            jsonValidation.some(
                (v: { fileMatch: string; url: string }) =>
                    v.fileMatch === '/.vscode/sessions.json' && v.url === './schema/terminal-organizer-vscode.json'
            ),
            'jsonValidation entry for .vscode/sessions.json is missing or incorrect'
        );
    });

    test('Migrate command rewrites an old $schema to the bundled schema URI', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        await ext!.activate();

        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        assert.ok(workspaceFolder, 'No workspace folder is open - runTest.ts must launch with a workspace path');

        const vscodeDir = path.join(workspaceFolder!.uri.fsPath, '.vscode');
        const sessionFilePath = path.join(vscodeDir, 'sessions.json');
        fs.mkdirSync(vscodeDir, { recursive: true });
        fs.writeFileSync(
            sessionFilePath,
            JSON.stringify(
                {
                    $schema: 'https://cdn.statically.io/gh/nguyenngoclongdev/cdn/main/schema/v9/terminal-keeper.json',
                    active: 'default',
                    theme: 'default',
                    sessions: { default: [{ name: 'hello', commands: ['echo hello'] }] }
                },
                null,
                2
            )
        );

        await vscode.commands.executeCommand('terminal-organizer-vscode.migrate');

        const migrated = JSON.parse(fs.readFileSync(sessionFilePath, 'utf8'));
        assert.strictEqual(migrated.$schema, LATEST_SCHEMA_URI);
    });

    test('Variable commands should be registered', async () => {
        const commands = await vscode.commands.getCommands(true);
        assert.ok(commands.includes('terminal-organizer-vscode.add-variable-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.edit-variable-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.remove-variable-activity'));
    });

    test('Environment commands should be registered', async () => {
        const commands = await vscode.commands.getCommands(true);
        assert.ok(commands.includes('terminal-organizer-vscode.add-environment-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.remove-environment-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.set-active-environment-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.add-environment-variable-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.edit-environment-variable-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.remove-environment-variable-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.assign-session-environments-activity'));
        assert.ok(commands.includes('terminal-organizer-vscode.assign-terminal-environments-activity'));
    });

    test('substituteVariable replaces ${variable:NAME} with the matching value', () => {
        const variables = { projectRoot: 'H:/Repozytoria/vsc-terminal/final' };
        assert.strictEqual(
            substituteVariable('${variable:projectRoot}/dist', variables),
            'H:/Repozytoria/vsc-terminal/final/dist'
        );
        assert.strictEqual(substituteVariable('no placeholder here', variables), 'no placeholder here');
        assert.strictEqual(
            substituteVariable('${variable:missing}', variables),
            '${variable:missing}',
            'An unknown variable name should be left untouched, not silently emptied'
        );
    });

    test('substituteVariablesDeep resolves placeholders inside nested terminal item fields', () => {
        const variables = { root: '/workspace/app' };
        const terminalItem = {
            name: 'build',
            cwd: '${variable:root}',
            commands: ['cd ${variable:root}/src', 'npm run build'],
            env: { PROJECT_ROOT: '${variable:root}' },
            disabled: false
        };
        const resolved = substituteVariablesDeep(terminalItem, variables);
        assert.strictEqual(resolved.cwd, '/workspace/app');
        assert.deepStrictEqual(resolved.commands, ['cd /workspace/app/src', 'npm run build']);
        assert.strictEqual(resolved.env.PROJECT_ROOT, '/workspace/app');
        assert.strictEqual(resolved.disabled, false, 'non-string fields must pass through unchanged');
        // The original object must not be mutated - callers still hold a
        // reference to the raw session data loaded from sessions.json.
        assert.strictEqual(terminalItem.cwd, '${variable:root}');
    });

    test('substituteVariablesDeep is a no-op when no variables are defined', () => {
        const terminalItem = { name: 'build', cwd: '${variable:root}' };
        assert.strictEqual(substituteVariablesDeep(terminalItem, undefined), terminalItem);
        assert.strictEqual(substituteVariablesDeep(terminalItem, {}), terminalItem);
    });

    test('A "variable" key can be added to a sessions.json that never had one', async () => {
        // Configuration.save()/update() only ever patches keys that already
        // exist in the file, so it can never introduce a wholly new
        // top-level key. addVariableAsync/editVariableAsync/removeVariableAsync
        // work around this by reading+writing the raw file directly via
        // Configuration.getSessionConfiguration()/writeSessionFile() - this
        // reproduces that exact read-merge-write shape without importing the
        // Configuration module itself (it carries pre-existing type errors -
        // see CLAUDE.md - that would otherwise leak into this test-only
        // tsconfig's compilation).
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        assert.ok(workspaceFolder, 'No workspace folder is open - runTest.ts must launch with a workspace path');

        const vscodeDir = path.join(workspaceFolder!.uri.fsPath, '.vscode');
        const sessionFilePath = path.join(vscodeDir, 'sessions.json');
        fs.mkdirSync(vscodeDir, { recursive: true });
        const fixture = {
            $schema: LATEST_SCHEMA_URI,
            active: 'default',
            theme: 'default',
            sessions: { default: [{ name: 'hello', commands: ['echo hello'] }] }
        };
        fs.writeFileSync(sessionFilePath, JSON.stringify(fixture));

        const currentContent = JSON.parse(fs.readFileSync(sessionFilePath, 'utf8'));
        assert.strictEqual(currentContent.variable, undefined, 'fixture should start without a "variable" key');
        fs.writeFileSync(
            sessionFilePath,
            JSON.stringify({ ...currentContent, variable: { root: '/workspace/app' } })
        );

        const updated = JSON.parse(fs.readFileSync(sessionFilePath, 'utf8'));
        assert.deepStrictEqual(updated.variable, { root: '/workspace/app' });
        assert.deepStrictEqual(updated.sessions, fixture.sessions, 'unrelated fields must survive untouched');
    });

    test('"environments" and "activeEnvironment" keys can be added to a sessions.json that never had them', async () => {
        // Same read-merge-write shape as addVariableAsync/etc. (see the test
        // above) - addEnvironmentAsync/setActiveEnvironmentAsync/etc. write
        // through Configuration.getSessionConfiguration()/writeSessionFile()
        // directly for the same reason: Configuration.save()/update() can
        // only patch keys that already exist in the file.
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        assert.ok(workspaceFolder, 'No workspace folder is open - runTest.ts must launch with a workspace path');

        const vscodeDir = path.join(workspaceFolder!.uri.fsPath, '.vscode');
        const sessionFilePath = path.join(vscodeDir, 'sessions.json');
        fs.mkdirSync(vscodeDir, { recursive: true });
        const fixture = {
            $schema: LATEST_SCHEMA_URI,
            active: 'default',
            theme: 'default',
            sessions: { default: [{ name: 'hello', commands: ['echo hello'] }] }
        };
        fs.writeFileSync(sessionFilePath, JSON.stringify(fixture));

        const currentContent = JSON.parse(fs.readFileSync(sessionFilePath, 'utf8'));
        assert.strictEqual(currentContent.environments, undefined, 'fixture should start without an "environments" key');
        assert.strictEqual(currentContent.activeEnvironment, undefined, 'fixture should start without an "activeEnvironment" key');
        fs.writeFileSync(
            sessionFilePath,
            JSON.stringify({
                ...currentContent,
                environments: { java11: { JAVA_HOME: 'C:\\java11', PATH: '${variable:javaHome}\\bin;${env:PATH}' } },
                activeEnvironment: 'java11'
            })
        );

        const updated = JSON.parse(fs.readFileSync(sessionFilePath, 'utf8'));
        assert.deepStrictEqual(updated.environments, {
            java11: { JAVA_HOME: 'C:\\java11', PATH: '${variable:javaHome}\\bin;${env:PATH}' }
        });
        assert.strictEqual(updated.activeEnvironment, 'java11');
        assert.deepStrictEqual(updated.sessions, fixture.sessions, 'unrelated fields must survive untouched');
    });

    test('resolveVscodeVariable resolves ${workspaceFolder}, ${userHome} and ${env:NAME}', () => {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        assert.ok(workspaceFolder, 'No workspace folder is open - runTest.ts must launch with a workspace path');

        assert.strictEqual(
            resolveVscodeVariable('${workspaceFolder}/src'),
            `${workspaceFolder!.uri.fsPath}/src`
        );
        assert.strictEqual(resolveVscodeVariable('${userHome}'), os.homedir());

        process.env.TERMINAL_KEEPER_TEST_VAR = 'test-value';
        assert.strictEqual(resolveVscodeVariable('${env:TERMINAL_KEEPER_TEST_VAR}'), 'test-value');
        delete process.env.TERMINAL_KEEPER_TEST_VAR;

        assert.strictEqual(
            resolveVscodeVariable('${env:TERMINAL_KEEPER_DOES_NOT_EXIST}'),
            '${env:TERMINAL_KEEPER_DOES_NOT_EXIST}',
            'An unset env var should be left untouched, not silently emptied'
        );
        assert.strictEqual(
            resolveVscodeVariable('${variable:projectRoot}'),
            '${variable:projectRoot}',
            'Custom ${variable:NAME} placeholders are a separate pass and must be left alone here'
        );
    });

    test('resolveVscodeVariablesDeep lets a "variable" value reference ${workspaceFolder}, then substituteVariablesDeep applies it to a session field', () => {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        assert.ok(workspaceFolder);

        const rawVariable = { root: '${workspaceFolder}/src' };
        const resolvedVariable = resolveVscodeVariablesDeep(rawVariable);
        assert.strictEqual(resolvedVariable.root, `${workspaceFolder!.uri.fsPath}/src`);

        const terminalItem = { name: 'build', cwd: '${variable:root}' };
        const finalItem = substituteVariablesDeep(terminalItem, resolvedVariable);
        assert.strictEqual(finalItem.cwd, `${workspaceFolder!.uri.fsPath}/src`);
    });

    test('applyEnvironmentToTerminals fills in missing keys from the active environment but lets the terminal\'s own env win on conflicts', () => {
        const environmentVariables = {
            JAVA_HOME: 'C:\\java8',
            MAVEN_HOME: 'C:\\maven',
            PATH: '${variable:javaHome}\\bin;${env:PATH}'
        };
        const terminalItem = {
            name: 'build',
            commands: ['mvn install'],
            env: { JAVA_HOME: 'C:\\java11', ILE_ELEMENTO: '10' }
        };

        const merged = applyEnvironmentToTerminals(terminalItem, environmentVariables);

        assert.deepStrictEqual(merged.env, {
            JAVA_HOME: 'C:\\java11', // the terminal's own value wins over the environment's
            MAVEN_HOME: 'C:\\maven', // filled in from the environment - the terminal didn't define it
            PATH: '${variable:javaHome}\\bin;${env:PATH}', // filled in from the environment
            ILE_ELEMENTO: '10' // terminal-only key, untouched
        });
        // The original object must not be mutated - callers still hold a
        // reference to the raw session data loaded from sessions.json.
        assert.deepStrictEqual(terminalItem.env, { JAVA_HOME: 'C:\\java11', ILE_ELEMENTO: '10' });
    });

    test('applyEnvironmentToTerminals adds the whole environment when a terminal defines no env at all', () => {
        const environmentVariables = { JAVA_HOME: 'C:\\java8' };
        const terminalItem = { name: 'build', commands: ['mvn install'] };

        const merged = applyEnvironmentToTerminals(terminalItem, environmentVariables);

        assert.deepStrictEqual(merged.env, { JAVA_HOME: 'C:\\java8' });
    });

    test('applyEnvironmentToTerminals is a no-op when there is no active environment', () => {
        const terminalItem = { name: 'build', env: { FOO: 'bar' } };
        assert.strictEqual(applyEnvironmentToTerminals(terminalItem, undefined), terminalItem);
        assert.strictEqual(applyEnvironmentToTerminals(terminalItem, {}), terminalItem);
    });

    test('applyEnvironmentToTerminals recurses into standalone terminals and split-terminal groups alike', () => {
        const environmentVariables = { JAVA_HOME: 'C:\\java8' };
        const session: any[] = [
            { name: 'standalone', commands: [''] },
            [
                { name: 'left', commands: [''], env: { JAVA_HOME: 'C:\\java11' } },
                { name: 'right', commands: [''] }
            ]
        ];

        const merged = applyEnvironmentToTerminals(session, environmentVariables);

        assert.deepStrictEqual(merged[0].env, { JAVA_HOME: 'C:\\java8' });
        assert.deepStrictEqual(merged[1][0].env, { JAVA_HOME: 'C:\\java11' }, 'the split terminal\'s own env must still win');
        assert.deepStrictEqual(merged[1][1].env, { JAVA_HOME: 'C:\\java8' });
    });

    test('An active environment merged into a terminal has its ${variable:NAME} and ${env:NAME} placeholders resolved by the same pipeline as session fields', () => {
        const variable = { javaHome: 'C:\\Program Files\\Java\\jdk-17' };
        process.env.TERMINAL_KEEPER_TEST_PATH = 'C:\\Windows\\System32';
        try {
            const environmentVariables = {
                JAVA_HOME: '${variable:javaHome}',
                PATH: '${variable:javaHome}\\bin;${env:TERMINAL_KEEPER_TEST_PATH}'
            };
            const terminalItem = { name: 'build', commands: ['mvn install'] };

            const merged = applyEnvironmentToTerminals(terminalItem, environmentVariables);
            const resolved = substituteVariablesDeep(resolveVscodeVariablesDeep(merged), resolveVscodeVariablesDeep(variable));

            assert.strictEqual(resolved.env.JAVA_HOME, 'C:\\Program Files\\Java\\jdk-17');
            assert.strictEqual(resolved.env.PATH, 'C:\\Program Files\\Java\\jdk-17\\bin;C:\\Windows\\System32');
        } finally {
            delete process.env.TERMINAL_KEEPER_TEST_PATH;
        }
    });

    test('resolveEnvironmentVariables merges an "inherits" chain with later entries winning, then lets the environment\'s own variables win over all of them', () => {
        const environments = {
            base: { PATH: 'base-path', ONLY_BASE: '1' },
            logging: { LOG_LEVEL: 'info' },
            verboseLogging: { LOG_LEVEL: 'debug' },
            java17: {
                inherits: ['base', 'logging', 'verboseLogging'],
                JAVA_HOME: 'C:\\java17'
            }
        };

        const resolved = resolveEnvironmentVariables(environments, 'java17');

        assert.deepStrictEqual(resolved, {
            PATH: 'base-path',
            ONLY_BASE: '1',
            LOG_LEVEL: 'debug', // verboseLogging is later in the list than logging, so it wins
            JAVA_HOME: 'C:\\java17'
        });
    });

    test('resolveEnvironmentVariables lets an environment\'s own variables override anything inherited, even for keys also set by a parent', () => {
        const environments = {
            base: { JAVA_HOME: 'C:\\java8', PATH: 'base-path' },
            java17: { inherits: ['base'], JAVA_HOME: 'C:\\java17' }
        };

        const resolved = resolveEnvironmentVariables(environments, 'java17');

        assert.deepStrictEqual(resolved, { JAVA_HOME: 'C:\\java17', PATH: 'base-path' });
    });

    test('resolveEnvironmentVariables resolves a multi-level inheritance chain recursively', () => {
        const environments = {
            base: { A: 'base' },
            mid: { inherits: ['base'], B: 'mid' },
            top: { inherits: ['mid'], C: 'top' }
        };

        assert.deepStrictEqual(resolveEnvironmentVariables(environments, 'top'), { A: 'base', B: 'mid', C: 'top' });
    });

    test('resolveEnvironmentVariables is cycle-safe and does not hang or throw on a circular "inherits" chain', () => {
        const environments = {
            a: { inherits: ['b'], A: '1' },
            b: { inherits: ['a'], B: '2' }
        };

        assert.deepStrictEqual(resolveEnvironmentVariables(environments, 'a'), { A: '1', B: '2' });
    });

    test('resolveEnvironmentVariables returns an empty object for a missing or empty environment name', () => {
        assert.deepStrictEqual(resolveEnvironmentVariables({ base: { A: '1' } }, ''), {});
        assert.deepStrictEqual(resolveEnvironmentVariables({ base: { A: '1' } }, 'doesNotExist'), {});
        assert.deepStrictEqual(resolveEnvironmentVariables(undefined, 'base'), {});
    });

    test('hasCircularInheritance detects direct and indirect cycles but not diamond-shaped inheritance', () => {
        assert.strictEqual(
            hasCircularInheritance({ a: { inherits: ['a'] } }, 'a'),
            true,
            'an environment listing itself is a direct cycle'
        );
        assert.strictEqual(
            hasCircularInheritance({ a: { inherits: ['b'] }, b: { inherits: ['a'] } }, 'a'),
            true,
            'two environments inheriting from each other is an indirect cycle'
        );
        assert.strictEqual(
            hasCircularInheritance(
                { base: {}, a: { inherits: ['base'] }, b: { inherits: ['base'] }, top: { inherits: ['a', 'b'] } },
                'top'
            ),
            false,
            'a diamond (top -> a,b -> base) is not a cycle even though "base" is reached twice'
        );
    });

    test('resolveMaskedVariableNames returns an environment\'s own "mask" list and unions it with masks inherited through "inherits"', () => {
        const environments = {
            base: { API_KEY: 'secret', mask: ['API_KEY'] },
            java17: { inherits: ['base'], JAVA_HOME: 'C:\\java17', TOKEN: 'secret2', mask: ['TOKEN'] }
        };

        const resolved = resolveMaskedVariableNames(environments, 'java17');

        assert.strictEqual(resolved.has('API_KEY'), true, 'mask inherited from "base" should still apply');
        assert.strictEqual(resolved.has('TOKEN'), true, 'the environment\'s own "mask" entry should apply');
        assert.strictEqual(resolved.has('JAVA_HOME'), false);
    });

    test('resolveMaskedVariableNames is cycle-safe and returns an empty set for a missing environment', () => {
        const environments = {
            a: { inherits: ['b'], mask: ['A'] },
            b: { inherits: ['a'], mask: ['B'] }
        };

        const resolved = resolveMaskedVariableNames(environments, 'a');
        assert.strictEqual(resolved.has('A'), true);
        assert.strictEqual(resolved.has('B'), true);
        assert.deepStrictEqual(resolveMaskedVariableNames(environments, 'doesNotExist'), new Set());
        assert.deepStrictEqual(resolveMaskedVariableNames(undefined, 'a'), new Set());
    });

    test('swapAdjacent swaps an item with its previous/next neighbor and reports whether anything changed', () => {
        const upward = ['a', 'b', 'c'];
        assert.strictEqual(swapAdjacent(upward, 1, -1), true);
        assert.deepStrictEqual(upward, ['b', 'a', 'c']);

        const downward = ['a', 'b', 'c'];
        assert.strictEqual(swapAdjacent(downward, 1, 1), true);
        assert.deepStrictEqual(downward, ['a', 'c', 'b']);
    });

    test('swapAdjacent is a no-op at the boundaries of the array', () => {
        const atStart = ['a', 'b', 'c'];
        assert.strictEqual(swapAdjacent(atStart, 0, -1), false);
        assert.deepStrictEqual(atStart, ['a', 'b', 'c']);

        const atEnd = ['a', 'b', 'c'];
        assert.strictEqual(swapAdjacent(atEnd, 2, 1), false);
        assert.deepStrictEqual(atEnd, ['a', 'b', 'c']);

        assert.strictEqual(swapAdjacent(['solo'], 0, -1), false);
        assert.strictEqual(swapAdjacent(undefined, 0, -1), false);
    });

    test('mergeImportedTerminals replaces an existing standalone terminal by name and appends genuinely new ones', () => {
        const previousItems = [
            { name: 'build', commands: ['old build command'] },
            { name: 'test', commands: ['old test command'] }
        ];
        const importedItems = [
            { name: 'build', commands: ['new build command'], cwd: '/repo' },
            { name: 'lint', commands: ['npm run lint'] }
        ];

        const merged = mergeImportedTerminals(previousItems, importedItems);

        assert.deepStrictEqual(merged, [
            { name: 'build', commands: ['new build command'], cwd: '/repo' },
            { name: 'test', commands: ['old test command'] },
            { name: 'lint', commands: ['npm run lint'] }
        ]);
    });

    test('mergeImportedTerminals replaces a terminal inside a split-terminal group in place, keeping it in the group', () => {
        const previousItems = [
            [
                { name: 'server', commands: ['old server command'] },
                { name: 'client', commands: ['old client command'] }
            ]
        ];
        const importedItems = [{ name: 'server', commands: ['new server command'] }];

        const merged = mergeImportedTerminals(previousItems, importedItems);

        assert.deepStrictEqual(merged, [
            [
                { name: 'server', commands: ['new server command'] },
                { name: 'client', commands: ['old client command'] }
            ]
        ]);
    });

    test('buildCommands (tasks.json) extracts shell tasks, tolerates comments, and synthesizes "npm run <script>" for npm-type tasks', () => {
        const contents = `{
            // a comment that should be ignored
            "version": "2.0.0",
            "tasks": [
                { "label": "build", "type": "shell", "command": "echo", "args": ["building"] },
                { "label": "build-script", "type": "npm", "script": "build" },
                { "type": "shell", "command": "echo no-label" }
            ],
        }`;

        const scripts = buildTasksCommands(contents);

        assert.deepStrictEqual(scripts, {
            build: ['echo building'],
            'build-script': ['npm run build']
        });
    });

    test('applyTerminalFieldUpdate sets a field, and clears it (deletes the key) when given an empty/undefined value', () => {
        const terminal = { name: 'build', commands: ['npm run build'], color: 'terminal.ansiGreen' };

        const withNewColor = applyTerminalFieldUpdate(terminal, 'color', 'terminal.ansiRed');
        assert.strictEqual(withNewColor.color, 'terminal.ansiRed');
        assert.strictEqual(terminal.color, 'terminal.ansiGreen', 'the original terminal object must not be mutated');

        const withClearedColor = applyTerminalFieldUpdate(terminal, 'color', undefined);
        assert.strictEqual('color' in withClearedColor, false);

        const withClearedIcon = applyTerminalFieldUpdate(terminal, 'icon', '');
        assert.strictEqual('icon' in withClearedIcon, false);
    });

    test('describeField renders a human-readable preview for each terminal field type', () => {
        const terminal = {
            name: 'build',
            commands: ['npm install', 'npm run build'],
            disabled: true,
            autoExecuteCommands: false,
            env: { NODE_ENV: 'production' },
            color: 'terminal.ansiGreen'
        };

        assert.strictEqual(describeField(terminal, 'commands'), 'npm install | npm run build');
        assert.strictEqual(describeField(terminal, 'shellArgs'), '(none)', 'an unset array field falls back to "(none)"');
        assert.strictEqual(describeField(terminal, 'disabled'), 'Yes');
        assert.strictEqual(describeField(terminal, 'autoExecuteCommands'), 'No');
        assert.strictEqual(describeField(terminal, 'env'), '{"NODE_ENV":"production"}');
        assert.strictEqual(describeField(terminal, 'icon'), '(theme default)', 'an unset color/icon falls back to "(theme default)"');
        assert.strictEqual(describeField(terminal, 'cwd'), '(not set)', 'any other unset field falls back to "(not set)"');
    });

    test('validateJsonStringArray accepts a JSON array of strings and rejects anything else', () => {
        assert.strictEqual(validateJsonStringArray('["a", "b"]'), '');
        assert.strictEqual(validateJsonStringArray('[]'), '');
        assert.notStrictEqual(validateJsonStringArray('not json'), '');
        assert.notStrictEqual(validateJsonStringArray('{"a": "b"}'), '', 'an object is not an array');
        assert.notStrictEqual(validateJsonStringArray('[1, 2]'), '', 'array items must be strings');
    });

    test('validateJsonStringRecord accepts a JSON object of string values and rejects anything else', () => {
        assert.strictEqual(validateJsonStringRecord('{"NAME": "value"}'), '');
        assert.strictEqual(validateJsonStringRecord('{}'), '');
        assert.notStrictEqual(validateJsonStringRecord('not json'), '');
        assert.notStrictEqual(validateJsonStringRecord('["a", "b"]'), '', 'an array is not an object');
        assert.notStrictEqual(validateJsonStringRecord('{"NAME": 1}'), '', 'object values must be strings');
        assert.notStrictEqual(validateJsonStringRecord('null'), '', 'null is not an object');
    });

    test('toggleMask adds a variable name to the mask list, and removes it again on a second toggle', () => {
        const afterFirstToggle = toggleMask(undefined, 'API_KEY');
        assert.deepStrictEqual(afterFirstToggle, ['API_KEY']);

        const afterSecondToggle = toggleMask(afterFirstToggle, 'API_KEY');
        assert.deepStrictEqual(afterSecondToggle, []);

        assert.deepStrictEqual(toggleMask(['API_KEY'], 'TOKEN'), ['API_KEY', 'TOKEN']);
    });

    test('Bundled schema defines "mask" on environmentItem', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        await ext!.activate();

        const schemaUri = vscode.Uri.parse(LATEST_SCHEMA_URI);
        const doc = await vscode.workspace.openTextDocument(schemaUri);
        const schema = JSON.parse(doc.getText());

        assert.ok(schema.definitions?.environmentItem?.properties?.mask, 'definitions.environmentItem is missing the "mask" property');
    });

    test('The generated configuration template starts with a single empty "default" session', () => {
        assert.deepStrictEqual(configurationTemplate.sessions, { default: [] });
    });

    test('Multi-root settings are contributed with sensible defaults', () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        const properties = ext!.packageJSON.contributes.configuration.properties;
        assert.deepStrictEqual(properties['terminal-organizer-vscode.sessionFileLocations'].default, ['.vscode/sessions.json', 'sessions.json']);
        assert.strictEqual(properties['terminal-organizer-vscode.multiRootMode'].default, 'separate');
        assert.strictEqual(properties['terminal-organizer-vscode.theme'].scope, 'resource');
    });

    test('mergeScopeConfigurations merges variable/environments with the folder winning, and fills only unset options', () => {
        const base = {
            theme: 'neon',
            noClear: true,
            joinOperator: '&&',
            activeEnvironment: 'dev',
            variable: { javaHome: '/opt/java', prj: '/ws' },
            environments: { dev: { A: '1' }, prod: { A: '2' } },
            sessions: { shared: [{ name: 'ws' }] }
        };
        const own = {
            theme: 'tribe',
            joinOperator: '',
            variable: { prj: '/ws/backend' },
            environments: { dev: { B: '3' } },
            sessions: { default: [{ name: 'api' }] }
        };
        const merged = mergeScopeConfigurations(base, own);
        assert.strictEqual(merged.theme, 'tribe');
        assert.strictEqual(merged.noClear, true);
        assert.strictEqual(merged.joinOperator, '&&');
        assert.strictEqual(merged.activeEnvironment, 'dev');
        assert.deepStrictEqual(merged.variable, { javaHome: '/opt/java', prj: '/ws/backend' });
        assert.deepStrictEqual(merged.environments, { dev: { B: '3' }, prod: { A: '2' } });
        assert.deepStrictEqual(merged.sessions, { default: [{ name: 'api' }] }, 'sessions must never be merged across scopes');
        assert.deepStrictEqual(own.variable, { prj: '/ws/backend' }, 'the folder configuration must not be mutated');
    });

    test('mergeScopeConfigurations is a no-op without a base configuration', () => {
        const own = { theme: 'tribe', sessions: { default: [] } };
        assert.deepStrictEqual(mergeScopeConfigurations(undefined, own), own);
    });

    test('resolveRelativeCwdDeep makes relative cwds absolute against the scope folder, in standalone and split terminals', () => {
        const folder = path.join(os.tmpdir(), 'backend');
        const absolute = path.join(os.tmpdir(), 'elsewhere');
        const session: any[] = [
            { name: 'a', cwd: 'src' },
            [{ name: 'b', cwd: absolute }, { name: 'c' }]
        ];
        const resolved = resolveRelativeCwdDeep(session, folder);
        assert.strictEqual(resolved[0].cwd, path.join(folder, 'src'));
        assert.strictEqual(resolved[1][0].cwd, absolute);
        assert.strictEqual(resolved[1][1].cwd, undefined, 'a missing cwd is left alone unless fillMissing is set');
        assert.strictEqual((session[0] as any).cwd, 'src', 'the input must not be mutated');

        const filled = resolveRelativeCwdDeep(session, folder, true);
        assert.strictEqual(filled[1][1].cwd, folder);
    });

    test('resolveVscodeVariable resolves a bare ${workspaceFolder} to the given scope folder', () => {
        const folder = path.join(os.tmpdir(), 'frontend');
        assert.strictEqual(resolveVscodeVariable('${workspaceFolder}/src', folder), `${folder}/src`);
        assert.strictEqual(resolveVscodeVariable('${workspaceFolderBasename}', folder), 'frontend');
    });

    test('applyGlobalVariables puts global variables under a project\'s own ones without touching anything else', () => {
        const own = { theme: 'tribe', variable: { prj: '/own' }, sessions: { default: [] } };
        const merged = applyGlobalVariables(own, { javaHome: '/opt/java', prj: '/global' });
        assert.deepStrictEqual(merged.variable, { javaHome: '/opt/java', prj: '/own' });
        assert.strictEqual(merged.theme, 'tribe');
        assert.deepStrictEqual(own.variable, { prj: '/own' }, 'the configuration must not be mutated');
        assert.deepStrictEqual(applyGlobalVariables({ sessions: {} }, { a: '1' }).variable, { a: '1' });
        assert.strictEqual(applyGlobalVariables(own, {}), own);
    });

    test('globalVariables is contributed as an application-scoped (user-only) setting', () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        const setting = ext!.packageJSON.contributes.configuration.properties['terminal-organizer-vscode.globalVariables'];
        assert.ok(setting, 'globalVariables setting is missing');
        assert.strictEqual(setting.scope, 'application');
        assert.deepStrictEqual(setting.default, {});
    });

    test('resolveVariableReferences resolves variables that reference other variables, to any depth', () => {
        const resolved = resolveVariableReferences({
            javaBin: '${variable:javaHome}/bin',
            javaHome: '${variable:tools}/jdk',
            tools: 'C:/tools',
            plain: 'x'
        });
        assert.deepStrictEqual(resolved, { javaBin: 'C:/tools/jdk/bin', javaHome: 'C:/tools/jdk', tools: 'C:/tools', plain: 'x' });
    });

    test('resolveVariableReferences leaves cyclic and unknown references as-is instead of looping', () => {
        const resolved = resolveVariableReferences({ a: '${variable:b}!', b: '${variable:a}?', c: '${variable:missing}', self: '${variable:self}' });
        assert.strictEqual(resolved.c, '${variable:missing}');
        assert.strictEqual(resolved.self, '${variable:self}');
        assert.ok(resolved.a.includes('${variable:'), 'a cycle keeps a literal reference');
        assert.ok(resolved.b.includes('${variable:'), 'a cycle keeps a literal reference');
    });

    test('substituteVariablesDeep applies nested variable references to session fields', () => {
        const session = [{ name: 'build', cwd: '${variable:javaBin}', commands: ['${variable:javaBin}/java -version'] }];
        const result = substituteVariablesDeep(session, { javaHome: '/opt/jdk', javaBin: '${variable:javaHome}/bin' });
        assert.strictEqual(result[0].cwd, '/opt/jdk/bin');
        assert.deepStrictEqual(result[0].commands, ['/opt/jdk/bin/java -version']);
    });

    test('globalVariables can be written to and read back from the user settings', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        await ext!.activate();
        const config = () => vscode.workspace.getConfiguration('terminal-organizer-vscode');
        const previous = config().inspect('globalVariables')?.globalValue;
        try {
            await config().update('globalVariables', { testVar: 'C:/test' }, vscode.ConfigurationTarget.Global);
            assert.deepStrictEqual(config().inspect('globalVariables')?.globalValue, { testVar: 'C:/test' });
        } finally {
            await config().update('globalVariables', previous, vscode.ConfigurationTarget.Global);
        }
    });

    test('A global variable is listed only in "Global Variables", not in the project "Variables" group (also after the project variable is removed)', async () => {
        const workspaceFolder = vscode.workspace.workspaceFolders![0];
        const sessionFilePath = path.join(workspaceFolder.uri.fsPath, '.vscode', 'sessions.json');
        const original = fs.existsSync(sessionFilePath) ? fs.readFileSync(sessionFilePath, 'utf8') : undefined;
        const config = () => vscode.workspace.getConfiguration('terminal-organizer-vscode');
        const previousGlobals = config().inspect('globalVariables')?.globalValue;
        const labelsOf = (items: any[] | undefined) => (items || []).map((i) => `${i.label}`);
        try {
            fs.mkdirSync(path.dirname(sessionFilePath), { recursive: true });
            fs.writeFileSync(sessionFilePath, JSON.stringify({ sessions: { default: [] }, variable: { javaHome21: 'C:/own', other: 'x' } }));
            await config().update('globalVariables', { javaHome21: 'C:/global' }, vscode.ConfigurationTarget.Global);
            // The sample workspace has nested projects (prj2, smieszny_project);
            // keep it a single scope so the groups render at the top level.
            await config().update('nestedProjectsScanDepth', 0, vscode.ConfigurationTarget.Workspace);
            await Configuration.initialize();
            const provider = new TreeProvider();

            let top = await provider.getChildren(undefined);
            let variables = top.find((i: any) => i.label === 'Variables');
            assert.deepStrictEqual(labelsOf(variables?.children).sort(), ['javaHome21', 'other']);

            // Remove the project's own javaHome21 - the global one must not take its place in the project group.
            fs.writeFileSync(sessionFilePath, JSON.stringify({ sessions: { default: [] }, variable: { other: 'x' } }));
            top = await provider.getChildren(undefined);
            variables = top.find((i: any) => i.label === 'Variables');
            assert.deepStrictEqual(labelsOf(variables?.children), ['other']);
            const globals = top.find((i: any) => i.label === 'Global Variables');
            assert.deepStrictEqual(labelsOf(globals?.children), ['javaHome21']);
        } finally {
            await config().update('globalVariables', previousGlobals, vscode.ConfigurationTarget.Global);
            await config().update('nestedProjectsScanDepth', undefined, vscode.ConfigurationTarget.Workspace);
            await Configuration.initialize();
            if (original === undefined) {
                fs.rmSync(sessionFilePath, { force: true });
            } else {
                fs.writeFileSync(sessionFilePath, original);
            }
        }
    });

    test('findEnvironmentSource follows the same precedence as resolveEnvironmentVariables', () => {
        const environments = {
            base: { A: 'base', B: 'base' },
            extra: { B: 'extra', C: 'extra' },
            dev: { inherits: ['base', 'extra'], C: 'dev' }
        };
        assert.strictEqual(findEnvironmentSource(environments, 'dev', 'A'), 'base');
        assert.strictEqual(findEnvironmentSource(environments, 'dev', 'B'), 'extra', 'a later "inherits" entry wins');
        assert.strictEqual(findEnvironmentSource(environments, 'dev', 'C'), 'dev', 'own keys win');
        assert.strictEqual(findEnvironmentSource(environments, 'dev', 'missing'), undefined);
        assert.strictEqual(findEnvironmentSource({ a: { inherits: ['b'] }, b: { inherits: ['a'] } }, 'a', 'X'), undefined, 'cycle-safe');
    });

    test('logLaunch writes launch parameters with their sources when logLaunches is on, and keeps masked values masked', async () => {
        const workspaceFolder = vscode.workspace.workspaceFolders![0];
        const sessionFilePath = path.join(workspaceFolder.uri.fsPath, '.vscode', 'sessions.json');
        const original = fs.existsSync(sessionFilePath) ? fs.readFileSync(sessionFilePath, 'utf8') : undefined;
        const config = () => vscode.workspace.getConfiguration('terminal-organizer-vscode');
        const previousLog = config().inspect('logLaunches')?.globalValue;
        const previousGlobals = config().inspect('globalVariables')?.globalValue;
        const channel = getLogChannel() as any;
        const lines: string[] = [];
        const saved = { appendLine: channel.appendLine, info: channel.info, warn: channel.warn };
        channel.appendLine = (line: string) => lines.push(line);
        channel.info = (line: string) => lines.push(`INFO ${line}`);
        channel.warn = (line: string) => lines.push(`WARN ${line}`);
        try {
            fs.mkdirSync(path.dirname(sessionFilePath), { recursive: true });
            const terminal = { name: 'api', cwd: '${variable:root}', commands: ['run ${variable:tool} ${variable:typo}'], env: { PORT: '3000' } };
            fs.writeFileSync(sessionFilePath, JSON.stringify({
                theme: 'neon',
                activeEnvironment: 'dev',
                variable: { root: workspaceFolder.uri.fsPath, secret: 's3cr3t' },
                environments: { base: { TOKEN: '${variable:secret}', mask: ['TOKEN'] }, dev: { inherits: ['base'], MODE: 'dev' } },
                sessions: { default: [terminal] }
            }));
            await config().update('globalVariables', { tool: 'C:/tools/x' }, vscode.ConfigurationTarget.Global);
            await config().update('logLaunches', true, vscode.ConfigurationTarget.Global);
            await Configuration.initialize();
            const configuration = Configuration.all()[0];
            const effectiveConfig = await configuration.loadEffective();
            const resolved = {
                name: 'api',
                cwd: workspaceFolder.uri.fsPath,
                cwdPath: workspaceFolder.uri.fsPath,
                commands: ['run C:/tools/x ${variable:typo}'],
                env: { TOKEN: 's3cr3t', MODE: 'dev', PORT: '3000' }
            };
            await logLaunch({ configuration, title: 'session "default"', effectiveConfig, rawTerminals: [terminal], resolvedTerminals: [resolved] });
            const text = lines.join('\n');
            assert.ok(text.includes('INFO Launching session "default"'), text);
            assert.ok(/theme=neon \(project/.test(text), 'theme source should be the project sessions.json');
            assert.ok(/tool = C:\/tools\/x\s+← global variables/.test(text), 'global variable source');
            assert.ok(/root = .*← project/.test(text), 'project variable source');
            assert.ok(/typo\s+← NOT DEFINED/.test(text), 'undefined variable is reported');
            assert.ok(/MODE = dev\s+← environment "dev"/.test(text), 'own environment key');
            assert.ok(/TOKEN = ••••••••\s+← environment "base" \(via dev\)/.test(text), 'inherited masked key');
            assert.ok(/PORT = 3000\s+← terminal's own env/.test(text), 'terminal env key');
            assert.ok(!text.includes('s3cr3t'), 'masked values (and the variables feeding them) must not leak into the log');
            assert.ok(text.includes('WARN terminal "api": unresolved placeholders ${variable:typo}'), 'unresolved placeholder warning');

            lines.length = 0;
            await config().update('logLaunches', false, vscode.ConfigurationTarget.Global);
            await logLaunch({ configuration, title: 'session "default"', effectiveConfig, rawTerminals: [terminal], resolvedTerminals: [resolved] });
            assert.strictEqual(lines.length, 0, 'nothing is logged when logLaunches is off');
        } finally {
            Object.assign(channel, saved);
            await config().update('logLaunches', previousLog, vscode.ConfigurationTarget.Global);
            await config().update('globalVariables', previousGlobals, vscode.ConfigurationTarget.Global);
            if (original === undefined) {
                fs.rmSync(sessionFilePath, { force: true });
            } else {
                fs.writeFileSync(sessionFilePath, original);
            }
        }
    });

    test('A terminal description is stored as a string for one line and as an array of lines for several, and read back from either form', () => {
        assert.strictEqual(toStoredDescription('Starts the API'), 'Starts the API');
        assert.deepStrictEqual(toStoredDescription('Line 1\r\nLine 2\n\nLine 4\n\n'), ['Line 1', 'Line 2', '', 'Line 4'], 'CRLF normalized, trailing blank lines dropped, inner blank lines kept');
        assert.strictEqual(toStoredDescription('   \n  '), undefined, 'blank text clears the field');
        assert.strictEqual(getTerminalDescriptionText({ description: ['a', 'b'] }), 'a\nb');
        assert.strictEqual(getTerminalDescriptionText({ description: 'single' }), 'single');
        assert.strictEqual(getTerminalDescriptionText({}), '');
        assert.strictEqual(getTerminalDescriptionText({ description: 42 }), '', 'ignores invalid values');
    });

    test('describeField previews a multi-line description by its first line and the number of remaining lines', () => {
        assert.strictEqual(describeField({ description: ['First', 'Second', 'Third'] }, 'description'), 'First … (+2 more lines)');
        assert.strictEqual(describeField({ description: 'Only line' }, 'description'), 'Only line');
        assert.strictEqual(describeField({}, 'description'), '(not set)');
    });

    test('Bundled schema defines a string-or-lines "description" on terminalItem', async () => {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(LATEST_SCHEMA_URI));
        const description = JSON.parse(doc.getText()).definitions?.terminalItem?.properties?.description;
        assert.ok(description, 'terminalItem.description is missing');
        assert.deepStrictEqual(description.type, ['string', 'array']);
        assert.strictEqual(description.items?.type, 'string');
    });
    test('Assigned environments (session, then terminal) replace the active environment; unassigned terminals keep it', () => {
        const environments = {
            dev: { MODE: 'dev', ACTIVE_ONLY: '1' },
            java8: { JAVA_HOME: 'C:\\java8', MODE: 'java8' },
            logging: { LOG: 'debug', MODE: 'logging', mask: ['LOG'] }
        };
        const session: any[] = [
            { name: 'plain', commands: [] },
            { name: 'own', commands: [], environments: ['logging'], env: { MODE: 'own' } },
            [{ name: 'split', commands: [], environments: ['missing'] }]
        ];

        const withoutSession = applyEnvironmentsToTerminals(session, environments, 'dev', []);
        assert.deepStrictEqual(withoutSession[0].env, { MODE: 'dev', ACTIVE_ONLY: '1' });
        assert.deepStrictEqual(withoutSession[1].env, { LOG: 'debug', MODE: 'own' }, 'terminal env wins, active environment ignored');
        assert.strictEqual(withoutSession[1].environments, undefined, '"environments" is not a terminal option');
        assert.deepStrictEqual(withoutSession[2][0].env, { MODE: 'dev', ACTIVE_ONLY: '1' }, 'unknown names fall back to the active environment');

        const withSession = applyEnvironmentsToTerminals(session, environments, 'dev', ['java8']);
        assert.deepStrictEqual(withSession[0].env, { JAVA_HOME: 'C:\\java8', MODE: 'java8' });
        assert.deepStrictEqual(withSession[1].env, { JAVA_HOME: 'C:\\java8', LOG: 'debug', MODE: 'own' });
        assert.deepStrictEqual(getTerminalEnvironmentNames(environments, session[1], ['java8'], 'dev'), ['java8', 'logging']);
        assert.deepStrictEqual([...resolveEnvironmentListMaskedNames(environments, ['java8', 'logging'])], ['LOG']);
        assert.deepStrictEqual(session[1].environments, ['logging'], 'the raw session must not be mutated');
    });

    test('Bundled schema defines terminalItem.environments and the top-level "sessionEnvironments" property', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        await ext!.activate();

        const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(LATEST_SCHEMA_URI));
        const schema = JSON.parse(doc.getText());
        assert.strictEqual(schema.definitions.terminalItem.properties.environments?.type, 'array');
        assert.ok(schema.definitions['terminal-organizer-vscode'].properties.sessionEnvironments);
    });
    test('"More Actions" (...) lists exactly the right-click menu entries of a session/terminal item', async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext);
        const commandsOf = (contextValue: string) => getItemMenuEntries(ext!.packageJSON, contextValue).map((entry) => entry.command.replace('terminal-organizer-vscode.', ''));
        assert.deepStrictEqual(commandsOf('session-context'), ['assign-session-environments-activity', 'restart-session-activity', 'close-session-activity']);
        assert.deepStrictEqual(commandsOf('terminal-context'), [
            'send-to-new-terminal-activity',
            'send-to-current-terminal-activity',
            'copy-command-activity',
            'navigate-activity',
            'assign-terminal-environments-activity',
            'show-terminal-activity',
            'close-terminal-activity'
        ]);
        assert.deepStrictEqual(commandsOf('variable-context'), [], 'inline-only items get no entries');
        const inline = ext!.packageJSON.contributes.menus['view/item/context'].find((m) => m.command === 'terminal-organizer-vscode.show-item-menu-activity');
        assert.ok(inline?.group?.startsWith('inline'), 'the (...) button itself must be inline');
    });

    test('Nested projects: normalizeRelativePath and looksLikeSessionFile', () => {
        assert.strictEqual(Configuration.normalizeRelativePath('./ocr/'), 'ocr');
        assert.strictEqual(Configuration.normalizeRelativePath('services\\ocr'), 'services/ocr');
        assert.strictEqual(Configuration.normalizeRelativePath('a/../b'), 'b');
        assert.strictEqual(Configuration.normalizeRelativePath('../outside'), undefined);
        assert.strictEqual(Configuration.normalizeRelativePath('/abs'), undefined);
        assert.strictEqual(Configuration.normalizeRelativePath('C:/abs'), undefined);
        assert.strictEqual(Configuration.normalizeRelativePath('  '), undefined);
        assert.ok(Configuration.looksLikeSessionFile('{"sessions":{}}'));
        assert.ok(Configuration.looksLikeSessionFile(`{"$schema":"${LATEST_SCHEMA_URI}"}`));
        assert.ok(!Configuration.looksLikeSessionFile('{"users":[]}'), 'an unrelated sessions.json is not a project');
        assert.ok(!Configuration.looksLikeSessionFile('not json'));
    });

    test('Nested projects: a subfolder sessions file becomes a nested scope with its own cwd base and inheritance', async () => {
        const workspaceFolder = vscode.workspace.workspaceFolders![0];
        const root = workspaceFolder.uri.fsPath;
        const nestedDir = path.join(root, 'zz-nested-test');
        const unrelatedDir = path.join(root, 'zz-unrelated-test');
        const config = () => vscode.workspace.getConfiguration('terminal-organizer-vscode');
        try {
            fs.mkdirSync(path.join(nestedDir, '.vscode'), { recursive: true });
            fs.mkdirSync(unrelatedDir, { recursive: true });
            fs.writeFileSync(path.join(nestedDir, '.vscode', 'sessions.json'), JSON.stringify({ sessions: { default: [{ name: 'n', cwd: 'src/../app' }] } }));
            fs.writeFileSync(path.join(unrelatedDir, 'sessions.json'), JSON.stringify({ users: [] }));
            await Configuration.discover();

            const nested = Configuration.all().find((s) => s.kind === 'nested' && s.relativePath === 'zz-nested-test');
            assert.ok(nested, 'the subfolder with a sessions file is discovered');
            assert.ok(!Configuration.all().some((s) => s.relativePath === 'zz-unrelated-test'), 'a sessions.json without "sessions" is ignored');
            assert.strictEqual(nested!.folderPath, nestedDir);
            assert.strictEqual(nested!.autoDetected, true);
            assert.strictEqual(nested!.ownsDefaultCwd, true, 'terminals without a cwd start in the nested folder');
            assert.strictEqual(nested!.getParentScope()?.id, workspaceFolder.uri.toString());
            assert.strictEqual(Configuration.findScopeByPath(path.join(nestedDir, 'app', 'x.txt')), nested, 'files inside it belong to the nested scope');

            const own = await nested!.load();
            const resolved = resolveRelativeCwdDeep(own.sessions.default, nested!.folderPath, nested!.ownsDefaultCwd);
            assert.strictEqual(resolved[0].cwd, path.join(nestedDir, 'app'), 'relative cwd = nested folder + cwd, normalized into one path');

            await config().update('multiRootMode', 'inherit', vscode.ConfigurationTarget.Workspace);
            const parentOwn = await Configuration.all()[0].load();
            const inherited = await nested!.loadInherited();
            assert.deepStrictEqual(inherited?.variable || {}, parentOwn.variable || {}, 'inherits the parent folder\'s variables in inherit mode');

            await config().update('nestedProjectsScanDepth', 0, vscode.ConfigurationTarget.Workspace);
            await Configuration.discover();
            assert.ok(!Configuration.all().some((s) => s.kind === 'nested'), 'depth 0 turns the automatic scan off');
            await config().update('nestedProjects', ['zz-nested-test'], vscode.ConfigurationTarget.Workspace);
            await Configuration.discover();
            const listed = Configuration.all().find((s) => s.relativePath === 'zz-nested-test');
            assert.ok(listed && listed.autoDetected === false, 'a nestedProjects entry is shown without the scan');
        } finally {
            await config().update('multiRootMode', undefined, vscode.ConfigurationTarget.Workspace);
            await config().update('nestedProjectsScanDepth', undefined, vscode.ConfigurationTarget.Workspace);
            await config().update('nestedProjects', undefined, vscode.ConfigurationTarget.Workspace);
            fs.rmSync(nestedDir, { recursive: true, force: true });
            fs.rmSync(unrelatedDir, { recursive: true, force: true });
            await Configuration.discover();
        }
    });

    test('existingTerminalAction only applies with keepExistingTerminals and defaults to "duplicate"', async () => {
        assert.strictEqual(getExistingTerminalAction({ keepExistingTerminals: true, existingTerminalAction: 'reuse' }), 'reuse');
        assert.strictEqual(getExistingTerminalAction({ keepExistingTerminals: false, existingTerminalAction: 'reuse' }), 'duplicate');
        assert.strictEqual(getExistingTerminalAction({ keepExistingTerminals: true }), 'duplicate');
        assert.strictEqual(getExistingTerminalAction({ keepExistingTerminals: true, existingTerminalAction: 'typo' }), 'duplicate');
        const values = ['duplicate', 'recreate', 'reuse'];
        const properties = vscode.extensions.getExtension(EXTENSION_ID)!.packageJSON.contributes.configuration.properties;
        assert.deepStrictEqual(properties['terminal-organizer-vscode.existingTerminalAction'].enum, values);
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(LATEST_SCHEMA_URI));
        const schema = JSON.parse(doc.getText());
        assert.deepStrictEqual(schema.definitions['terminal-organizer-vscode'].properties.existingTerminalAction.enum, values);
    });

    test('matchExistingTerminals pairs one to one: by owner first, then by name for terminals without one', () => {
        const terminal = (name: string, owner?: object, exitStatus?: object) => ({ name, owner, exitStatus }) as any;
        const match = (items: any[], terminals: any[]) => matchExistingTerminals(items, terminals, 'p1', 's1', (t: any) => t.owner);
        const server = { name: 'server' };
        const restored = terminal('server');
        const own = terminal('renamed', { scopeId: 'p1', sessionId: 's1', name: 'server' });
        const otherProject = terminal('server', { scopeId: 'p2', sessionId: 's1', name: 'server' });
        const otherSession = terminal('server', { scopeId: 'p1', sessionId: 's2', name: 'server' });

        assert.strictEqual(match([server], [restored, own]).get(server), own, 'the terminal launched from this item wins, even renamed');
        assert.strictEqual(match([server], [otherProject, otherSession, restored]).get(server), restored);
        assert.strictEqual(match([server], [otherProject, otherSession]).size, 0, 'terminals of other projects/sessions never match');
        assert.strictEqual(match([server], [terminal('server', undefined, { code: 0 })]).size, 0, 'an exited terminal never matches');
        assert.strictEqual(match([{ commands: [] }], [terminal('')]).size, 0, 'an unnamed item never matches');
        const twice = match([{ name: 'server' }, { name: 'server' }, { name: 'server' }], [restored, terminal('server')]);
        assert.strictEqual(twice.size, 2, 'each open terminal is used once');
    });

    test('existingTerminalAction with real terminals: reuse creates only the missing ones, recreate replaces only the matching ones', async () => {
        const named = (name: string) => vscode.window.terminals.filter((t) => createdName(t) === name);
        const waitFor = async (condition: () => boolean, message: string) => {
            for (let i = 0; i < 100 && !condition(); i++) {
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            assert.ok(condition(), message);
        };
        const makeSession = (): any[] => [{ name: 'zz-a' }, [{ name: 'zz-b' }, { name: 'zz-c' }]];
        const activate = async (existingTerminalAction: string) => {
            const session = makeSession();
            const reused = await prepareExistingTerminals({ keepExistingTerminals: true, existingTerminalAction }, session.flat(), 'zz-scope', 'zz');
            const created: string[] = [];
            launchTerminals({ session, scopeId: 'zz-scope', sessionId: 'zz', theme: 'default', noClear: true, reused, onCreate: (item) => created.push(item.name) });
            return created.sort();
        };
        try {
            const unrelated = vscode.window.createTerminal({ name: 'zz-agent', location: vscode.TerminalLocation.Editor });
            const a = vscode.window.createTerminal({ name: 'zz-a' });
            const c = vscode.window.createTerminal({ name: 'zz-c' });
            await waitFor(() => [unrelated, a, c].every((t) => vscode.window.terminals.includes(t)), 'terminals are open');

            assert.deepStrictEqual(await activate('reuse'), ['zz-b'], 'only the missing terminal is created');
            await waitFor(() => named('zz-b').length === 1, 'zz-b is open');
            assert.strictEqual((named('zz-b')[0].creationOptions as any).location?.parentTerminal, c, 'split off the open terminal of its group');
            assert.strictEqual(getTerminalOwner(a)?.sessionId, 'zz', 'a reused terminal is claimed');
            assert.deepStrictEqual(await activate('reuse'), [], 'nothing to create the second time');

            assert.deepStrictEqual(await activate('recreate'), ['zz-a', 'zz-b', 'zz-c']);
            await waitFor(() => ['zz-a', 'zz-b', 'zz-c'].every((name) => named(name).length === 1), 'one terminal each');
            assert.ok(!vscode.window.terminals.includes(a) && !vscode.window.terminals.includes(c), 'the matching terminals were closed');
            assert.ok(vscode.window.terminals.includes(unrelated), 'an unrelated terminal in the editor area is kept');

            assert.strictEqual((await activate('duplicate')).length, 3);
            await waitFor(() => named('zz-a').length === 2, 'duplicate creates another one');
        } finally {
            vscode.window.terminals.filter((t) => createdName(t).startsWith('zz-')).forEach((t) => t.dispose());
        }
    }).timeout(30000);

    // Runs fn with the given sessions.json in the test workspace, then puts the original back.
    const withSessionsFile = async (content: object, fn: (configuration: Configuration, file: string) => Promise<void>) => {
        const file = path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, '.vscode', 'sessions.json');
        const original = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(content));
            await Configuration.initialize();
            await fn(Configuration.all()[0], file);
        } finally {
            if (original === undefined) {
                fs.rmSync(file, { force: true });
            } else {
                fs.writeFileSync(file, original);
            }
        }
    };

    test('mergeSavedSession keeps the definition of terminals the session already has and reports the removed ones', () => {
        const api = { name: 'api', commands: ['npm start'], env: { PORT: '1' }, description: 'notes' };
        const web = { name: '${variable:web}', commands: ['npm run web'] };
        const gone = { name: 'gone', commands: ['x'] };
        const open = [{ name: 'new', commands: [] }, [{ name: 'web', commands: [] }, { name: 'api', cwd: '/tmp', commands: [] }]];
        const { session, removed } = mergeSavedSession(open, [api, [web, gone]], (t) => t.name.replace('${variable:web}', 'web'));
        assert.deepStrictEqual(session, [{ name: 'new', commands: [] }, [web, api]]);
        assert.deepStrictEqual(removed, [gone]);
        const twice = mergeSavedSession([{ name: 'api', commands: [] }, { name: 'api', commands: [] }], [api]);
        assert.deepStrictEqual(twice.session, [api, { name: 'api', commands: [] }], 'a definition is used once');
    });

    test('getResolvedCommandLine joins and resolves commands like a launched terminal', () => {
        const config = { variable: { dir: '${workspaceFolder}/app' }, joinOperator: '&&' };
        const commands = ['cd ${variable:dir}', 'ls'];
        assert.strictEqual(getResolvedCommandLine({ commands }, config, '/repo'), 'cd /repo/app && ls');
        assert.strictEqual(getResolvedCommandLine({ commands, joinOperator: ';' }, config, '/repo'), 'cd /repo/app ; ls');
        assert.strictEqual(getResolvedCommandLine({}, config, '/repo'), '');
    });

    test('Copy and Send to current Terminal use the resolved commands, not the tree description', async () => {
        const sessions = { default: [[{ name: 'x', commands: ['no'] }, { name: 'api', commands: ['run ${variable:tool}'] }]] };
        await withSessionsFile({ variable: { tool: 'T1' }, sessions }, async (configuration) => {
            const item = { scopeId: configuration.id, sessionId: 'default', terminalArrayIndex: 0, label: 'api', description: undefined };
            const previousClipboard = await vscode.env.clipboard.readText();
            const terminal = vscode.window.createTerminal('zz-current');
            try {
                await vscode.commands.executeCommand('terminal-organizer-vscode.copy-command-activity', item);
                assert.strictEqual(await vscode.env.clipboard.readText(), 'run T1');

                terminal.show();
                for (let i = 0; i < 100 && vscode.window.activeTerminal !== terminal; i++) {
                    await new Promise((resolve) => setTimeout(resolve, 50));
                }
                const sent: any[] = [];
                (terminal as any).sendText = (...args: any[]) => sent.push(args);
                await sendToCurrentTerminalActivityAsync(item);
                assert.deepStrictEqual(sent, [['run T1', false]]);
            } finally {
                terminal.dispose();
                await vscode.env.clipboard.writeText(previousClipboard);
            }
        });
    });

    test('activeAsync uses the only session even when "active" names another one', async () => {
        const content = { active: 'default', keepExistingTerminals: true, noClear: true, sessions: { dev: [{ name: 'zz-only' }] } };
        await withSessionsFile(content, async (configuration, file) => {
            try {
                await activeAsync({ scopeId: configuration.id });
                const isDone = () => vscode.window.terminals.some((t) => createdName(t) === 'zz-only') && JSON.parse(fs.readFileSync(file, 'utf8') || '{}').active === 'dev';
                for (let i = 0; i < 100 && !isDone(); i++) {
                    await new Promise((resolve) => setTimeout(resolve, 50));
                }
                assert.ok(isDone(), 'the session is launched and saved as active');
            } finally {
                vscode.window.terminals.filter((t) => createdName(t) === 'zz-only').forEach((t) => t.dispose());
            }
        });
    });

    test('findOpenTerminals returns every open terminal of a session/terminal, by owner or by name', () => {
        const terminal = (name: string, owner?: object, exitStatus?: object) => ({ name, owner, exitStatus }) as any;
        const owner = (sessionId: string, name: string) => ({ scopeId: 'p', sessionId, name });
        const own = terminal('renamed', owner('s', 'api'));
        const removed = terminal('old', owner('s', 'old'));
        const restored = terminal('api');
        const all = [own, removed, restored, terminal('api', owner('other', 'api')), terminal('agent'), terminal(''), terminal('api', undefined, { code: 0 })];
        const find = (names: any[], isWholeSession = false) => findOpenTerminals({ scopeId: 'p', sessionId: 's', names, isWholeSession }, all, (t: any) => t.owner);
        assert.deepStrictEqual(find(['api']), [own, restored]);
        assert.deepStrictEqual(find(['api'], true), [own, removed, restored]);
        assert.deepStrictEqual(find([undefined]), [], 'an unnamed terminal matches nothing');
    });

    test('Restart/Close Session act only on the session\'s own terminals, and the tree marks the open ones', async () => {
        const names = () => vscode.window.terminals.map((t) => createdName(t)).filter((name) => name.startsWith('zz-')).sort();
        const waitForNames = async (expected: string[], message: string) => {
            for (let i = 0; i < 100 && names().join() !== expected.join(); i++) {
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            assert.deepStrictEqual(names(), expected, message);
        };
        // keepExistingTerminals is off: restarting must keep the others anyway.
        const content = {
            active: 'dev', noClear: true, variable: { n: 'web' },
            sessions: { dev: [{ name: 'zz-api', commands: ['cmd'] }, [{ name: 'zz-${variable:n}' }, { name: 'zz-off', disabled: true }]], other: [{ name: 'zz-db' }] }
        };
        await withSessionsFile(content, async (configuration) => {
            const item = { scopeId: configuration.id, sessionId: 'dev' };
            const descriptions = async () => {
                const roots: any[] = await new TreeProvider().getChildren(undefined as any) as any;
                const flat = (items: any[]): any[] => items.flatMap((i) => [i, ...flat(i.children || [])]);
                return Object.fromEntries(flat(roots).filter((i) => i.sessionId).map((i) => [`${i.label}`, i.description]));
            };
            try {
                vscode.window.createTerminal('zz-agent');
                await waitForNames(['zz-agent'], 'an unrelated terminal is open');
                assert.strictEqual((await descriptions())['zz-api'], 'cmd', 'no mark when not open');

                await restartSessionActivityAsync(item);
                await waitForNames(['zz-agent', 'zz-api', 'zz-web'], 'a session that is not running is just launched');
                const first = vscode.window.terminals.find((t) => createdName(t) === 'zz-api')!;
                const marks = await descriptions();
                assert.strictEqual(marks['zz-api'], '● cmd');
                assert.ok(marks.dev.startsWith('● 2/3 · '), marks.dev);
                assert.strictEqual(marks['[zz-${variable:n}, zz-off]'], '● 1/2');
                assert.strictEqual(marks.other, 'zz-db');

                await restartSessionActivityAsync(item);
                await waitForNames(['zz-agent', 'zz-api', 'zz-web'], 'restarted, the unrelated terminal is kept');
                assert.ok(!vscode.window.terminals.includes(first), 'its terminals are new');

                await closeTerminalActivityAsync({ ...item, terminalArrayIndex: 0, label: 'zz-api' });
                await waitForNames(['zz-agent', 'zz-web'], 'only that terminal is closed');
                await closeSessionActivityAsync(item);
                await waitForNames(['zz-agent'], 'only the session is closed');
            } finally {
                vscode.window.terminals.filter((t) => createdName(t).startsWith('zz-')).forEach((t) => t.dispose());
            }
        });
    }).timeout(40000);

    const waitUntil = async (isDone: () => boolean, message: string, timeoutMs = 10000) => {
        for (const end = Date.now() + timeoutMs; !isDone() && Date.now() < end; ) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.ok(isDone(), message);
    };
    const disposeTestTerminals = () => vscode.window.terminals.filter((t) => createdName(t).startsWith('zz-')).forEach((t) => t.dispose());
    const launch = (session: any[], params = {}) => {
        launchTerminals({ session, scopeId: 'zz-scope', sessionId: 'zz', theme: 'default', noClear: true, ...params });
        return (name: string) => vscode.window.terminals.find((t) => createdName(t) === name)!;
    };
    // Resolves with the port of a server that accepts connections.
    const listen = (port = 0) => new Promise<net.Server>((resolve, reject) => {
        const server = net.createServer((socket) => socket.destroy());
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server));
    });
    const close = (server: net.Server) => new Promise<void>((resolve) => server.close(() => resolve()));

    test('parseWaitFor accepts a string or a list and reports malformed conditions', () => {
        assert.deepStrictEqual(parseWaitFor(undefined), { conditions: [], invalid: [] });
        assert.deepStrictEqual(parseWaitFor('port:5432').conditions, [{ kind: 'port', host: undefined, port: 5432, text: 'port:5432' }]);
        const { conditions, invalid } = parseWaitFor(['port:db.local:80', 'terminal:npm install', 'port:99999', 'port:${variable:x}', 'db', 5432]);
        assert.deepStrictEqual(conditions, [
            { kind: 'port', host: 'db.local', port: 80, text: 'port:db.local:80' },
            { kind: 'terminal', name: 'npm install', text: 'terminal:npm install' }
        ]);
        assert.deepStrictEqual(invalid, ['port:99999', 'port:${variable:x}', 'db', '5432']);
    });

    test('planWaits leaves out unknown and circular terminals, and skips reused ones', () => {
        const a = { name: 'a', waitFor: ['terminal:b', 'port:1'] };
        const b = { name: 'b', waitFor: 'terminal:a' };
        const c = { name: 'c', waitFor: ['terminal:a', 'terminal:nope'] };
        const self = { name: 'self', waitFor: 'terminal:self' };
        const { waits, ignored } = planWaits([a, b, c, self]);
        assert.deepStrictEqual([...waits].map(([item, conditions]) => [item.name, conditions.map((x) => x.text)]), [['a', ['port:1']], ['c', ['terminal:a']]]);
        assert.deepStrictEqual(ignored.map((x) => [x.item.name, x.text, x.reason]), [
            ['c', 'terminal:nope', 'unknown'], ['a', 'terminal:b', 'circular'], ['b', 'terminal:a', 'circular'], ['self', 'terminal:self', 'circular']
        ]);
        const reused = planWaits([a, b], new Set([a]));
        assert.deepStrictEqual([...reused.waits.keys()], [b], 'an open terminal does not wait, so there is no cycle');
    });

    test('Command status: the clear command is not tracked, and notifications follow the setting', () => {
        assert.deepStrictEqual([' cls', 'clear', '', 'npm run clear'].map(isTrackedCommandLine), [false, false, false, true]);
        assert.strictEqual(toFinishedStatus(undefined).state, 'finished');
        const notified = (mode: string) => [0, 1, 130, undefined].map((code) => shouldNotify(mode, toFinishedStatus(code)));
        assert.deepStrictEqual(notified('off'), [false, false, false, false]);
        assert.deepStrictEqual(notified('failure'), [false, true, false, false]);
        assert.deepStrictEqual(notified('always'), [true, true, false, false]);
    });

    test('waitFor port: the terminal opens at once, and gets its commands when the port accepts connections', async () => {
        const probe = await listen();
        const { port } = probe.address() as net.AddressInfo;
        assert.strictEqual(await isPortOpen(port), true);
        await close(probe);
        assert.strictEqual(await isPortOpen(port), false);
        let server: net.Server | undefined;
        try {
            const get = launch([{ name: 'zz-api', commands: ['one', 'two'], joinOperator: ';', waitFor: `port:${port}` }]);
            const sent: any[] = [];
            const terminal = get('zz-api');
            (terminal as any).sendText = (...args: any[]) => sent.push(args);
            await new Promise((resolve) => setTimeout(resolve, 1200));
            assert.deepStrictEqual(sent, [], 'nothing is sent while the port is closed');
            assert.strictEqual(getCommandStatus(terminal)?.state, 'waiting');
            server = await listen(port);
            await waitUntil(() => sent.length > 0, 'the commands are sent');
            assert.deepStrictEqual(sent, [['one ; two', false]]);
            assert.strictEqual(getCommandStatus(terminal), undefined);
        } finally {
            disposeTestTerminals();
            if (server) {
                await close(server);
            }
        }
    }).timeout(20000);

    test('waitFor terminal: a failed dependency keeps it waiting, a successful one starts it, and running something else cancels it', async () => {
        try {
            const get = launch([[{ name: 'zz-install' }, { name: 'zz-app', commands: ['app'], autoExecuteCommands: true, waitFor: ['terminal:zz-install'] }], { name: 'zz-other', commands: ['other'], waitFor: 'terminal:zz-install' }]);
            const sent: string[] = [];
            ['zz-app', 'zz-other'].forEach((name) => ((get(name) as any).sendText = (text: string, execute: boolean) => sent.push(`${text} ${execute}`)));
            setCommandStatus(get('zz-install'), { state: 'running' });
            setCommandStatus(get('zz-install'), toFinishedStatus(1));
            assert.deepStrictEqual(sent, []);
            setCommandStatus(get('zz-other'), { state: 'running' });
            setCommandStatus(get('zz-install'), toFinishedStatus(0));
            assert.deepStrictEqual(sent, ['app true']);
            assert.strictEqual(getCommandStatus(get('zz-other'))?.state, 'running');
        } finally {
            disposeTestTerminals();
        }
    }).timeout(20000);

    test('Shell integration: a real command unlocks the terminal waiting for it, and the statuses follow', async function () {
        this.timeout(60000);
        const tracker = trackCommandStatus();
        try {
            const probe = vscode.window.createTerminal('zz-probe');
            for (let i = 0; i < 400 && !probe.shellIntegration; i++) {
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            if (!probe.shellIntegration) {
                this.skip();
            }
            const get = launch([
                { name: 'zz-second', commands: ['node -e "process.exit(3)"'], autoExecuteCommands: true, waitFor: 'terminal:zz-first' },
                { name: 'zz-first', commands: ['node -e "setTimeout(()=>{},1500)"'], autoExecuteCommands: true }
            ], { noClear: false });
            const states: string[] = [];
            const record = () => {
                const state = `${getCommandStatus(get('zz-first'))?.state}/${getCommandStatus(get('zz-second'))?.state}`;
                if (states[states.length - 1] !== state) {
                    states.push(state);
                }
            };
            await waitUntil(() => (record(), getCommandStatus(get('zz-second'))?.state === 'failed'), `the second one ran: ${states}`, 30000);
            // PowerShell reports 1 for any failed program.
            assert.ok([1, 3].includes(getCommandStatus(get('zz-second'))!.exitCode!));
            assert.ok(states.includes('running/waiting'), `it waited for the first one: ${states}`);
            assert.strictEqual(getCommandStatus(get('zz-first'))?.state, 'succeeded');
        } finally {
            tracker.dispose();
            disposeTestTerminals();
        }
    });

    test('The tree shows waiting, running, finished and failed commands', async () => {
        const content = { sessions: { dev: [{ name: 'zz-api', commands: ['cmd'], waitFor: 'port:1' }, { name: 'zz-web' }] } };
        await withSessionsFile(content, async (configuration) => {
            try {
                const get = launch([{ name: 'zz-api' }], { scopeId: configuration.id, sessionId: 'dev' });
                const provider = new TreeProvider();
                const read = async () => {
                    const roots: any[] = await provider.getChildren(undefined as any) as any;
                    const flat = (items: any[]): any[] => items.flatMap((i) => [i, ...flat(i.children || [])]);
                    const dev = flat(roots).find((i) => i.contextValue === 'session-context' && i.sessionId === 'dev' && i.scopeId === configuration.id);
                    return { session: dev.description, terminal: dev.children[0] };
                };
                const seen: string[] = [];
                for (const status of [{ state: 'waiting' }, { state: 'running' }, toFinishedStatus(0), toFinishedStatus(2)]) {
                    setCommandStatus(get('zz-api'), status as any);
                    seen.push((await read()).terminal.description);
                }
                assert.deepStrictEqual(seen, ['⏳ cmd', '▶ cmd', '✓ cmd', '✗ 2 cmd']);
                const { session, terminal } = await read();
                assert.strictEqual(session, '● 1/2 · ✗ 1 · zz-api, zz-web');
                const tooltip = terminal.tooltipFactory().value;
                assert.ok(tooltip.includes('failed (exit code 2)') && tooltip.includes('`port:1`'), tooltip);
            } finally {
                disposeTestTerminals();
            }
        });
    }).timeout(20000);

    test('Activate Session by Name launches that session, and can keep the other terminals', async () => {
        assert.ok((await vscode.commands.getCommands(true)).includes('terminal-organizer-vscode.active-session-by-name'));
        const content = { active: 'default', noClear: true, sessions: { default: [{ name: 'zz-no' }], dev: [{ name: 'zz-dev' }] } };
        await withSessionsFile(content, async (_configuration, file) => {
            const names = () => vscode.window.terminals.map((t) => createdName(t)).filter((n) => n.startsWith('zz-')).sort().join();
            try {
                vscode.window.createTerminal('zz-agent');
                await activeSessionByNameAsync({ session: 'nope' });
                await activeSessionByNameAsync({ session: 'dev', project: 'nope' });
                await waitUntil(() => names() === 'zz-agent', 'an unknown session or project launches nothing');
                await activeSessionByNameAsync({ session: 'dev', keepExistingTerminals: true });
                await waitUntil(() => names() === 'zz-agent,zz-dev', 'the other terminal is kept');
                assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).active, 'dev');
                await activeSessionByNameAsync({ session: 'dev' });
                await waitUntil(() => names() === 'zz-dev', 'by default the settings decide');
            } finally {
                disposeTestTerminals();
            }
        });
    }).timeout(30000);

    test('Compose import: one terminal per service, -f only for non-default file names', () => {
        const yaml = 'x-base: &base\n  image: a\nservices:\n  db:\n    <<: *base\n  web-1: {}\n  "bad; rm": {}\n';
        assert.deepStrictEqual(buildComposeCommands(yaml, 'compose.yaml'), { db: ['docker compose up db'], 'web-1': ['docker compose up web-1'] });
        assert.deepStrictEqual(buildComposeCommands(yaml, 'docker-compose.dev.yml').db, ['docker compose -f docker-compose.dev.yml up db']);
        assert.deepStrictEqual(buildComposeCommands('', 'compose.yaml'), {});
    });

    test('Taskfile import skips internal and wildcard tasks', () => {
        const yaml = 'version: "3"\ntasks:\n  build: go build\n  docs:serve:\n    cmds: [x]\n  setup:\n    internal: true\n  "start:*":\n    cmds: [y]\n  empty:\n';
        assert.deepStrictEqual(buildTaskfileCommands(yaml), { build: ['task build'], 'docs:serve': ['task docs:serve'], empty: ['task empty'] });
    });

    test('justfile import skips settings, private recipes and ones that need arguments', () => {
        const justfile = [
            'set shell := ["bash", "-c"]', 'version := "1:2"', 'alias b := build', "text := '''", 'not-a-recipe:', "'''", '# note: comment',
            'build: clean', '    echo "x: y"', '@quiet:', 'serve port="80:81" *args:', 'spaced a = "1" b=(version + "x"): build', 'deploy target:', 'many +files:',
            '_helper:', '[private]', 'hidden:', '[group: "ci"]', 'test:', 'clean:'
        ].join('\r\n');
        assert.deepStrictEqual(Object.keys(buildJustCommands(justfile)), ['build', 'quiet', 'serve', 'spaced', 'test', 'clean']);
        assert.deepStrictEqual(buildJustCommands('build:'), { build: ['just build'] });
    });

    test('moveTreeItem reorders and moves sessions, groups and terminals', () => {
        const t = (name: string) => ({ name });
        const sessions = { one: [t('a'), [t('b'), t('c')], t('d')], two: [t('e'), [t('f'), t('g'), t('h')]], three: [] };
        const show = (value?: Record<string, any[]>) =>
            value && Object.entries(value).map(([name, items]) => `${name}:${items.map((i) => (Array.isArray(i) ? `[${i.map((x) => x.name)}]` : i.name))}`).join(' ');
        const terminal = (sessionId: string, terminalArrayIndex: number, label: string) => ({ kind: 'terminal' as const, sessionId, terminalArrayIndex, label });
        const group = (sessionId: string, terminalArrayIndex: number, label: string) => ({ kind: 'group' as const, sessionId, terminalArrayIndex, label });
        const session = (sessionId: string) => ({ kind: 'session' as const, sessionId, label: sessionId });
        const before = JSON.stringify(sessions);
        const move = (source: any, target: any) => show(moveTreeItem(sessions, source, target));
        const a = terminal('one', 0, 'a');
        const d = terminal('one', 2, 'd');
        const bc = group('one', 1, '[b, c]');
        const fgh = group('two', 1, '[f, g, h]');
        assert.strictEqual(move(session('three'), session('one')), 'three: one:a,[b,c],d two:e,[f,g,h]');
        assert.strictEqual(move(session('one'), session('two')), 'two:e,[f,g,h] one:a,[b,c],d three:');
        assert.strictEqual(move(a, d), 'one:[b,c],d,a two:e,[f,g,h] three:', 'down: after the target');
        assert.strictEqual(move(d, a), 'one:d,a,[b,c] two:e,[f,g,h] three:', 'up: before the target');
        assert.strictEqual(move(a, bc), 'one:[b,c,a],d two:e,[f,g,h] three:');
        assert.strictEqual(move(a, terminal('two', 1, 'g')), 'one:[b,c],d two:e,[f,a,g,h] three:');
        assert.strictEqual(move(terminal('one', 1, 'b'), session('one')), 'one:a,c,d,b two:e,[f,g,h] three:', 'the rest of a pair is a regular terminal');
        assert.strictEqual(move(terminal('two', 1, 'f'), terminal('two', 1, 'h')), 'one:a,[b,c],d two:e,[g,h,f] three:');
        assert.strictEqual(move(bc, terminal('two', 1, 'g')), 'one:a,d two:e,[b,c],[f,g,h] three:');
        assert.strictEqual(move(fgh, session('three')), 'one:a,[b,c],d two:e three:[f,g,h]');
        assert.strictEqual(move(bc, terminal('one', 1, 'c')), undefined, 'a group onto its own terminal');
        assert.strictEqual(move(d, session('one')), undefined, 'already there');
        assert.strictEqual(move(terminal('one', 0, 'renamed'), d), undefined, 'the file changed in the meantime');
        assert.strictEqual(JSON.stringify(sessions), before, 'the input is not changed');
    });

    test('Dropping a tree item saves the new order, and refuses another project', async () => {
        await withSessionsFile({ sessions: { dev: [{ name: 'a', env: { X: '1' } }, { name: 'b' }], other: [] } }, async (configuration, file) => {
            const controller = new TreeDragAndDropController();
            const drop = async (source: any, target: any) => {
                const transfer = new vscode.DataTransfer();
                controller.handleDrag([source], transfer);
                await controller.handleDrop(target, transfer);
                return JSON.parse(fs.readFileSync(file, 'utf8')).sessions;
            };
            const a = { contextValue: 'terminal-context', scopeId: configuration.id, sessionId: 'dev', terminalArrayIndex: 0, label: 'a' };
            const other = { contextValue: 'session-context', scopeId: configuration.id, sessionId: 'other', label: 'other' };
            assert.strictEqual((await drop(a, { ...other, scopeId: 'elsewhere' })).other.length, 0);
            assert.strictEqual((await drop(a, { contextValue: 'variables-group-context', scopeId: configuration.id })).other.length, 0);
            assert.deepStrictEqual(await drop(a, other), { dev: [{ name: 'b' }], other: [{ name: 'a', env: { X: '1' } }] });
        });
    });

    test('waitFor terminal: a missing exit code is notified about only when it does not follow', async () => {
        const messages: string[] = [];
        const original = vscode.window.showWarningMessage;
        (vscode.window as any).showWarningMessage = async (message: string) => void messages.push(message);
        try {
            const get = launch([{ name: 'zz-first' }, { name: 'zz-second', waitFor: ['terminal:zz-first', 'port:1'] }]);
            setCommandStatus(get('zz-first'), toFinishedStatus(undefined));
            setCommandStatus(get('zz-first'), { state: 'running' });
            setCommandStatus(get('zz-first'), toFinishedStatus(0));
            await new Promise((resolve) => setTimeout(resolve, 1800));
            assert.deepStrictEqual(messages, []);
            launch([{ name: 'zz-third' }, { name: 'zz-fourth', waitFor: 'terminal:zz-third' }]);
            setCommandStatus(get('zz-third'), toFinishedStatus(undefined));
            await waitUntil(() => messages.length > 0, 'it is notified about');
            assert.ok(messages[0].includes('without an exit code'), messages[0]);
        } finally {
            (vscode.window as any).showWarningMessage = original;
            disposeTestTerminals();
        }
    }).timeout(20000);

    test('Commands are joined with "&" only in cmd.exe, unless a joinOperator is set', () => {
        assert.deepStrictEqual(
            ['C:\\Windows\\System32\\cmd.exe', 'CMD', 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'pwsh.exe', 'C:\\Program Files\\Git\\bin\\bash.exe', '/bin/zsh', '/opt/mycmd'].map((shell) => getDefaultJoinOperator(shell)),
            ['&', '&', ';', ';', ';', ';', ';']
        );
        const operators = (global?: string) =>
            applyGlobalJoinOperator([{ shellPath: 'cmd.exe' }, [{ shellPath: 'pwsh' }, { shellPath: 'pwsh', joinOperator: '&&' }]], global).flat().map((t: any) => t.joinOperator);
        assert.deepStrictEqual(operators(), ['&', ';', '&&']);
        assert.deepStrictEqual(operators('||'), ['||', '||', '&&']);
    });

    test('Several commands run in the default shell, without a joinOperator', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-join-'));
        const content = { noClear: true, sessions: { dev: [{ name: 'zz-join', cwd: dir, commands: ['echo 1 > one.txt', 'echo 2 > two.txt'], autoExecuteCommands: true }] } };
        try {
            await withSessionsFile(content, async (configuration) => {
                await activeSessionByNameAsync({ session: 'dev', project: configuration.label, keepExistingTerminals: true });
                await waitUntil(() => fs.existsSync(path.join(dir, 'one.txt')) && fs.existsSync(path.join(dir, 'two.txt')), 'both commands ran', 25000);
            });
        } finally {
            disposeTestTerminals();
            await new Promise((resolve) => setTimeout(resolve, 500));
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
        }
    }).timeout(40000);

    test('After a reload a terminal is recognized by its process, after a restart it is not', async () => {
        const values = new Map<string, any>();
        const state = { get: (key: string) => values.get(key), update: async (key: string, value: any) => void values.set(key, value), keys: () => [...values.keys()] } as vscode.Memento;
        const owner = { scopeId: 'zz-scope', sessionId: 'zz', name: 'zz-configured' };
        const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const terminal = vscode.window.createTerminal({ name: 'zz-lost-name' });
        const launched = vscode.window.createTerminal({ name: 'zz-launched' });
        const trackers: vscode.Disposable[] = [];
        try {
            const pid = (await terminal.processId)!;
            const saved = { hostPid: 1, terminals: [{ pid, ...owner }] };
            values.set('terminalOwners', saved);
            trackers.push(trackTerminalOwners(state, 2));
            await sleep(300);
            assert.strictEqual(getTerminalOwner(terminal), undefined, 'another VS Code process: a restart');
            trackers.pop()!.dispose();

            values.set('terminalOwners', saved);
            const waiting = waitForRestoredTerminals([{ name: owner.name }], owner.scopeId, owner.sessionId, 10000, 20000);
            const start = Date.now();
            const restored = new Promise<vscode.Terminal>((resolve) => trackers.push(onDidRestoreTerminalOwner(resolve)));
            trackers.push(trackTerminalOwners(state, 1));
            assert.strictEqual(await restored, terminal);
            assert.deepStrictEqual(getTerminalOwner(terminal), owner);
            await waiting;
            assert.ok(Date.now() - start < 8000, 'the startup wait ends once it is recognized');

            // Saved for the next reload: both, and only the open ones.
            setTerminalOwner(launched, { ...owner, name: 'zz-launched' });
            const launchedPid = await launched.processId;
            await sleep(800);
            assert.deepStrictEqual(values.get('terminalOwners').terminals.map((t: any) => t.pid).sort(), [pid, launchedPid].sort());
            terminal.dispose();
            await sleep(1500);
            assert.deepStrictEqual(values.get('terminalOwners'), { hostPid: 1, terminals: [{ pid: launchedPid, ...owner, name: 'zz-launched' }] });
        } finally {
            trackers.forEach((tracker) => tracker.dispose());
            terminal.dispose();
            launched.dispose();
        }
    });

    test('A launched terminal moved to the editor area gets its name again, other ones do not', async () => {
        const commands = vscode.commands as any;
        const { executeCommand } = commands;
        const renamed: string[] = [];
        commands.executeCommand = (command: string, ...args: any[]) => {
            if (command === 'workbench.action.terminal.renameWithArg') {
                renamed.push(`${createdName(vscode.window.activeTerminal!)} -> ${args[0].name}`);
            }
            return executeCommand.call(commands, command, ...args);
        };
        const tracker = keepEditorTerminalNames();
        const move = async (name: string, owner?: string) => {
            const terminal = vscode.window.createTerminal({ name });
            if (owner) {
                setTerminalOwner(terminal, { scopeId: 'zz-scope', sessionId: 'zz', name: owner });
            }
            await terminal.processId;
            terminal.show();
            await waitUntil(() => vscode.window.activeTerminal === terminal, `${name} is active`);
            await executeCommand.call(commands, 'workbench.action.terminal.moveToEditor');
            await waitUntil(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTerminal && vscode.window.activeTerminal === terminal, `${name} is in the editor area`);
            await new Promise((resolve) => setTimeout(resolve, 700));
        };
        try {
            await move('zz-by-hand');
            await move('zz-user-name', 'zz-configured');
            assert.deepStrictEqual(renamed, []);
            await move('zz-launched', 'zz-launched');
            assert.deepStrictEqual(renamed, ['zz-launched -> zz-launched']);
        } finally {
            tracker.dispose();
            Object.assign(commands, { executeCommand });
            disposeTestTerminals();
        }
    }).timeout(40000);

    test('Waiting for restored terminals ends as soon as all of the session are open', async () => {
        const items = [{ name: 'zz-restored-a' }, { name: 'zz-restored-b' }];
        const opened: vscode.Terminal[] = [];
        const open = (name: string) => {
            const terminal = vscode.window.createTerminal({ name });
            setTerminalOwner(terminal, { scopeId: 'zz-scope', sessionId: 'zz', name });
            opened.push(terminal);
        };
        // Quiet and maximum times far above what the early end takes.
        const measure = async (quietMs: number) => {
            const start = Date.now();
            await waitForRestoredTerminals(items, 'zz-scope', 'zz', quietMs, 20000);
            return Date.now() - start;
        };
        try {
            open('zz-restored-a');
            assert.ok((await measure(700)) >= 650, 'one is missing: waits the whole quiet time');
            const waiting = measure(10000);
            open('zz-restored-b');
            assert.ok((await waiting) < 8000, 'ends when the last one opens');
            assert.ok((await measure(10000)) < 1000, 'all are open already: no waiting');
        } finally {
            opened.forEach((terminal) => terminal.dispose());
        }
    });

    test('Importing a file without commands says so and asks for nothing more', async () => {
        const file = path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'justfile');
        assert.ok(!fs.existsSync(file));
        const window = vscode.window as any;
        const { showQuickPick, showWarningMessage } = window;
        const messages: string[] = [];
        let picks = 0;
        window.showQuickPick = async (items: any[]) => (picks++, items.find((i) => path.relative(path.join(i.detail || '', i.label), file) === ''));
        window.showWarningMessage = async (message: string) => void messages.push(message);
        try {
            fs.writeFileSync(file, 'set shell := ["sh"]\n');
            await importAsync('just');
        } finally {
            Object.assign(window, { showQuickPick, showWarningMessage });
            fs.rmSync(file, { force: true });
        }
        assert.strictEqual(picks, 1, 'only the file is asked for');
        assert.strictEqual(messages.length, 1);
        assert.ok(messages[0].startsWith(constants.notExistAnyCommands.split('{')[0]), messages[0]);
    });
});
