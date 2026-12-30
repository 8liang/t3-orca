# Tier profile

The project's routing choice for the `tiered-delivery` and `review-loop` presets, stored in `<project>/.t3-orca/tiers.yaml`. There are exactly three tiers:

| Tier | Use for | Delegate role |
|---|---|---|
| `coding` | Logic, API, data, backend, refactor, bugfix, tests, mechanical edits | `implementation` |
| `review` | Reviewing changes | `review` |
| `ui` | UI, layout, visual design, interaction | `design` |

```yaml
tiers:
  coding: "magpie:qoder-cn/dfmodel @ effort=max"
  review: parent
  ui: "claudeAgent:claude-opus-5-6"
```

The IDs above only show the format. Real ones come from the live catalog.

## Resolution order

1. **Conversation start:** read the nearest `.t3-orca/tiers.yaml`, from the working directory up to the project root (the git root, or the working directory outside a repo). There is no global profile, and one project's profile never applies to another.
2. **In-conversation assignment** ("coding 用 opus max", or an inline `tiers:` block) without `setup` intent: overlay it in memory for the current conversation and its sub-conversations/child tasks only. Never modify `.t3-orca/tiers.yaml` and never affect other sessions in the same project. If a child is authorized to sub-delegate, pass the effective `tiers:` in its brief and tell it not to edit the file.
3. **`setup` intent, or a preset needs a tier and no profile exists:** open the setup form (see `SKILL.md`), once.

`reset tiers` or `use default tiers` drops the in-memory overlay; it does not change the file.

## Values

- `provider:model`: a `providerInstanceId` and a model `id`, exactly as `orchestrator_capabilities` lists them.
- `@ key=value, key=value`: option overrides. Without them the model's own defaults apply. A bare value such as `@ high` sets the model's effort option.
- A name without `:` (`opus`, `grok-4.7`) matches a live model id, label, or T3 alias. If it matches several different models, ask.
- `parent`: `review` only. In `tiered-delivery` the parent thread reviews. `review-loop` needs an independent reviewer, so there it means "not set".
- `inherit`: use the parent thread's provider, model, and options.
- Another tier's name: reuse that tier's target.
- The expanded form is also accepted:

  ```yaml
  tiers:
    coding:
      provider: magpie
      model: qoder-cn/dfmodel
      options:
        effort: max
  ```

**Older profiles:** read `code` as `coding` and treat `fast` work as `coding`. The next save from the form writes the three-tier layout.

## Setup form

`scripts/setup.mjs` does everything in one command: finds the profile, reads the live catalog from T3 Code's local snapshots (`~/.t3/caches`, filtered by the same availability and hidden-model rules as `orchestrator_capabilities`), prefills the form, and starts the save bridge detached.

- Saved targets are prefilled only when they exist in the live catalog. An unavailable one is replaced by the default, with a note on its row.
- Defaults: `coding` and `ui` use T3 Code's default model, else the first favorite, else the first available model. `review` is `parent`.
- The bridge binds `127.0.0.1`, requires a random token, writes only `<project>/.t3-orca/tiers.yaml` atomically, adds `.t3-orca/` to `.gitignore`, and exits after 30 idle minutes. Do not wait for it, watch it, or kill it.
- To refresh the catalog, run `setup.mjs` again.

### When the normal path fails

- **`No live T3 Code catalog`** (for example a remote machine without snapshots): call `orchestrator_capabilities`, save the result to a temp file, and rerun with `--capabilities <file>`.
- **The page refuses to connect:** the harness killed the detached bridge. Rerun with `--foreground` as a long-running session, then call `preview_open` again.
- **Phone:** the preview is a streamed remote browser, so it does not take the phone's width. If the user is on a phone or says the page is tiny, call `preview_resize` with `{ "mode": "freeform", "width": 390, "height": 844 }`. This fixes layout only, not touch input.
- **`preview_open` unavailable, or the page cannot be tapped:** call `html_preview` then `html_render` on `offlinePage` from the script output (height = `contentHeight`, max 2000). It cannot save; the user sends back the YAML it generates. Do not use `html_render` on the bridge page: its proxy blocks loopback. Do not send a phone a `localhost` link or expose the bridge on the network.
- **No usable page:** show the current three lines in chat and ask for changes.

YAML or tier edits sent back during a pending setup confirm saving. Overlay them on the current profile, check the targets against the live catalog, then:

```bash
node <skill-dir>/scripts/save-tier-profile.mjs --project <project> <<'YAML'
tiers:
  ...
YAML
```

If no development task came with the setup, do not start delegates.

## Validation before delegating

1. The provider is in the capability payload, with `canRunChildTask: true` and empty `constraints`.
2. The model exists. Large catalogs are truncated, so call capabilities with `search` before calling a model missing.
3. Option IDs and values are advertised by the model. Drop an invalid one, use the model default, and report it.
4. If a target is unavailable, use the fallback rules in [tiered-delivery.md](tiered-delivery.md) and report the substitution. If the user said `strict` or `don't substitute`, or nothing is eligible, stop and ask.
