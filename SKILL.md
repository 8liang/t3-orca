---
name: t3-orca
description: "Orchestrate T3 Code sub-agents on Orchestrator V2 with capability-matched routing, Tier Profile setup (.t3-orca/tiers.yaml via 配置/设置/setup), and presets (tiered-delivery / 逐项开发, review-loop / review 循环). Use for parallel, cross-provider, or worktree-isolated delegation; skip for ordinary single-agent work."
metadata:
  short-description: Tiered delivery, read-only review loops, and Tier Profile setup
---

# T3 ORCA

ORCA = Orchestrator Routing & Capability Assignment. Use T3 Code's Orchestrator V2 to split work across child agents and choose each child's `providerInstanceId` and `model` from live capabilities, not from brand memory.

## Setup fast path

For `$t3-orca setup`, `配置`, `设置` (also with a `/` prefix), `打开 tier 窗口`, or `刷新 tier 窗口`, make exactly two tool calls:

1. Run in the user's project, in the foreground:

   ```bash
   node <skill-dir>/scripts/setup.mjs
   ```

   It takes under a second, reads the live catalog itself, prefills any existing profile, and starts the save bridge in the background.
2. Call `preview_open` with the `preview_open` object from its output, unchanged.

Then end the turn with one line: pick the models, click **保存到项目**, and reply when saved.

Do not call `orchestrator_capabilities`, write a plan, read reference files, start delegates, take screenshots, or check on the bridge. Setup works whether or not a profile exists, and it wins over presets. If a step fails, or the user is on a phone, see "When the normal path fails" in [references/tier-profile.md](references/tier-profile.md).

When the user says it is saved, read `.t3-orca/tiers.yaml` and restate the three tiers in one line. If the user asked for setup by naming the models, skip the form and save with `scripts/save-tier-profile.mjs`.

Other short invocations: `$t3-orca 逐项开发 <request>` applies the tiered-delivery preset; `$t3-orca review 循环 <scope>` applies the review-loop preset.

## Tier profile scope

Three tiers: `coding`, `review`, `ui`. `coding` also covers tests and mechanical edits.

- At conversation start, or before the first delegation, read the nearest `<project>/.t3-orca/tiers.yaml` up to the git root. It is the default for this conversation. In older profiles read `code` as `coding` and ignore `fast`.
- **No setup intent** ("coding 用 opus max", or an inline `tiers:` block): overlay it in memory for this conversation and its sub-conversations/child tasks only. Never modify `.t3-orca/tiers.yaml` and never affect other sessions in the same project.
- **Setup intent**, or a preset needs a tier and there is no profile: run the setup fast path once. Never run on an unsaved default, and never use a global config.

Format, defaults, and validation: [references/tier-profile.md](references/tier-profile.md).

## When to use

Use this skill when the user asks to:

- delegate to a different provider or a specific model;
- run independent work in parallel with specialized children;
- get cross-provider review or a second opinion;
- run a delegated review-and-fix loop, where an independent read-only reviewer checks each round and the parent fixes and verifies;
- isolate child work in a separate checkout or worktree;
- route by capability such as reasoning depth, speed, context, vision, cost, or tool use.

Do not delegate trivial work, tightly coupled edits, or tasks where coordination costs more than doing the work directly.

## Choose the delegation mechanism

| Situation | Use |
|---|---|
| Same provider, no settings beyond yours, and no need for a T3-visible child | Native subagent tool |
| Different provider, explicit model, or explicit options | `delegate_task` |
| Need a `taskId`, cancellation, completion wake, or a child link | `delegate_task` |
| Need a separate checkout or PR workspace | `delegate_task` with `isolation: "worktree"` |
| Need a new top-level thread | `t3_thread_launch` or `create_threads` |

`delegate_task` creates an app-owned child: it has a `taskId`, appears as a T3 subagent, can be cancelled, and wakes the parent on completion.

## Presets at a glance

| Preset | Trigger | Reviewer | Fixer | Limit | Commit |
|---|---|---|---|---|---|
| `tiered-delivery` | `逐项开发`, multi-item autonomous delivery | parent, or a fresh profile review target | original child thread | 5 rounds per item | per item after pass; no push |
| `review-loop` | `review 循环`, delegated read-only review until clean | `review` tier from the same tier profile; fresh read-only delegate every round | parent | 5 review rounds total | only if asked; no push |

## Preset: tiered delivery

When the user says `逐项开发`, `tiered delivery`, `按 ORCA 默认开发流程`, or gives a multi-item implementation request that also asks for autonomous review/commit handling (for example, `逐项提交`, `review 后 commit`, `不 push`), apply [references/tiered-delivery.md](references/tiered-delivery.md).

Short form:

- **UI/design** items use the `ui` tier; all other implementation uses the `coding` tier.
- An explicit user override such as `use max` wins over the tier's options.
- The **parent reviews every item by default**. Fix instructions go back to the original child thread; a re-check is a new review round.
- Max **5 review rounds** per item. If substantive issues remain, do not commit.
- Tests and review pass, then **commit only that item**; never push.
- Independent items may run in parallel; review and commit are per item.
- Resolve tiers from live capabilities. Do not ask the user to type provider, model, or effort when a tier is known.
- If a tier target is unavailable, the preset authorizes a reported fallback; never substitute silently.

## Preset: independent review loop

When the user says `review 循环`, `review-loop`, `只读 Review 循环`, says `直接 review` together with a request to fix until clean, or asks for `派 <target> 子代理只读 Review，你负责修复问题并验证，再次 Review，循环直到无实质性问题`, apply [references/review-loop.md](references/review-loop.md). A plain request to review and report findings is a one-shot review delegate, not this preset.

Short form:

- The reviewer is the profile's **`review` tier**, or an explicit target in the current conversation. Never the parent alone, and never `t3_thread_send` to an earlier reviewer.
- `review: parent` means unset here: pick an eligible model from live capabilities, preferring a different model family from the author, and report the choice. Do not maintain a separate reviewer setting.
- The **parent fixes and verifies**. Fix only substantive findings yourself, run tests, then start the next round.
- **Ignore false positives and style-only suggestions.** Record them; do not change code for them and never spend a round on them.
- Max **5 review rounds**. Pass only when a round has no substantive findings and verification passes. If round 5 still fails, stop, report the blocking reasons, and do not commit.
- Use `role: "review"`, `isolation: "shared"`, and `mode: "wait"`.
- Commit only if the user asked; never push.
- If the reviewer target is unavailable, use a reported fallback. Never fall back to parent-only review.

## Non-negotiable rules

1. **Discover before routing.** Call `orchestrator_capabilities` once in the thread before the first `delegate_task`. Call it again only after an error or a user-named provider change. Never invent model IDs or option values.
2. **Use `delegate_task` for capability routing.** Native subagent tools such as `Agent` or `spawn_agent` are for same-provider work with no settings beyond yours. Any cross-provider target, explicit model or options, worktree isolation, or app-owned child must use `delegate_task`.
3. **The child starts with no parent history.** Every brief must be self-contained.
4. **Do not poll.** Async completion wakes this thread; after starting async delegates or sending a fix follow-up, end the turn. No sleep loops, `task_status` polling, or watchers. Use `t3_thread_wait` only when the current turn truly needs the result.
5. **Never silently substitute.** If a requested provider or model is unavailable, or `canRunChildTask` is false, report it. Choose an explicit alternative only when the user already authorized a fallback.
6. **Default: each independent review or re-check is a new `delegate_task`.** Do not send new review work to an old child with `t3_thread_send`. The `review-loop` preset always uses a fresh read-only review delegate per round. Exception: the `tiered-delivery` preset can make the parent the reviewer and sends only fix instructions back to the original child thread. If its tier profile names a review target, use a fresh review delegate per round.
7. **`role` only labels the brief.** It prefixes "Act as the ... sub-agent"; it does not grant tools, change permissions, or restrict behavior. Put actual responsibilities in the brief.
8. **No secrets in `task`.** Use `request_secret`. Never put tokens, passwords, or private keys in a child brief.
9. **A delegated child does not re-delegate.** If you are the child, do the work yourself. Start no subagents unless your brief explicitly authorizes it.
10. **Apply a preset only when it fits.** Use `tiered-delivery` when the user invokes it by name or gives a multi-item implementation request that also asks for autonomous review/commit handling. Use `review-loop` when the user asks for a delegated review-and-fix loop. Do not apply either preset's review, fix, round-limit, or commit rules to ordinary one-off delegation.
11. **Write `tiers.yaml` only on setup.** Follow [Tier profile scope](#tier-profile-scope). Pass resolved targets down to children so they inherit the conversation's overrides without touching disk. Do not ask for tier settings per item.
12. **The review-loop reviewer stays read-only.** The reviewer never edits, stages, commits, or pushes; the parent owns fixes and verification. Never send fixes to the reviewer, never let style or false positives extend the loop, and never exceed 5 rounds without explicit authorization.

## Core workflow

### 1. Plan the units

Split by ownership and dependency. Units are parallel only when they can run without each other's output. Sequence dependent work. Give parallel writers disjoint files or modules.

For each unit record:

`unit | role | required capability | candidate target | isolation | mode | verification`

### 2. Discover capabilities

Call `orchestrator_capabilities`, optionally with `search` when the catalog is truncated or the user names a model family. Read:

- `providers[].canRunChildTask` - must be true.
- `providers[].constraints` - non-empty means the provider is disabled or unusable.
- `models[].id`, optional `label`, and `options[]` with the allowed `values`.
- `omittedModels` - call again with `search` to see more.
- `runtimeModes` - only relevant if the user asks for a supervised child.
- inherited provider, model, and options - the defaults when `target` is omitted.

Build a short candidate list. Read [references/routing.md](references/routing.md) for the scoring heuristic.

### 3. Write the brief

Use the template in [references/patterns.md](references/patterns.md). State the goal, context, scope, constraints, deliverable, verification, and report format. Include exact paths and commands. Do not assume the child can see this thread.

### 4. Delegate

```json
{
  "task": "<self-contained brief>",
  "target": {
    "providerInstanceId": "<from capabilities>",
    "model": "<from capabilities>",
    "options": { "<optionId>": "<allowed value>" }
  },
  "title": "<short label>",
  "role": "implementation",
  "isolation": "shared",
  "mode": "async"
}
```

- Omit `target` to inherit the parent's provider, model, and options.
- `options` override inherited values; `[]` or `{}` clears them.
- `isolation: "worktree"` creates a separate checkout or PR workspace. Its base is the parent HEAD and uncommitted edits are excluded.
- `mode: "async"` is the default. Use `"wait"` only when this turn needs the result. The default wait timeout is 10 minutes, and a timeout does not cancel the child.
- Omit `runtimeMode` and `interactionMode` unless the user asks for a supervised child. A child cannot run with broader modes than the parent.
- Add `target.environmentId` for a linked machine. Provider, model, project, and thread IDs are that machine's.

### 5. Reconcile

After an async completion wake, call `task_status` for the `taskId`, or `t3_thread_read` for detail. Check:

- `status`, `workState`, and `latestTerminalStatus`;
- `summary` and `latestTerminalSummary`;
- `executedModel` - it may differ from the requested `model`; report what actually ran;
- `hasPendingQuestion` and `pendingApproval` - answer in the child thread or surface to the user;
- `link` - cite it verbatim in the final reply.

Integrate results yourself. Do not ask one child to merge another child's work unless the brief explicitly makes it the integrator.

### 6. Review and close

For review, start a fresh delegate with the findings and the patch or PR to inspect. Prefer a different provider or model family from the author for high-risk work. Use `task_cancel` to stop superseded work; never `t3_thread_interrupt` on a child thread. Report cancelled tasks.

Exception: in the `tiered-delivery` preset, the parent reviews and fix instructions go back to the original child thread. Follow [references/tiered-delivery.md](references/tiered-delivery.md). For a review-and-fix loop with an independent read-only reviewer, follow [references/review-loop.md](references/review-loop.md).

## Routing defaults

| Work | Role | Capability to optimize | Default isolation | Mode |
|---|---|---|---|---|
| Well-scoped implementation | `implementation` | coding, tool use, test execution, enough context | `worktree` if parallel, else `shared` | async |
| Ambiguous design or architecture | `design` | deep reasoning, long context | `shared` | wait if blocking |
| Codebase research | `research` | long context, fast reads, web if needed | `shared` | async |
| Review or audit | `review` | reasoning, skepticism, different family from author | `shared` | wait if gating |
| Tests and QA | `test` | shell and test tools, speed, low cost | `shared` or `worktree` | async |
| UI or visual work | `design` | vision, frontend strength | `worktree` if parallel | async |
| General fallback | `general` | inherit parent unless a constraint exists | `shared` | async |

These are starting points, not model IDs. Use the discovered `models` and `options` to pick exact targets. See [references/routing.md](references/routing.md).

In the `tiered-delivery` preset, the `review` row is the parent thread by default. A tier profile can name a review target, which switches to a fresh review delegate per round. In the `review-loop` preset, the review row is always a fresh independent delegate resolved from the profile's `review` tier, and the parent fixes and verifies.

## Failure handling

| Symptom | Action |
|---|---|
| `canRunChildTask: false` or non-empty `constraints` | Exclude the provider. Do not try it. |
| Model not listed | Call capabilities with `search`; if still absent, report it. |
| `parent_not_active` | The thread has no active run owned by this MCP provider session. Do not retry blindly; start from a thread and run owned by this session, or ask the user to retry. |
| `runtime_mode_escalation_denied` or `interaction_mode_escalation_denied` | The child cannot exceed the parent's modes. Omit the mode or ask the user to change the parent. |
| Worktree base error | The parent HEAD is not reachable from the project root. Use `shared`, or ask the user to make the base reachable. |
| `waitTimedOut: true` | The child is still running. Do not assume failure. End the turn or cancel explicitly. |
| Orchestrator tools absent | Try the tool name once; T3 tools may load late. If it is still absent, report that Orchestrator V2 is unavailable. Do not fake delegation with shell commands, native agents, or a CLI. |
| Provider or model unavailable | Report the exact target and the error. Do not fall back to native tools, workflows, or CLIs unless the user approves. |
| Child asks a question or needs approval | Surface it, or answer in the child thread if authorized. Do not guess. |
| No project `.t3-orca/tiers.yaml` | Run the setup fast path once. Do not run on an unsaved default or a global config. |
| Bridge page shows `本地桥接不可用` in `html_render` | T3's HTML renderer uses a SOCKS proxy that blocks loopback. Open the same bridge page with `preview_open` (`environment-port`), or fall back to copy/download. |
| Phone preview looks like a screenshot or cannot be operated | Try the original builder output once via `html_preview` → `html_render`; receive its YAML and save it. Use chat fallback if unavailable or still inoperable. Resizing does not establish touch support. |
| Bridge process exited or `preview_open` unavailable | Restart the bridge once; if it still fails, use the copy/download fallback. Do not leave the user with an unsaved profile. |
| Substantive findings remain after round 5 | Mark the item or work blocked; do not commit. In `review-loop`, report the blocking reasons and recommended next options. Continue only with explicit authorization. |
| Review reports only style, nits, or false positives | Treat the round as clean after triage; record the dismissed items; do not fix them to please the reviewer. |
| Reviewer leaves unexpected working-tree changes | Stop and report. The review was not read-only; do not reset the tree blindly. |

## References

- [references/orchestrator-v2.md](references/orchestrator-v2.md) - tool contracts, fields, statuses, and exact semantics.
- [references/routing.md](references/routing.md) - capability signals, candidate scoring, and worked routing examples.
- [references/tiered-delivery.md](references/tiered-delivery.md) - parent-review loop, 5-round limit, and per-item commit rules.
- [references/review-loop.md](references/review-loop.md) - independent read-only review rounds, parent fix-and-verify loop, triage, 5-round limit, and blocking report.
- [references/tier-profile.md](references/tier-profile.md) - `tiers.yaml` format, scope, setup fallbacks, and validation.
- [references/patterns.md](references/patterns.md) - fan-out, pipeline, review loop, worktree, escalation, and brief templates.

## Anti-patterns

- Hardcoding model IDs or option values from memory.
- Delegating without a self-contained brief.
- Starting async children and then polling or sleeping in the same turn.
- Sending a new *review* to a finished child instead of a new `delegate_task` (outside the `tiered-delivery` fix loop).
- Sending a re-check or fix to the previous reviewer in the `review-loop` preset.
- Letting a read-only reviewer edit files, run stateful commands, or commit.
- Fixing style nits or false positives to make a review pass, or spending a round on them.
- Declaring the review-loop done or committing while substantive findings remain.
- Giving a `review-loop` reviewer `worktree` isolation that cannot see the parent's uncommitted fixes.
- Using `create_threads` or `t3_thread_launch` as if they were subagents.
- Running parallel writers in one shared checkout without disjoint ownership.
- Using `worktree` for dependent work that needs the parent's uncommitted state.
- Assuming `role` changes the model's tools or capabilities.
- Asking the user for provider, model, or effort when the `tiered-delivery` tier is known.
- Pasting a long provider/model/effort template instead of running setup.
- Asking for tier settings per item instead of once per thread.
- Reading or writing a global `~/.config/t3-orca/tiers.yaml`.
- Modifying `.t3-orca/tiers.yaml` when the user assigns a model to a tier in conversation without expressing `setup` intent.
- Letting an in-conversation tier assignment affect other sessions in the same project, or omitting it from the current conversation's sub-conversations/children.
- Discarding `.t3-orca/tiers.yaml` defaults for unmentioned tiers when applying an in-conversation override.
- Assuming another project's tier profile applies without checking.
- Calling `orchestrator_capabilities` or copying its JSON during setup; `setup.mjs` reads the catalog itself.
- Using `html_render` for the bridge page when `preview_open` is available; the inline renderer's SOCKS proxy blocks loopback.
- Starting the bridge with `&` or `nohup` in this harness instead of a long-running PTY session.
- Committing an item before tests and review pass, or pushing without being asked.
