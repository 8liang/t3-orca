# T3 ORCA

T3 Code 的 **Orchestrator V2 能力路由 skill**。它把任务拆成子任务，先用 `orchestrator_capabilities` 读取当前环境真实可用的 provider、model 和选项，再用 `delegate_task` 把每个子任务交给最匹配的子 agent。

ORCA = **Orchestrator Routing & Capability Assignment**。

内置两个预设：`逐项开发`（父线程 Review + 逐项提交）和 `review 循环`（独立只读 reviewer + 父线程修复）。

## 解决什么问题

- 同一个任务里，不同子任务需要不同能力：实现、研究、审查、测试、设计。
- 不同 provider/model 在推理深度、上下文、速度、成本、工具调用上差异很大。
- 子 agent 需要独立的模型、选项、worktree 或远端环境，而不是继承父 agent。
- 需要一个可审计、可取消、完成后能唤醒父线程的编排流程。

## 安装

一条命令安装到当前 agent（`npx skills`，见 [skills.sh](https://skills.sh)）：

```bash
npx skills add 8liang/t3-orca -g -y
```

离线或手动安装：

```bash
# Codex
ln -s "$(pwd)" "${CODEX_HOME:-$HOME/.codex}/skills/t3-orca"

# 其他兼容 ~/.agents/skills 的 agent
ln -s "$(pwd)" "$HOME/.agents/skills/t3-orca"
```

安装后在 T3 Code 中通过 `$t3-orca` 调用，或直接提出需要多 provider 子 agent 编排的任务。

## 依赖

- T3 Code 已启用 Orchestrator V2。
- 会话中可用 `orchestrator_capabilities`、`delegate_task`、`task_status`、`task_cancel` 等 T3 工具。
- 至少一个 `canRunChildTask: true` 且 `constraints` 为空的 provider；跨 provider 编排需要两个以上。

## 使用示例

```text
Use $t3-orca to implement this feature with two parallel sub-agents in separate
worktrees, then have a different provider review the combined diff before I merge.
```

```text
用 $t3-orca 先发现当前可用的 provider/model，然后：
1. 用擅长实现的模型并行完成 A、B 两个模块；
2. 用另一个 provider 的强推理模型做交叉审查；
3. 用快速模型跑测试并汇总失败原因。
```

## 逐项开发预设

当你说 `逐项开发`、`tiered delivery` 或 `按 ORCA 默认开发流程` 时，skill 自动套用以下预设，不需要再手写 provider、model、强度：

```text
$t3-orca 逐项开发 <需求>
```

### 配置三个 tier

```text
$t3-orca setup
```

会打开一个只有三行的表单，每行选模型和强度，点 **保存到项目** 写入 `<project>/.t3-orca/tiers.yaml`：

| Tier | 用途 | 没有配置时的预填值 |
|---|---|---|
| `coding` | 写代码、重构、bugfix、测试 | T3 Code 的默认模型 |
| `review` | 审查改动 | `parent`，由当前对话自己审 |
| `ui` | 界面、视觉、交互 | T3 Code 的默认模型 |

- 下拉列表和预填值只包含当前环境真实可用、没有在 T3 Code 里隐藏的模型。已保存的模型若不再可用，会换成默认值并在该行提示。
- 模型目录由 `scripts/setup.mjs` 直接读取 `~/.t3/caches`，不再让模型抄写 `orchestrator_capabilities` 的 JSON。
- 旧配置里的 `code` 按 `coding` 读取，`fast` 并入 `coding`；下次保存时改写成三行格式。
- 配置按项目保存，没有全局配置。对话里临时说“coding 用 opus max”只影响当前对话及其子任务，不改文件。
- 手机无法操作预览等情况的处理见 [references/tier-profile.md](references/tier-profile.md)。

预设流程：

- 独立任务尽量并行；依赖任务串行。
- 默认父线程负责每个 item 的 Review；如果 tier profile 指定了 review target，则每轮用新的 review delegate。发现问题后用 `t3_thread_send` 交回原 child thread 修复。
- 修复后再次 Review；每个 item 最多 5 轮。仍有实质性问题则不提交。
- 单 item 通过测试和 Review 后，只提交该 item 的文件；不 Push、不建 PR。
- 默认父线程只发增量 findings，不重复整份 brief；不额外启动 review/test agent，减少 token。
- 目标从 `orchestrator_capabilities` 实时解析；不可用时报告 substitution，不静默换模型。

## 只读 Review 循环预设

当你说 `review 循环`、`review-loop`、`只读 Review 循环`，或者提出下面这类需求时，skill 套用这个预设：

> 派 sol-6.1 low 子代理只读 Review，你负责修复问题并验证，再次 Review，循环直到无实质性问题。忽略误报和纯风格建议，最多 5 轮，未通过则汇报阻塞原因。

每轮的 reviewer 就是 tier profile 里的 `review`。值为 `parent` 时，从当前可用模型里另选一个独立 reviewer 并说明。

```text
$t3-orca review 循环 <scope>
```

流程：

1. 父线程先实现（如果改动还不存在），并跑一遍测试 / 构建确认基线。
2. 每轮新起一个只读 review 子代理，目标来自 tier profile 的 `review`（对话中显式指定的优先）。Brief 包含 repo 路径、base SHA、diff 命令、验收标准、测试结果和上一轮 findings。
3. 父线程 triage：实质问题自己修复并验证；误报用代码证据驳回；纯风格建议忽略，不改代码、不占轮次。
4. 修复后重跑测试，再新起一轮 review。不复用上一轮 reviewer，也不把修复交给 reviewer。
5. 某一轮没有实质问题且验证通过即完成。第 5 轮仍有实质问题就停下，汇报阻塞原因，不提交。
6. 只有你明确要求时才 commit；任何时候都不 push。

要点：

- reviewer 只读：不改文件、不 stage/commit/push、不跑有状态命令、不起子代理；父线程负责修复和验证。
- reviewer 用 `isolation: "shared"`，必须看到父线程未提交的修复；`worktree` 会漏掉这些改动。
- 5 轮未通过时报告：未解决的 findings、每轮做了什么、为什么卡住、下一步选项；不静默加轮次。
- reviewer 目标不可用时报告 substitution，不静默换模型。

## 设计原则

- **运行时发现**：不在 skill 里写死 model ID，所有目标来自 `orchestrator_capabilities`。
- **能力优先**：按任务需要的推理、上下文、速度、成本、工具能力选模型，不按品牌猜。
- **子任务自包含**：子 agent 没有父线程历史，brief 必须包含目标、上下文、约束、交付物和验证方式。
- **异步不轮询**：异步子任务完成后会唤醒父线程；启动后结束当前回合，不 sleep、不轮询。
- **显式失败**：provider/model 不可用就报告，不静默降级到 native subagent、workflow 或 CLI。
- **审查隔离**：默认 review/re-check 新建 `delegate_task`，高风险审查尽量换 provider 或模型家族；`逐项开发` 默认父线程自审并回原 Thread 修复，也可在 tier profile 指定 review delegate；`review 循环` 始终用独立只读 reviewer，父线程负责修复和验证，每轮新建 reviewer。

## 结构

```text
t3-orca/
|-- SKILL.md
|-- agents/openai.yaml
|-- assets/
|   |-- tier-profile.html
|   `-- tier-profile.template.yaml
|-- scripts/
|   |-- setup.mjs
|   |-- catalog.mjs
|   |-- profile.mjs
|   |-- page.mjs
|   |-- save-tier-profile.mjs
|   `-- tier-profile-bridge.mjs
|-- references/
|   |-- orchestrator-v2.md
|   |-- routing.md
|   |-- tiered-delivery.md
|   |-- review-loop.md
|   |-- tier-profile.md
|   `-- patterns.md
`-- README.md
```

## 参考

- `references/orchestrator-v2.md`：Orchestrator V2 工具契约与字段语义。
- `references/routing.md`：能力信号、候选评分和路由示例。
- `references/tiered-delivery.md`：逐项开发预设的 tier 解析、Review 循环、5 轮上限和逐项提交规则。
- `references/review-loop.md`：只读 Review 循环预设的 reviewer 解析、read-only 契约、父线程修复验证、triage、5 轮上限和阻塞报告。
- `references/tier-profile.md`：项目级 `.t3-orca/tiers.yaml`、格式、作用域、setup 回退和校验规则。
- `scripts/setup.mjs`：一条命令完成读取目录、预填、建页和启动保存桥接。
- `scripts/save-tier-profile.mjs`：把窗口生成的 YAML 原子写入 `<project>/.t3-orca/tiers.yaml`。
- `scripts/tier-profile-bridge.mjs`：临时 loopback 桥接，服务配置页并让 **保存到项目** 直接原子写入项目配置。
- `references/patterns.md`：fan-out、pipeline、review loop、worktree、escalation 和 brief 模板。
