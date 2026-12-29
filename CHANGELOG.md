## 1.0.35

**Terminals moved to the editor area are recognized after a restart.** VS Code didn't save the name of a moved terminal, so `reuse` and `recreate` created a second one. The extension now makes VS Code save it. Terminals you opened by hand or renamed are left alone.

## 1.0.34

**Terminals are recognized after Reload Window even without their name.** VS Code occasionally restores a terminal under its process name (e.g. `pwsh`), and then `reuse` and `recreate` created a second one. Terminals launched by the extension are now recognized by their process, also when you renamed them or moved them to the editor area. After a full restart of VS Code, terminals are still matched by name.

## 1.0.33

- **Several commands in PowerShell:** without a `joinOperator`, a terminal's commands are now joined with `&` only in `cmd.exe`, and with `;` in other shells. Before, `&` was used on Windows in every shell, which is a syntax error in Windows PowerShell.
- **Faster startup with `recreate` and `reuse`:** when VS Code has already restored all of the session's terminals, the extension no longer waits another half a second for more.
- Importing a file that has no commands now says so, instead of asking for a session and adding nothing.
- The **Help and Feedback** link works again.

## 1.0.32

Fixed an unnecessary "ended without an exit code" notification while a terminal with `waitFor` waits for another one. VS Code can report the end of a command twice: first without the exit code, then with it.

## 1.0.31

- **Drag and drop in the Activity Bar:** reorder sessions, split-terminal groups and terminals, move terminals and groups to another session, and move terminals into or out of a group.
- **New import sources:** Docker Compose files (one terminal per service), `justfile` and `Taskfile.yml`.
- The desktop version is now minified, so the extension is smaller.

## 1.0.30

- **Startup order:** a terminal's new `waitFor` option holds back its commands until a port accepts connections (`port:5432`, `port:host:5432`) or another terminal of the session has finished successfully (`terminal:install`). The terminal itself opens right away. If a command it waits for fails, or it waits longer than 2 minutes, a notification offers **Start Now**.
- **Command status in the Activity Bar:** instead of `●`, an open terminal shows whether its last command is running (`▶`), finished (`✓`) or failed (`✗` with the exit code), or is waiting (`⏳`). Sessions and split-terminal groups show how many failed.
- **Notifications:** `terminal-organizer-vscode.commandFinishNotification` (`off` by default, `failure` or `always`) tells you when a terminal's configured commands finish.
- **Keyboard shortcuts for sessions:** the new **Activate Session by Name** command takes `session`, `project` and `keepExistingTerminals` as keybinding arguments.

Command status, notifications and `terminal:` conditions need VS Code 1.93+ and shell integration. Everything else works as before without them.

## 1.0.29

The Activity Bar now shows which terminals are open, and lets you act on one session's terminals without touching the others.

- A `●` marks an open terminal. Sessions and split-terminal groups show how many of their terminals are open, e.g. `● 2/3`.
- Right-click a session (or use **More Actions**) → **Restart Session** or **Close Session**. Restarting keeps all other terminals open, even without `keepExistingTerminals`.
- Right-click a terminal → **Show Open Terminal** or **Close Terminal**.
- Terminals launched in the current window are tracked by project, session and terminal. The ones restored by VS Code or opened by hand are recognized by name.

## 1.0.28

Added `existingTerminalAction`: with `keepExistingTerminals: true`, it decides what happens to open terminals that match the activated session's ones, e.g. those VS Code restored after a restart ([#2](https://github.com/zbychpo/terminal-organizer-vscode/issues/2)).

- `duplicate` (default) creates new terminals next to them, as before. `recreate` closes only the matching terminals and creates them again. `reuse` leaves them as they are and creates only the missing ones.
- Other terminals, such as a coding agent running in the editor area, are never touched.
- A terminal launched in the current window matches only the project, session and terminal it was launched from. Any other terminal matches by name.
- On startup, `recreate` and `reuse` first wait for VS Code to finish restoring terminals (usually half a second, at most 3 seconds).
- The launch log marks reused terminals as *already open - reused, not started*.
- It can be set in `sessions.json`, in the settings, or from **Global Configs** in the Activity Bar, and is inherited with `multiRootMode: "inherit"`.

Known limitation: after a restart, VS Code restores a terminal from the editor area under its process name (e.g. `powershell`). A configured terminal you moved there isn't recognized, so a new one is created next to it.

Fixed:

- Saving the open terminals over an existing session erased the commands and other options (`env`, `description`, ...) of its terminals. Terminals that are already in the session now keep their definition, and a confirmation lists the ones that would be removed because they aren't open.
- **Send to current Terminal** and **Copy** used the text shown in the Activity Bar: `${variable:NAME}` and other placeholders weren't resolved, and nothing was sent or copied with `hideCommandsInExplorerDescriptions` on. They now use the same resolved commands as a launched terminal.
- With a single session, activating it from the command palette failed if `active` named another one.

## 1.0.27

Added **nested projects**: a subfolder of a workspace folder with its own sessions file (e.g. `ocr/.vscode/sessions.json` next to the root `.vscode/sessions.json`) is now shown as a separate project, with its own sessions, variables and environments. Before, only the root of each workspace folder was searched, so such a file was ignored.

- Direct subfolders are scanned automatically. `terminal-organizer-vscode.nestedProjectsScanDepth` (default `1`) sets how many levels deep, and `0` turns the scan off. Hidden folders and `node_modules` are skipped. A file only counts if it has a `sessions` key (or a Terminal Organizer `$schema`), so an unrelated `sessions.json` isn't picked up.
- **Search for Nested Projects** (the Activity Bar's `...` menu, or the command palette) searches all subfolders, at any depth, and lets you check which projects to show. The checked ones are saved in `terminal-organizer-vscode.nestedProjects` (the workspace folder's settings). A subfolder listed there is shown even without a sessions file, so one can be generated there.
- In a nested project, a relative `cwd` resolves against the project's subfolder: `cwd: "src/../app"` in `ocr` becomes `<folder>/ocr/app`, one normalized absolute path. A terminal without a `cwd` starts in the subfolder, and a bare `${workspaceFolder}` also means the subfolder.
- With `multiRootMode: "inherit"`, a nested project inherits from its parent project (the workspace folder, or a nested project above it, plus whatever that one inherits), the same way a folder inherits from the workspace-level file. Without its own file, it falls back to the closest parent that has one.
- The tree shows nested projects with a $(folder) icon after their workspace folder. Their tooltip says how each one was found. Files inside the subfolder belong to the nested project when a command picks the project from the active editor.

## 1.0.26

Fixed picking a path with the folder button (e.g. **Edit Terminal** → `cwd`, or a variable's value) in a remote window (Remote - SSH, WSL, Dev Containers). There, VS Code's file picker opens in place of the input box, and the input box treated this as being cancelled, so the chosen path was lost. Now the input box comes back with the chosen path filled in. The picker also starts at the current path, if there is one, or at the workspace folder, on the remote file system.

## 1.0.25

Hovering over an environment variable in the Activity Bar now shows more than its definition. If the value uses `${variable:NAME}`, the tooltip also lists:

- the value of every variable it uses, with the same precedence as when a terminal is launched: project, then workspace-level (multiRootMode `inherit`), then global variables. A variable that references other variables is resolved all the way. A missing variable is shown as *not defined*;
- the **resolved value**: the whole value after substitution, including `${env:...}` and `${workspaceFolder}`.

Masked variables show neither, so a secret isn't revealed.

## 1.0.24

Sessions and terminals in the Activity Bar have a new inline **More Actions** ($(ellipsis)) button. It opens a picker with the same actions as their right-click menu.

## 1.0.23

Environments can now be **assigned to sessions and terminals**, instead of always using `activeEnvironment`.

- `sessionEnvironments` (top level, keyed by session name) assigns environments to every terminal of a session; a terminal's own `environments` list assigns them to that terminal only. Both are lists of names from `environments`, and the schema accepts them.
- A terminal with any assigned environment (its own, its session's, or both) ignores `activeEnvironment`. The session's environments are applied first, then the terminal's; a later one wins, and the terminal's own `env` still wins over all of them.
- Right-click a session or a terminal in the Activity Bar → **Assign Environments**. Terminals also have it as the `environments` field of **Edit Terminal**. Tooltips list the assigned environments, and the resolved `env` previews and the launch log use them.
- Removing an environment removes it from every session/terminal it was assigned to; removing or duplicating a session removes/copies its `sessionEnvironments` entry.

Fixed an environment's `mask` list being passed to terminals as an environment variable named `mask`.

## 1.0.22

Added a **description** to terminals: free-text notes, which can span several lines, shown at the top of the terminal's tooltip in the Activity Bar (and in its split-terminal group's tooltip).

- In `sessions.json`, `description` is a string for a single line, or an array of strings for several lines (one line per item). The schema accepts both.
- **Edit Terminal** → `description` opens the text in a regular editor, because the input box only takes a single line. Every save (Ctrl+S) writes it back to `sessions.json`, as a string or as an array of lines depending on its length. Saving empty text removes the field. The field picker previews it as the first line plus the number of remaining lines.
- The description is only for the Activity Bar: it isn't passed to the terminal when the terminal is launched.

## 1.0.21

Nothing new

## 1.0.20

Added a **launch log**. Turn on `terminal-organizer-vscode.logLaunches`, and every session or terminal launch is written to the **Terminal Organizer** output channel (open it with **Show Launch Log** in the Activity Bar's `...` menu or the command palette). Each entry shows:

- the project, its sessions file and, in a multi-root workspace, the `multiRootMode`;
- the options used (`theme`, `keepExistingTerminals`, `noClear`, `joinOperator`) and where each came from: the project `sessions.json`, the workspace-level `sessions.json`, `settings.json`, or the default;
- the active environment and its `inherits` chain;
- for each terminal: `cwd` and commands before and after resolution (including a `cwd` that doesn't exist and what was used instead), the shell, every variable it uses with its value and source (project, workspace-level or global, and which one it overrides), and every `env` key with its source (the terminal's own `env` or the environment that supplies it);
- warnings for placeholders that couldn't be resolved, such as a misspelled `${variable:...}` or a circular reference.

Masked environment values, and the variables that feed them, are shown as `••••••••`. The minimum VS Code version is now 1.74 (needed for the log output channel).

## 1.0.19

Fixed the Activity Bar showing global variables as if they were a project's own variables. When a variable existed both in a project and in **Global Variables**, removing it from the project still left it in the project's **Variables** group. The entry there was the global value, shown with edit/remove buttons that had no effect. A project's **Variables** group now lists only the variables from its own sessions file (plus, in `inherit` mode, the ones inherited from the workspace-level file), and global variables appear only in the **Global Variables** group. Terminals and the resolved-command tooltips still use global variables as before.

## 1.0.18

Performance and variable improvements:

- Variables can reference other variables (`"javaBin": "${variable:jdk}/bin"`), to any depth. Circular references are left unresolved instead of looping.
- The Activity Bar tree reads each sessions file once per refresh instead of several times (the workspace-level file used to be re-read once per folder), and checking whether a file exists no longer costs a separate file-system call. This is most noticeable over Remote SSH, WSL and dev containers.
- Bursts of file-watcher and settings events are collapsed into a single tree refresh.
- Terminal and environment tooltips (the resolved commands, `env` and inheritance) are now built only when you hover over the item, not for every item on every refresh.
- Minimum VS Code version raised to 1.66 (needed for lazily built tooltips).

## 1.0.17

Added **global variables**: a new **Global Variables** group at the bottom of the Activity Bar tree manages variables saved in your user settings (`terminal-organizer-vscode.globalVariables`). They are available as `${variable:NAME}` in every project of every workspace, and a project's own variable with the same name wins. Each entry shows which projects override it.

Added support for **multi-root workspaces** ([#1](https://github.com/zbychpo/terminal-organizer-vscode/issues/1)):

- Every workspace folder now has its own sessions file, looked up at `.vscode/sessions.json` and then `sessions.json` (configurable through the new `terminal-organizer-vscode.sessionFileLocations` setting). Previously only the first folder's file was read.
- A multi-root workspace can also have a workspace-level sessions file next to its `.code-workspace` file.
- The Activity Bar shows one node per project, with inline **Active Session**/**Open Configuration** buttons, or **Generate Configuration** for a project without a file. A single-folder workspace looks the same as before.
- Commands run from the palette or the view title use the active editor's project or let you pick one. **Import** targets the imported file's project. **Run Terminal by Name** searches every project and accepts an optional `project` argument.
- A relative `cwd` and a bare `${workspaceFolder}` now resolve against the terminal's own project folder, and a terminal without a `cwd` in the second or later folder starts in that folder.
- New `terminal-organizer-vscode.multiRootMode` setting: `separate` (default) keeps every folder independent, while `inherit` lets folders inherit `variable`, `environments` and unset options from the workspace-level file, with a folder that has no file falling back to it. The current mode is shown at the top of the Activity Bar tree in a multi-root workspace. Hover over it for an explanation, click it to open the setting, or use the inline **Change Multi-root Mode** button, which saves the mode in the workspace settings.
- Session-related settings are now resource-scoped, so a folder's `.vscode/settings.json` can override them.
- Startup migration and `activateOnStartup` run per project. Only the first project to auto-activate closes existing terminals.

## 1.0.16

Added a batch of Activity Bar and configuration improvements:

- **Edit Terminal**: a new inline **Edit Terminal** ($(edit)) button on a terminal lets you change any of its fields - `name`, `commands`, `cwd`, `color`, `icon`, `env`, `joinOperator`, `shellPath`, `shellArgs`, `message`, `disabled`, `autoExecuteCommands`, `focus`, `hideFromUser`, `isTransient`, `strictEnv` - without opening `sessions.json` by hand. The field picker shows a one-line description of what each field does, so there's no need to look it up; `icon` is a searchable picker listing every built-in icon with its actual glyph instead of free text.
- **Add Session**: a new inline **Add Session** ($(add)) button on the **Sessions** group prompts for a name and creates an empty session, mirroring the existing **Add Variable**/**Add Environment** buttons.
- **Add Terminal**: a new inline **Add Terminal** ($(add)) button on a session appends a new standalone terminal to it, and the same button on a split-terminal group appends a new terminal to that group; both prompt for a name validated against every terminal name already used in any session.
- **Reordering**: sessions, split-terminal groups, and individual terminals (standalone or inside a group) all have inline **Move Up**/**Move Down** buttons to reorder them.
- **Masking environment variable values**: an environment can set `mask` to a list of its own variable names whose value should be shown as `••••••••` instead of in the clear across the Activity Bar (its own row, tooltips, and any terminal's resolved `env` tooltip) - masking also propagates to anything that inherits the variable through `inherits`. The real value is still used when a terminal launches; a new inline **toggle mask** ($(eye)) button on an environment variable flips it.
- **Activate Multiple Sessions**: a new command (and Activity Bar title-bar button, next to **Active Session**) lets you check off several sessions and activates them one after another without killing the terminals from the ones activated just before.
- **Import from VS Code tasks**: `.vscode/tasks.json` is now a supported import source alongside npm, composer, Make, Gradle, Pipenv, Ant, Grunt, and Gulp.
- **Simpler starter configuration**: "Generate Configuration" now creates a single empty `default` session instead of a filled-in demo session, so there's nothing to delete before you start adding your own terminals.

## 1.0.15

Fixed **Import** (from `Makefile`, `package.json`, `composer.json`, Gradle, Pipenv, Ant, Grunt, and Gulp) so re-importing into a session no longer duplicates terminals: a target/script whose name already exists in that session now has its command/cwd replaced in place (keeping it in its split-terminal group if it was in one), while a genuinely new name is still appended as before.

## 1.0.14

Added an inline **Duplicate Terminal** (copy) button to a single terminal in the Activity Bar's **Sessions** tree: it prompts for a name (pre-filled with a unique "name (copy)" suggestion, validated against every terminal name already used in any session) and inserts a full copy of that terminal right after the original - staying inside the same split-terminal group if the original was part of one.

## 1.0.13

Added inheritance for **Environments**: an environment can now set `inherits` to a list of other environment names, resolved before its own variables - environments later in the list override values from earlier ones, and the environment's own variables always win over anything inherited. A new inline **Edit Inheritance** button on each environment opens a checklist of the other available environments (pre-checked with the current value, current environment excluded) to add or clear from its inheritance, rejecting any selection that would create a circular chain. Hovering over an environment in the Activity Bar now shows its fully resolved variables (after inheritance is applied, with inherited-only values marked), matching how a terminal's tooltip already shows its fully resolved commands and `env`.

## 1.0.12

Added an inline **Duplicate** (copy) button to both sessions and environments in the Activity Bar explorer: it prompts for a name (pre-filled with a unique "name (copy)" suggestion, validated against existing names) and creates a full copy of the session's terminals/split-terminal groups or the environment's variables under that name.

## 1.0.11

Added a top-level `joinOperator` config (and matching `terminal-organizer-vscode.joinOperator` workspace setting), editable from the Activity Bar's **Global Configs** group, that sets the default operator used to join a terminal's multiple commands. A terminal's own `joinOperator` still overrides this global value, and if neither is set the previous OS-based default (`&` on Windows, `;` elsewhere) is used. The Sessions tree's per-terminal preview reflects the resolved operator too.

## 1.0.10

Added inline **Remove Terminal** and **Remove Terminal Group** buttons in the Activity Bar's **Sessions** tree: a single terminal node now has its own trash button that removes just that terminal (including one inside a split-terminal group, without disturbing the rest of the group), and a split-terminal group node has a trash button that removes the whole group in one click.

## 1.0.9

Added an inline **Remove Session** button (next to the existing Active Session button) to each session in the Activity Bar's **Sessions** group, so a whole session can be deleted with one click instead of going through the command palette's session picker. The default session is still protected from removal.

## 1.0.8

Added an **import** button to the Activity Bar's **Variables** group that reads a `.env`-style file (comments, `export` prefixes, and quoted values are handled) and adds every `KEY=value` line as a variable. After importing, you can optionally name an environment to add alongside it - one with the same keys, each pointing back at the imported variable via `${variable:NAME}` instead of duplicating the raw value.

## 1.0.7

Added GUI editing for **Global Configs** items in the Activity Bar explorer: an inline edit button now opens a QuickPick/InputBox tailored to the setting's type — Yes/No for booleans, a theme picker for `theme`, a session picker for `active`, and a multi-select node picker (Global Configs, Variables, Environments, session names, split-terminal group names, environment names) for `openNodeOnStart` — and saves the value through the same settings.json/sessions.json resolution used elsewhere.

## 1.0.6

Added **Environments**: named sets of environment variables (`environments` in `sessions.json`, managed from the Activity Bar's new **Environments** section). The one marked active (`activeEnvironment`) is automatically merged into every terminal's `env` right before a session is activated — keys a terminal already defines in its own `env` win over the active environment's value, and any keys the terminal doesn't define are filled in from the environment. The Sessions tree's per-terminal preview now shows the resulting merged `env` that will actually be passed to the terminal.

## 1.0.4

Added `openNodeOnStart`, a config option (and matching `terminal-organizer-vscode.openNodeOnStart` workspace setting) that lists node names — "Sessions", "Variables", a session name, or a split-terminal group name — to expand by default in the Activity Bar explorer view.

## 1.0.3

Fixed a bug where the startup schema check matched the dead `cdn.statically.io` schema URL as "up to date" (both contained `/v11/`), so the config's `$schema` never got migrated to the bundled schema. The check now compares against the exact bundled schema URI.

## 1.0.2

Removed required "default" from schema

## 1.0.1

Fixed README.md

## 1.0.0

Initial version
