// Lint rules for the project. They encode the coding standard in
// docs/CODING_STANDARD.md (a JavaScript reading of the SE-EDU Java coding
// standard, basic + intermediate rules). Run `npm run lint`, or
// `npm run lint:fix` to apply the layout rules automatically.
import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';

const LAYOUT_RULES = {
    // 4-space blocks; wrapped call arguments / parameters / chains get 8
    '@stylistic/indent': ['error', 4, {
        SwitchCase: 1,
        CallExpression: { arguments: 2 },
        FunctionDeclaration: { parameters: 2 },
        FunctionExpression: { parameters: 2 },
        MemberExpression: 2,
        flatTernaryExpressions: false,
        offsetTernaryExpressions: true,
    }],
    '@stylistic/max-len': ['error', {
        code: 120,
        ignoreUrls: true,
        ignoreRegExpLiterals: true,
        ignorePattern: '^\\s*// eslint-',
    }],
    // K&R braces, never on one line with the statement
    '@stylistic/brace-style': ['error', '1tbs', { allowSingleLine: false }],
    'curly': ['error', 'all'],
    '@stylistic/max-statements-per-line': ['error', { max: 1 }],
    // break before an operator, after a comma
    '@stylistic/operator-linebreak': ['error', 'before', { overrides: { '=': 'after' } }],
    '@stylistic/comma-style': ['error', 'last'],
    '@stylistic/comma-dangle': ['error', 'always-multiline'],
    '@stylistic/space-infix-ops': 'error',
    '@stylistic/keyword-spacing': 'error',
    '@stylistic/comma-spacing': 'error',
    '@stylistic/semi': ['error', 'always'],
    '@stylistic/semi-spacing': 'error',
    '@stylistic/space-before-blocks': 'error',
    '@stylistic/no-tabs': 'error',
    '@stylistic/no-trailing-spaces': 'error',
    '@stylistic/no-multiple-empty-lines': ['error', { max: 1, maxBOF: 0, maxEOF: 0 }],
    '@stylistic/eol-last': 'error',
    '@stylistic/quotes': ['error', 'single', { avoidEscape: true }],
    '@stylistic/arrow-parens': ['error', 'always'],
    '@stylistic/spaced-comment': ['error', 'always', { block: { balanced: true } }],
    '@stylistic/lines-between-class-members': ['error', 'always', { exceptAfterSingleLine: true }],
};

const NAMING_RULES = {
    'camelcase': ['error', { properties: 'never', ignoreDestructuring: true }],
    'one-var': ['error', 'never'],
    'no-var': 'error',
    'prefer-const': 'error',
    'eqeqeq': ['error', 'always'],
};

const DOC_RULES = {
    // header comments for every class and every exported / public function
    'jsdoc/require-jsdoc': ['error', {
        publicOnly: false,
        require: {
            ClassDeclaration: true,
            FunctionDeclaration: false,
            MethodDefinition: false,
        },
        contexts: [
            'ExportNamedDeclaration > FunctionDeclaration',
            'MethodDefinition:not([key.type="PrivateIdentifier"]):not([kind="get"]):not([kind="set"])'
                + ':not([kind="constructor"])',
        ],
        checkConstructors: false,
        checkGetters: false,
        checkSetters: false,
    }],
    // a header comment must say something (lint:fix inserts empty stubs)
    'jsdoc/require-description': ['error', { checkConstructors: false }],
    'jsdoc/check-alignment': 'error',
    'jsdoc/check-param-names': 'error',
    'jsdoc/no-multi-asterisks': 'error',
    'jsdoc/require-asterisk-prefix': 'error',
};

export default [
    // .claude/worktrees: other sessions' checkouts of this repo (with their own dist/ and node_modules/)
    { ignores: ['dist/**', 'release/**', 'node_modules/**', 'models/**', 'motions/**', '.claude/worktrees/**'] },
    js.configs.recommended,
    {
        files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
        plugins: { '@stylistic': stylistic, jsdoc },
        languageOptions: {
            ecmaVersion: 2023,
            sourceType: 'module',
            globals: { ...globals.browser },
        },
        rules: {
            ...LAYOUT_RULES,
            ...NAMING_RULES,
            ...DOC_RULES,
            'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
        },
    },
    {
        files: ['electron/**/*.cjs', 'scripts/**/*.mjs', 'test/**/*.mjs', 'eslint.config.mjs'],
        languageOptions: { globals: { ...globals.node } },
    },
    {
        files: ['**/*.cjs'],
        languageOptions: { sourceType: 'commonjs' },
    },
    {
        // tests and dev scripts: header comments are optional (see the standard)
        files: ['test/**/*.mjs', 'scripts/**/*.mjs'],
        rules: { 'jsdoc/require-jsdoc': 'off' },
    },
];
