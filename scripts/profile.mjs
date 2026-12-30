// Reads tiers.yaml and turns it into the three form rows. Every prefilled
// target exists in the live catalog; nothing is hard-coded.

export const TIERS = ["coding", "review", "ui"];
const EFFORT_KEYS = ["reasoningEffort", "effort", "reasoning_effort", "thinking_level", "thought_level"];

export const effortOption = (model) => model?.options.find((option) => EFFORT_KEYS.includes(option.id));

const unquote = (text) => {
  const value = text.trim();
  if (/^".*"$/.test(value)) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }
  return /^'.*'$/.test(value) ? value.slice(1, -1).replace(/''/g, "'") : value;
};

/** Parses the `tiers:` block: compact scalars plus the expanded provider/model/options form. */
export function parseTiers(text) {
  const tiers = {};
  let base = -1;
  let tierIndent = null;
  let current = null;
  let optionsIndent = null;
  for (const raw of String(text).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, "");
    if (!line.trim()) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (base < 0) {
      if (/^\s*tiers\s*:/.test(line)) base = indent;
      continue;
    }
    if (indent <= base) break;
    const match = line.trim().match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const [, key, value] = match;
    tierIndent ??= indent;
    if (indent === tierIndent) {
      optionsIndent = null;
      current = value ? null : { options: {} };
      tiers[key] = value ? unquote(value) : current;
    } else if (current) {
      if (optionsIndent !== null && indent > optionsIndent) {
        current.options[key] = unquote(value);
      } else if (key === "options") {
        optionsIndent = indent;
      } else {
        optionsIndent = null;
        current[key] = unquote(value);
      }
    }
  }
  return tiers;
}

const tokens = (text) => text.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)*/g) ?? [];

function findModel(catalog, head) {
  const all = catalog.providers.flatMap((provider) => provider.models.map((model) => ({ provider, model })));
  const split = head.indexOf(":");
  if (split > 0) {
    const provider = head.slice(0, split).trim();
    const model = head.slice(split + 1).trim();
    return all.find((item) => item.provider.id === provider && item.model.id === model) ?? null;
  }
  // The provider's own login first, then favorites.
  const visible = all
    .filter((item) => !item.model.hidden)
    .sort((a, b) =>
      (b.provider.id === b.provider.driver) - (a.provider.id === a.provider.driver) ||
      b.model.favorite - a.model.favorite);
  const name = head.toLowerCase();
  const exact = visible.find(({ model }) =>
    [model.id, model.label, ...model.aliases].some((value) => value.toLowerCase() === name));
  if (exact) return exact;
  const wanted = tokens(head);
  const loose = wanted.length < 2 ? [] : visible.filter(({ model }) => {
    const have = new Set(tokens(`${model.id} ${model.label}`));
    return wanted.every((token) => have.has(token));
  });
  // Several different models match: do not guess.
  const names = new Set(loose.map(({ model }) => model.id.split("/").pop().replace(/\[.*\]$/, "")));
  return names.size === 1 ? loose[0] : null;
}

/** Keeps only options the model advertises, with the advertised value type. */
function supportedOptions(model, entries, bare) {
  const out = {};
  const put = (option, value) => {
    const known = option?.values.find((item) => String(item) === String(value));
    if (known !== undefined) out[option.id] = known;
  };
  if (bare) {
    const has = (option) => option.values.some((item) => String(item) === bare);
    const effort = effortOption(model);
    put(effort && has(effort) ? effort : model.options.find(has), bare);
  }
  for (const [id, value] of Object.entries(entries)) put(model.options.find((option) => option.id === id), value);
  return out;
}

function parseCompact(value) {
  const [head, ...rest] = value.split(/\s+@\s+/);
  const entries = {};
  let bare = "";
  for (const part of rest.join(" @ ").split(",").map((item) => item.trim()).filter(Boolean)) {
    const index = part.indexOf("=");
    if (index > 0) entries[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    else bare = part;
  }
  return { head: head.trim(), entries, bare };
}

function resolveTier(catalog, tiers, key, seen = new Set()) {
  const value = tiers[key];
  if (value === undefined || value === "" || value === "default" || seen.has(key)) return null;
  seen.add(key);
  if (value === "parent" || value === "inherit") return { special: value };
  if (value.mode === "parent" || value.mode === "inherit") return { special: value.mode };
  const { head, entries, bare } = typeof value === "string"
    ? parseCompact(value)
    : {
        head: value.ref || (value.provider ? `${value.provider}:${value.model}` : value.model || ""),
        entries: value.options,
        bare: "",
      };
  const reference = tiers[head] !== undefined ? resolveTier(catalog, tiers, head, seen) : null;
  if (reference?.special) return reference;
  const found = reference ? null : findModel(catalog, head);
  const model = reference
    ? catalog.providers.find((item) => item.id === reference.provider).models.find((item) => item.id === reference.model)
    : found?.model;
  if (!model) return null;
  return {
    provider: reference?.provider ?? found.provider.id,
    model: model.id,
    options: { ...reference?.options, ...supportedOptions(model, entries, bare) },
  };
}

function defaultTarget(catalog) {
  const visible = catalog.providers.flatMap((provider) =>
    provider.models.filter((model) => !model.hidden).map((model) => ({ provider: provider.id, model: model.id, favorite: model.favorite })));
  const wanted = catalog.defaultModel;
  const pick =
    visible.find((item) => item.provider === wanted?.provider && item.model === wanted?.model) ??
    visible.find((item) => item.favorite) ??
    visible[0];
  return pick ? { provider: pick.provider, model: pick.model, options: {} } : null;
}

/** Form state: one resolved row per tier, plus a note when a saved value could not be used. */
export function resolveProfile(catalog, profileText) {
  const saved = profileText ? parseTiers(profileText) : {};
  // Profiles written before the three-tier layout call this tier `code`.
  if (saved.coding === undefined && saved.code !== undefined) saved.coding = saved.code;
  const tiers = {};
  const notes = {};
  for (const key of TIERS) {
    const resolved = resolveTier(catalog, saved, key);
    tiers[key] = resolved ?? (key === "review" ? { special: "parent" } : defaultTarget(catalog));
    if (!resolved && saved[key] && saved[key] !== "default") {
      const old = typeof saved[key] === "string" ? saved[key] : `${saved[key].provider}:${saved[key].model}`;
      notes[key] = `原配置 ${old} 当前不可用，已改为默认值`;
    }
  }
  const dropped = Object.keys(saved).filter((key) => ![...TIERS, "code", "fast"].includes(key));
  return { tiers, notes, dropped };
}
