import type { ESLint, Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import migrationConsoleLogRule = require('./eslint-rules/migration-console-log')


// The web app's lint, replacing what Create React App ran in its build: the rules of eslint-config-react-app
// (its TypeScript override and the react-hooks rules), without the plugins that package carries for Flow,
// import ordering, jsx-a11y and react, which the app never configured.
const reactAppRules: Linter.RulesRecord = {
  'array-callback-return': 'warn',
  eqeqeq: ['warn', 'smart'],
  'no-caller': 'warn',
  'no-cond-assign': ['warn', 'except-parens'],
  'no-const-assign': 'warn',
  'no-control-regex': 'warn',
  'no-delete-var': 'warn',
  'no-dupe-args': 'warn',
  'no-dupe-keys': 'warn',
  'no-duplicate-case': 'warn',
  'no-empty-character-class': 'warn',
  'no-empty-pattern': 'warn',
  'no-eval': 'warn',
  'no-ex-assign': 'warn',
  'no-extend-native': 'warn',
  'no-extra-bind': 'warn',
  'no-extra-label': 'warn',
  'no-fallthrough': 'warn',
  'no-func-assign': 'warn',
  'no-implied-eval': 'warn',
  'no-invalid-regexp': 'warn',
  'no-iterator': 'warn',
  'no-label-var': 'warn',
  'no-labels': ['warn', { allowLoop: true, allowSwitch: false }],
  'no-lone-blocks': 'warn',
  'no-loop-func': 'warn',
  'no-multi-str': 'warn',
  'no-global-assign': 'warn',
  'no-unsafe-negation': 'warn',
  'no-new-func': 'warn',
  'no-new-wrappers': 'warn',
  'no-obj-calls': 'warn',
  'no-octal': 'warn',
  'no-octal-escape': 'warn',
  'no-regex-spaces': 'warn',
  'no-restricted-syntax': ['warn', 'WithStatement'],
  'no-script-url': 'warn',
  'no-self-assign': 'warn',
  'no-self-compare': 'warn',
  'no-sequences': 'warn',
  'no-shadow-restricted-names': 'warn',
  'no-sparse-arrays': 'warn',
  'no-template-curly-in-string': 'warn',
  'no-this-before-super': 'warn',
  'no-throw-literal': 'warn',
  'no-unreachable': 'warn',
  'no-unused-labels': 'warn',
  'no-useless-computed-key': 'warn',
  'no-useless-concat': 'warn',
  'no-useless-escape': 'warn',
  'no-useless-rename': 'warn',
  'no-with': 'warn',
  'no-whitespace-before-property': 'warn',
  'require-yield': 'warn',
  'rest-spread-spacing': ['warn', 'never'],
  'unicode-bom': ['warn', 'never'],
  'use-isnan': 'warn',
  'valid-typeof': 'warn',
  'getter-return': 'warn',
  'no-restricted-properties': [
    'error',
    { object: 'require', property: 'ensure', message: 'Please use import() instead.' },
    { object: 'System', property: 'import', message: 'Please use import() instead.' },
  ],
  // The TypeScript versions of the base rules, as in eslint-config-react-app's override for .ts and .tsx files.
  '@typescript-eslint/consistent-type-assertions': 'warn',
  '@typescript-eslint/no-array-constructor': 'warn',
  '@typescript-eslint/no-redeclare': 'warn',
  '@typescript-eslint/no-use-before-define': [
    'warn',
    { functions: false, classes: false, variables: false, typedefs: false },
  ],
  '@typescript-eslint/no-unused-expressions': [
    'error',
    { allowShortCircuit: true, allowTernary: true, allowTaggedTemplates: true },
  ],
  '@typescript-eslint/no-unused-vars': ['warn', { args: 'none', ignoreRestSiblings: true }],
  '@typescript-eslint/no-useless-constructor': 'warn',
  'react-hooks/rules-of-hooks': 'error',
  'react-hooks/exhaustive-deps': 'warn',
}

// One flat config for the whole repository. ESLint loads this file through jiti.
const config: Linter.Config[] = [
  { ignores: ['**/node_modules/**', '**/build/**', 'packages/back/public/**'] },
  {
    files: ['packages/front/src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' },
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      // The plugin's own typings do not match ESLint's Plugin type (its configs.flat entry).
      'react-hooks': reactHooks as unknown as ESLint.Plugin,
    },
    rules: reactAppRules,
  },
  {
    files: ['packages/back/migrations/**/*.js'],
    plugins: {
      'custom-migration': {
        rules: {
          'migration-console-log': migrationConsoleLogRule,
        },
      },
    },
    rules: {
      'custom-migration/migration-console-log': 'error',
    },
  },
]

export default config
