#!/usr/bin/env node
// One command for `$t3-orca setup`: find the project profile, read the live
// catalog, build the form, start the save bridge in the background, and print
// the exact `preview_open` arguments.
// Usage: node <skill-dir>/scripts/setup.mjs [--project <dir>] [--capabilities <file|->] [--foreground]
// --foreground keeps this process alive with the bridge, for harnesses that kill
// detached children.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { catalogFromCapabilities, readT3Catalog } from "./catalog.mjs";
import { renderPage } from "./page.mjs";
import { resolveProfile } from "./profile.mjs";
import { resolveProjectRoot } from "./save-tier-profile.mjs";

const BRIDGE = fileURLToPath(new URL("./tier-profile-bridge.mjs", import.meta.url));

/** The nearest directory with a saved profile, up to the project root. */
export function findConfigBase(cwd) {
  const start = realpathSync(cwd);
  const root = resolveProjectRoot(start);
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".t3-orca", "tiers.yaml"))) return dir;
    if (dir === root || dir === dirname(dir)) return root;
  }
}

async function startBridge(project, page, workDir, foreground) {
  const readyFile = join(workDir, "ready.json");
  const logFile = join(workDir, "bridge.log");
  const log = openSync(logFile, "a");
  const child = spawn(process.execPath, [BRIDGE, "--project", project, "--page", page, "--ready-file", readyFile], {
    detached: !foreground,
    stdio: ["ignore", log, log],
  });
  let exited = false;
  child.once("exit", () => { exited = true; });
  child.once("error", () => { exited = true; });
  for (let waited = 0; waited < 5000 && !exited; waited += 25) {
    if (existsSync(readyFile)) {
      try {
        const info = JSON.parse(readFileSync(readyFile, "utf8"));
        if (!foreground) child.unref();
        return info;
      } catch {
        // Still being written.
      }
    }
    await new Promise((done) => setTimeout(done, 25));
  }
  if (!exited) child.kill();
  throw new Error(`Save bridge did not start: ${readFileSync(logFile, "utf8").trim() || "timed out"}`);
}

export async function setup({ project, capabilities, foreground = false } = {}) {
  const base = project ? realpathSync(resolve(project)) : findConfigBase(process.cwd());
  const catalog = capabilities
    ? catalogFromCapabilities(JSON.parse(readFileSync(capabilities === "-" ? 0 : capabilities, "utf8")))
    : readT3Catalog();
  if (!catalog?.providers.length) {
    throw new Error("No live T3 Code catalog on this machine. Call orchestrator_capabilities and rerun with --capabilities <file|->.");
  }
  const target = join(base, ".t3-orca", "tiers.yaml");
  const profile = resolveProfile(catalog, existsSync(target) ? readFileSync(target, "utf8") : "");
  const workDir = mkdtempSync(join(tmpdir(), "t3-orca-"));
  const page = join(workDir, "tier-profile.html");
  writeFileSync(page, renderPage(catalog, profile), { mode: 0o600 });
  const bridge = await startBridge(base, page, workDir, foreground);
  return {
    preview_open: { target: { kind: "environment-port", port: bridge.port, path: bridge.pageRoute }, open: true },
    config: target,
    configExists: existsSync(target),
    offlinePage: page,
    pid: bridge.pid,
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({
      options: { project: { type: "string" }, capabilities: { type: "string" }, foreground: { type: "boolean" } },
    });
    console.log(JSON.stringify(await setup(values)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
