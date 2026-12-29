import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * WHY ONE ROOT ESLINT 9 FLAT CONFIG:
 * A single flat config enforces strict TypeScript rules (like banning `any`) across
 * `packages/shared`, `apps/api`, and `apps/mobile` without diverging per workspace,
 * while keeping workspace specific overrides explicit and documented below.
 */
export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.expo/**',
      '**/android/**',
      '**/ios/**',
      '**/coverage/**',
      '**/*.d.ts',
      '.agents/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: {
        ...globals.es2023,
      },
    },
    rules: {
      // WHY: AGENTS.md enforces strict typing and forbids unverified `any` across all workspaces.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['apps/api/**/*.ts', 'packages/shared/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      // WHY: NestJS constructor injection relies on runtime decorator metadata (`design:paramtypes`).
      // Enforcing `import type` on injected service classes breaks NestJS DI at runtime.
      '@typescript-eslint/consistent-type-imports': 'off',
      // WHY: NestJS `@Module()` declarations are intentionally empty classes.
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },
  {
    files: ['apps/mobile/**/*.{ts,tsx,mts}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      // WHY: React Native Metro (`metro.config.js`) and CJS tool configs require `require()`.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['**/*.spec.ts', '**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'no-console': 'off',
    },
  },
  // WHY: Keep Prettier last so ESLint never emits formatting rules that conflict with Prettier.
  prettierConfig,
);
