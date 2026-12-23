import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// The code in src/ was recovered from a bundle (see README: fork of Terminal
// Keeper), so rules that only ask for a different style are off: "var"
// exports, "any" and "@ts-..." comments are everywhere. What's left on finds
// likely mistakes.
export default tseslint.config(
    { ignores: ['dist/**', 'out/**', 'node_modules/**', '.vscode-test/**'] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['src/**/*.ts'],
        rules: {
            // Checked by tsc.
            'no-undef': 'off',
            'no-var': 'off',
            'prefer-const': 'off',
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true }
            ]
        }
    }
);
