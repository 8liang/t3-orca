// The live provider/model catalog, read from T3 Code's own snapshot files so no
// agent has to copy the `orchestrator_capabilities` JSON by hand.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function normalizeOption(descriptor) {
  if (descriptor.type === "boolean") {
    return { id: descriptor.id, values: [false, true], default: descriptor.currentValue };
  }
  const injected = new Set(descriptor.promptInjectedValues ?? []);
  const options = (descriptor.options ?? []).filter((option) => !injected.has(option.id));
  return {
    id: descriptor.id,
    values: options.map((option) => option.id),
    default: descriptor.currentValue ?? options.find((option) => option.isDefault)?.id,
  };
}

// Same availability rules as T3 Code's `orchestrator_capabilities`.
function isUsable(snapshot, instance) {
  return (
    instance?.enabled !== false &&
    snapshot.enabled === true &&
    snapshot.installed === true &&
    snapshot.availability !== "unavailable" &&
    snapshot.status !== "error" &&
    snapshot.status !== "disabled" &&
    snapshot.auth?.status !== "unauthenticated"
  );
}

/** Returns null when this machine has no readable T3 Code snapshot. */
export function readT3Catalog(t3Home = process.env.T3CODE_HOME || join(homedir(), ".t3")) {
  const cacheDir = join(t3Home, "caches");
  const settingsPath = join(t3Home, "userdata", "settings.json");
  if (!existsSync(cacheDir) || !existsSync(settingsPath)) return null;

  let settings;
  try {
    settings = readJson(settingsPath);
  } catch {
    return null;
  }
  const instances = settings.providerInstances ?? {};
  const favorites = settings.favorites ?? [];
  const order = Object.keys(instances);
  const providers = [];

  for (const file of readdirSync(cacheDir).filter((name) => name.endsWith(".json")).sort()) {
    let snapshot;
    try {
      snapshot = readJson(join(cacheDir, file));
    } catch {
      continue;
    }
    const id = snapshot?.instanceId;
    if (!id || !Array.isArray(snapshot.models)) continue;
    // Removed instances leave their snapshot behind. Only built-in instances
    // (id === driver) may be absent from settings.
    if (!instances[id] && id !== snapshot.driver) continue;
    if (!isUsable(snapshot, instances[id])) continue;

    const hidden = new Set(settings.providerModelPreferences?.[id]?.hiddenModels ?? []);
    const models = snapshot.models.map((model) => {
      const favorite = favorites.some((item) => item.provider === id && item.model === model.slug);
      return {
        id: model.slug,
        label: model.name || model.slug,
        aliases: model.aliases ?? [],
        options: (model.capabilities?.optionDescriptors ?? []).map(normalizeOption),
        favorite,
        hidden: !model.isCustom && (hidden.has(model.slug) || (Boolean(model.isLegacy) && !favorite)),
      };
    });
    if (models.length) {
      providers.push({ id, driver: snapshot.driver, label: snapshot.displayName || id, models });
    }
  }
  const rank = (provider) => (order.includes(provider.id) ? order.indexOf(provider.id) : order.length);
  providers.sort((a, b) => rank(a) - rank(b));

  const selected = settings.defaultModelSelection;
  return {
    providers,
    defaultModel: selected ? { provider: selected.instanceId, model: selected.model } : null,
  };
}

/** Accepts an `orchestrator_capabilities` result, for machines without snapshot files. */
export function catalogFromCapabilities(raw) {
  let payload = raw;
  const text = Array.isArray(payload?.content) && payload.content.find((item) => typeof item?.text === "string")?.text;
  if (text) payload = JSON.parse(text);
  if (payload?.result && !payload.providers) payload = payload.result;
  if (payload?.structuredContent?.providers) payload = payload.structuredContent;
  if (!Array.isArray(payload?.providers)) {
    throw new Error('Invalid capabilities payload: expected a "providers" array.');
  }
  return {
    providers: payload.providers
      .filter((provider) => provider.canRunChildTask !== false && !provider.constraints?.length && provider.models?.length)
      .map((provider) => ({
        id: provider.providerInstanceId,
        driver: provider.driverKind,
        label: provider.displayName || provider.providerInstanceId,
        models: provider.models.map((model) => ({
          id: model.id,
          label: model.label || model.id,
          aliases: [],
          options: model.options ?? [],
          favorite: Boolean(model.favorite),
          hidden: false,
        })),
      })),
    defaultModel: payload.inheritedModel
      ? { provider: payload.inheritedProviderInstanceId, model: payload.inheritedModel }
      : null,
  };
}
