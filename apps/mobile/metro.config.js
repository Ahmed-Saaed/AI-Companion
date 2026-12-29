/**
 * WHY EXPLICIT MONOREPO WATCH FOLDERS AND NODE_MODULES PATHS:
 * Metro starts inside apps/mobile, while @ai-companion/shared lives in ../../packages/shared
 * and hoisted dependencies live in ../../node_modules. Registering both paths ensures Metro
 * watches shared contract rebuilds and resolves hoisted React/React Native singletons cleanly.
 */
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [monorepoRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

module.exports = config;
