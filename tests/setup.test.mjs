import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { catalogFromCapabilities, readT3Catalog } from "../scripts/catalog.mjs";
import { renderPage } from "../scripts/page.mjs";
import { parseTiers, resolveProfile } from "../scripts/profile.mjs";

const script = fileURLToPath(new URL("../scripts/setup.mjs", import.meta.url));
const effort = { id: "effort", type: "select", options: [{ id: "low" }, { id: "high", isDefault: true }, { id: "ultrathink" }], promptInjectedValues: ["ultrathink"] };
const model = (slug, extra = {}) => ({ slug, name: slug, capabilities: { optionDescriptors: [effort] }, ...extra });
const snapshot = (instanceId, driver, models, extra = {}) =>
  ({ instanceId, driver, displayName: instanceId, enabled: true, installed: true, status: "ready", auth: { status: "authenticated" }, models, ...extra });

function makeHome(t) {
  const home = mkdtempSync(join(tmpdir(), "t3-orca-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, "caches"));
  mkdirSync(join(home, "userdata"));
  const files = [
    snapshot("claudeAgent", "claudeAgent", [model("opus-6", { aliases: ["opus"] }), model("opus-5")]),
    snapshot("mine", "claudeAgent", [
      model("fav"),
      model("a/flash", { capabilities: { optionDescriptors: [effort, { id: "fastMode", type: "boolean" }] } }),
      model("old", { isLegacy: true }),
    ]),
    snapshot("removed", "claudeAgent", [model("ghost")]),
    snapshot("off", "codex", [model("sol")]),
    snapshot("codex", "codex", [model("sol")], { enabled: false }),
    snapshot("cursor", "cursor", [model("x")], { auth: { status: "unauthenticated" } }),
  ];
  for (const file of files) writeFileSync(join(home, "caches", `${file.instanceId}.json`), JSON.stringify(file));
  writeFileSync(join(home, "caches", "broken.json"), "{");
  writeFileSync(join(home, "userdata", "settings.json"), JSON.stringify({
    providerInstances: { mine: { enabled: true }, off: { enabled: false }, claudeAgent: {} },
    providerModelPreferences: { claudeAgent: { hiddenModels: ["opus-5"] } },
    favorites: [{ provider: "mine", model: "fav" }],
    defaultModelSelection: { instanceId: "mine", model: "a/flash" },
  }));
  return home;
}

test("the catalog lists only usable providers and marks hidden models", (t) => {
  const catalog = readT3Catalog(makeHome(t));
  assert.deepEqual(catalog.providers.map((provider) => provider.id), ["mine", "claudeAgent"]);
  assert.deepEqual(catalog.providers[1].models.map((item) => [item.id, item.hidden]), [["opus-6", false], ["opus-5", true]]);
  assert.deepEqual(catalog.providers[0].models[0].options[0], { id: "effort", values: ["low", "high"], default: "high" });
  assert.equal(readT3Catalog("/nonexistent"), null);
});

test("a new profile defaults to models that exist", (t) => {
  const catalog = readT3Catalog(makeHome(t));
  const target = { provider: "mine", model: "a/flash", options: {} };
  assert.deepEqual(resolveProfile(catalog, "").tiers, { coding: target, review: { special: "parent" }, ui: target });
  catalog.defaultModel = { provider: "codex", model: "sol" };
  assert.equal(resolveProfile(catalog, "").tiers.coding.model, "fav");
});

test("saved tiers are kept when live and replaced with a note when not", (t) => {
  const catalog = readT3Catalog(makeHome(t));
  const { tiers, notes, dropped } = resolveProfile(catalog, `
tiers:
  ui: opus @ low
  code: mine:a/flash @ high, fastMode=true, bogus=1
  fast: code @ low
  review: codex:sol @ high
  docs: opus
`);
  assert.deepEqual(tiers.ui, { provider: "claudeAgent", model: "opus-6", options: { effort: "low" } });
  assert.deepEqual(tiers.coding, { provider: "mine", model: "a/flash", options: { effort: "high", fastMode: true } });
  assert.deepEqual(tiers.review, { special: "parent" });
  assert.match(notes.review, /codex:sol/);
  assert.deepEqual(dropped, ["docs"]);
});

test("references, hidden saved models, and the expanded form resolve", (t) => {
  const catalog = readT3Catalog(makeHome(t));
  const profile = resolveProfile(catalog, `
tiers:
  coding:
    provider: claudeAgent
    model: "opus-5"
    options:
      effort: low
  ui: coding @ high
  review: review
`);
  assert.deepEqual(profile.tiers.coding, { provider: "claudeAgent", model: "opus-5", options: { effort: "low" } });
  assert.equal(profile.tiers.ui.options.effort, "high");
  assert.deepEqual(profile.tiers.review, { special: "parent" });
  assert.match(renderPage(catalog, profile), /"id":"opus-5"/);
  assert.deepEqual(parseTiers('tiers:\n  ui: "a:b[1m] @ effort=max" # note\n'), { ui: "a:b[1m] @ effort=max" });
});

test("capabilities payloads work as a fallback and page data is escaped", () => {
  const payload = { inheritedProviderInstanceId: "p", inheritedModel: "m", providers: [
    { providerInstanceId: "p", canRunChildTask: true, constraints: [], models: [{ id: "m", label: "</script><b>" }] },
    { providerInstanceId: "q", canRunChildTask: false, constraints: ["x"], models: [{ id: "n" }] },
  ] };
  const catalog = catalogFromCapabilities({ content: [{ type: "text", text: JSON.stringify(payload) }] });
  assert.deepEqual(catalog.providers.map((provider) => provider.id), ["p"]);
  assert.ok(!renderPage(catalog, resolveProfile(catalog, "")).includes("</script><b>"));
  assert.throws(() => catalogFromCapabilities({}), /providers/);
});

test("setup opens the nearest profile and the detached bridge saves to it", async (t) => {
  const home = makeHome(t);
  const project = realpathSync(mkdtempSync(join(tmpdir(), "t3-orca-project-")));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: project });
  mkdirSync(join(project, "sub"));
  const env = { ...process.env, T3CODE_HOME: home };
  const info = JSON.parse(execFileSync(process.execPath, [script], { cwd: join(project, "sub"), env, encoding: "utf8" }));
  t.after(() => process.kill(info.pid));
  assert.equal(info.config, join(project, ".t3-orca", "tiers.yaml"));
  assert.equal(info.configExists, false);
  const { port, path } = info.preview_open.target;
  const url = `http://127.0.0.1:${port}${path}`;
  assert.match(await (await fetch(url)).text(), /__T3_ORCA_BRIDGE__/);
  const saved = await fetch(url.replace("/page", "/save"), { method: "POST", body: "tiers:\n  ui: opus\n" });
  assert.equal(saved.status, 200);
  assert.equal(readFileSync(info.config, "utf8"), "tiers:\n  ui: opus\n");

  const missing = spawnSync(process.execPath, [script], { cwd: project, env: { ...env, T3CODE_HOME: "/nonexistent" }, encoding: "utf8" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--capabilities/);
});
