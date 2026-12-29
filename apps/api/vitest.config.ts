import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * WHY unplugin-swc IS REQUIRED FOR NESTJS 12 VITEST:
 * Default Vite/esbuild strips TypeScript decorator metadata (design:paramtypes),
 * which causes NestJS constructor dependency injection to receive undefined in tests.
 * Compiling with SWC decoratorMetadata keeps unit and integration tests faithful to tsc.
 */
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.spec.ts'],
  },
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2023',
        parser: {
          syntax: 'typescript',
          decorators: true,
        },
        transform: {
          legacyDecorator: true,
          decoratorMetadata: true,
        },
      },
    }),
  ],
});
