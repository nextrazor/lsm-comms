const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const sharedRoot = path.resolve(__dirname, "../../packages/shared");
const config = getDefaultConfig(__dirname);
config.watchFolders = [sharedRoot];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = config;
