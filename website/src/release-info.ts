import packageJson from "../../package.json";

export const releaseVersion = packageJson.version;
export const minimumNodeVersion = packageJson.engines.node.replace(">=", "");
export const MINIMUM_CODEX_VERSION = "0.178.0";
