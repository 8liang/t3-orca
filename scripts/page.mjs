import { readFileSync } from "node:fs";

const TEMPLATE = new URL("../assets/tier-profile.html", import.meta.url);
const MARKER = "<!--T3_ORCA_DATA-->";

const inlineJson = (value) =>
  JSON.stringify(value)
    .replace(/[<>&\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function injectScript(html, name, value) {
  const index = html.indexOf(MARKER);
  if (index < 0) throw new Error("Could not find the data marker in the configurator page.");
  return `${html.slice(0, index)}<script>window.${name} = ${inlineJson(value)};</script>\n${html.slice(index)}`;
}

export function renderPage(catalog, profile) {
  const chosen = new Set(Object.values(profile.tiers).filter(Boolean).map((tier) => `${tier.provider}:${tier.model}`));
  const providers = catalog.providers
    .map(({ id, label, models }) => ({
      id,
      label,
      models: models
        .filter((model) => !model.hidden || chosen.has(`${id}:${model.id}`))
        .map(({ id: modelId, label: modelLabel, options }) => ({ id: modelId, label: modelLabel, options })),
    }))
    .filter((provider) => provider.models.length);
  return injectScript(readFileSync(TEMPLATE, "utf8"), "__T3_ORCA__", { providers, ...profile });
}
