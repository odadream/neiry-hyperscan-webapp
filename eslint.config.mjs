import tseslint from 'typescript-eslint';

export default tseslint.config(
  tseslint.configs.recommended,
  {
    files: ['apps/cli/src/**/*.ts', 'packages/neiry-ble-core/src/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: ['./apps/cli/tsconfig.json', './packages/neiry-ble-core/tsconfig.json'],
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/*.js'],
  }
);
