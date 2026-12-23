import * as terminalBrowserify from '@vscode-utility/terminal-browserify';
import { applyGlobalJoinOperator } from './join-operator-merge';
import { substituteVariablesDeep } from './variable-substitution';
import { resolveVscodeVariablesDeep } from './vscode-variable-resolver';

// A terminal's commands as one line, joined and with every placeholder
// resolved - the same text a launched terminal gets. effectiveConfig comes
// from Configuration.loadEffective().
export var getResolvedCommandLine = (terminal, effectiveConfig, folderPath?: string): string => {
  const { variable, joinOperator: globalJoinOperator } = effectiveConfig || {};
  const { commands = [], joinOperator } = applyGlobalJoinOperator(terminal, globalJoinOperator) || {};
  const resolved = substituteVariablesDeep(resolveVscodeVariablesDeep(commands, folderPath), resolveVscodeVariablesDeep(variable, folderPath));
  return (resolved || []).join(` ${terminalBrowserify.TerminalApi.instance().getJoinOperator(joinOperator)} `);
};
