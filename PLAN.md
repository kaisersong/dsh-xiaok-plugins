# dsh × xiaok 原生插件开发计划

> **状态：已实现（M1-M5 全部完成，35/35 测试通过）。** 实现见本仓库 `packages/`，挂载示例见 `xiaok-plugins.cordis.yml`，测试 `pnpm test`。
> 剩余：在真实 dsh 运行时端到端验证（依赖 harness 构建产物）。

> 目标：把 xiaok 的独有能力做成 **DeepSeek Harness（dsh）原生 Cordis 插件**，形成差异化壁垒（非纯 MCP 配置）。
> 依据：论文《A Programming Paradigm for Spatiotemporal Composability》（时空可组合性）中 Cordis 的机制（可逆效应 / 反应式协效应），以及 dsh 的 capability-seam 架构规范。

---

## 1. 背景与定位

| 维度 | dsh 现状 | xiaok 独有资产 | 结论 |
|---|---|---|---|
| 会话/目标/计划/子agent/工作流/压缩/反馈/调度 | ✅ 已覆盖 | — | 不做 |
| **证据化交付** | ❌ 无 | artifact 证据链 + 交付契约 + 完成守卫 | **插件 1（最大空白）** |
| **意图路由** | ❌ 无 | Intent Broker（意图规范化→路由→run contract） | **插件 2** |
| **评审分离编排** | ⚠️ 可 spawn 子 agent，无 maker/checker 语义 | KSwarm PO/worker/reviewer 角色 | **插件 3** |

**原则**：只做 dsh 没有的原生能力，复用 xiaok 已验证的实现逻辑，遵守 dsh 的插件规范（Service Definition / Provider / Consumer 三件套、`ctx.*` 单数键、事件契约、可逆效应）。

---

## 2. 插件总览

| # | 插件 | 角色（ctx 键） | 论文机制 | 依赖 dsh 包 | 复杂度 |
|---|------|--------------|---------|------------|--------|
| 1 | `dsh-evidence` | `ctx.evidenceStore` + `ctx.completionGuard` | 时间可组合性（可逆效应） | `core`, `session`, `llm`, `tools`, `spill` | ★★★ |
| 2 | `dsh-intent-router` | `ctx.intentRegistry` + `ctx.runContract` | 反应式协效应（上下文通知） | `core`, `session`, `llm` | ★★☆ |
| 3 | `dsh-review-separation` | `ctx.reviewPolicy` | 可逆效应（驳回→撤回重做） | `core`, `session`, `subagent` | ★★★ |

> 三个插件独立可装、可拆；彼此通过 dsh 事件解耦，不互相依赖。

---

## 3. 插件 1：`dsh-evidence`（证据化交付）—— 首选

### 3.1 解决的问题

dsh 的会话是"prompt in → answer out"，**没有"这轮工作是否真正完成"的客观判定**。
xiaok 的招牌原则：**done = 有可检查的产物（artifact + 证据），不是模型说了算。**

### 3.2 包拓扑（按 cookbook 三件套）

```
packages/evidence/
  evidence/            # Service Definition（ctx.evidenceStore）
  evidence-filesystem/ # Service Provider（本地文件证据检查）
  tool-evidence/       # Consumer（模型面工具：declare_evidence / check_evidence）
  guard-completion/    # Consumer（agent/turn-stopping 守卫，ctx.completionGuard）
```

### 3.3 核心类型（ts type-equiv 草案）

```ts
/** 证据契约：声明一次交付必须满足的可检查条件 */
interface EvidenceContract {
  id: EvidenceId                 // branded id
  deliverable: string            // 交付物名称（如 "report.html"）
  kind: 'file-exists' | 'file-valid' | 'schema-valid' | 'metadata-ok'
  path: string                   // 产物路径（相对 workdir）
  validator?: string             // 校验器名（如 "report-html" / "brie-json"）
  requiredMeta?: string[]        // 必须存在的元数据键
}

/** 一次证据检查的结果（事件溯源，可回放） */
interface EvidenceRecord {
  contractId: EvidenceId
  status: 'pass' | 'fail' | 'stale'
  checkedAt: string              // ISO
  detail: string                 // 失败原因 / 校验器输出
  artifactHash?: string          // 产物哈希（防篡改 / 变更检测）
}

/** 完成守卫：turn 结束前对活动契约做检查并注入结果 */
interface CompletionGuardConfig {
  enabled: boolean
  contracts: EvidenceContract[]  // 由 agent 或 preset 注册
  onFail: 'inject-reminder' | 'block' | 'warn'
}
```

### 3.4 与 dsh 的集成点

| dsh 扩展点 | 用途 |
|---|---|
| `tool/*` 事件（瀑布） | 监听工具执行，捕获产物写入路径，自动生成 file-exists 证据候选 |
| `agent/turn-stopping`（串行） | 检查未满足的契约；`onFail=inject-reminder` 时追加 `user/message` 提醒补齐 |
| `compaction/*` 事件 | 证据记录随会话压缩保留（log-only，不进模型 surface） |
| `spill` seam | 大产物证据走 spill 存储，证据记录只存 locator |

### 3.5 对应论文机制

- **可逆效应**：每条 `EvidenceRecord` 是一次带逆的效应——agent 重跑时旧记录标记 `stale`，产物哈希变化时旧证据自动失效（撤销），新证据提交（重做）。
- 事件溯源：全部走 dsh 的 session event log（log-only，可回放、可审计），符合 dsh 的持久化约定。

### 3.6 验收标准

1. 注册契约后，agent 生成文件 → `check_evidence` 返回 pass 且记录 artifactHash
2. 未生成文件就结束 turn → 守卫注入提醒，模型补齐后才放行（或 block）
3. 会话压缩（compaction）后证据记录仍可查询
4. 重跑同一契约 → 旧记录变 stale，新记录生效

---

## 4. 插件 2：`dsh-intent-router`（意图路由与 run 契约）

### 4.1 解决的问题

dsh 会话没有**意图规范化层**：模糊请求直接进模型。
xiaok 的 Intent Broker 把"随便说一句"转成 **normalized intent + 有序步骤 + 委托边界 + 风险等级**。

### 4.2 包拓扑

```
packages/intent-router/
  intent-router/   # Service Definition（ctx.intentRegistry + ctx.runContract）
  tool-intent/     # Consumer（模型面工具：declare_intent / update_contract）
```

### 4.3 核心类型

```ts
interface IntentPattern {
  id: string
  matcher: RegExp | string[]     // 匹配用户输入的模式
  normalized: string             // 规范化后的意图描述
  deliverable: string            // 目标交付物
  riskTier: 'low' | 'medium' | 'high'
  steps: string[]                // 有序步骤（可选，供 agent 参考）
}

interface RunContract {
  intentId: string
  activeStep: number             // 当前活动步骤（单步执行）
  status: 'running' | 'blocked' | 'completed' | 'failed'
  createdAt: string
}
```

### 4.4 与 dsh 集成点

| dsh 扩展点 | 用途 |
|---|---|
| `agent/pre-step`（瀑布，prepend）| 意图匹配钩子：识别意图 → 建立/推进 run contract → 注入 system prompt 上下文 |
| `session` 事件 | run contract 状态变更作为 log-only 事件记录，可回放 |

### 4.5 对应论文机制

- **反应式协效应**：意图上下文每次变化（新意图/步骤推进）按契约通知相关组件（prompt 注入、UI、后续插件）。
- 单步活动契约保证：一次只处理一个 stage，不跳步、不伪造后续 stage 完成。

### 4.6 验收标准

1. "帮我做个报告" → 匹配 report intent，生成 normalized intent + 步骤链
2. 会话中切换意图 → 旧 contract 冻结，新 contract 激活，prompt 只描述当前步骤
3. contract 状态变更可从 session log 回放

---

## 5. 插件 3：`dsh-review-separation`（评审分离编排）

### 5.1 解决的问题

dsh 的 subagent seam 能 spawn 子 agent，但**没有 maker/checker 分离的编排语义**。
xiaok KSwarm 核心：**自审不够，独立 reviewer 才可靠**（无人值守循环刚需）。

### 5.2 包拓扑

```
packages/review-separation/
  review-separation/     # Service Definition（ctx.reviewPolicy）
  tool-review/           # Consumer（模型面工具：request_review / review_result）
  policy-automatic/      # Provider（自动审批：按规则放行或驳回）
```

### 5.3 核心类型

```ts
interface ReviewPolicy {
  enabled: boolean
  reviewerProvider: string       // 复用 ctx.subagents 的 provider（如 -acp / -codex）
  criteria: string[]             // 评审标准（注入 reviewer prompt）
  autoApprove?: (record) => bool // 可选自动审批规则
}

interface ReviewRecord {
  workId: string                 // 关联 worker 产物/步骤
  reviewer: string               // reviewer agent id
  verdict: 'approve' | 'reject'
  report: string                 // 评审报告（挂回 session）
  createdAt: string
}
```

### 5.4 与 dsh 集成点

| dsh 扩展点 | 用途 |
|---|---|
| `ctx.subagents` registry | 用现有 subagent provider 启动 reviewer（与 worker 用不同 provider，防同源盲区） |
| `agent/turn-stopping` | 若存在未评审的 work 且策略要求评审 → 阻塞或提醒 |
| `session` 事件 | ReviewRecord 作为 log-only 事件持久化 |

### 5.5 对应论文机制

- **可逆效应**：reviewer 驳回 → worker 的效应**撤回**（标记失效）→ 重做后再提交评审（新效应）。
- 评审隔离保证独立检查：reviewer 不共享 worker 的会话状态。

### 5.6 验收标准

1. worker 产物完成 → 自动 spawn reviewer（指定 provider）→ 报告挂回会话
2. 驳回时，原产物证据标记 stale，允许重做
3. 未评审通过时 turn-stopping 不放行（或按策略提醒）

---

## 6. 里程碑

| 阶段 | 内容 | 交付物 | 验证 |
|---|---|---|---|
| M1（1-2 天）| 插件 1：evidence 包骨架 + `declare_evidence`/`check_evidence` 工具 + 文件存在校验 | 可挂载插件，`dsh web` 中可调用 | 手动跑一个报告生成流程 |
| M2（+2 天）| 插件 1：turn-stopping 守卫 + stale/哈希失效 + compaction 兼容 | 守卫生效，会话压缩后证据可查 | 自动化测试 |
| M3（+2 天）| 插件 2：intent-router 骨架 + pre-step 意图匹配 + run contract | 意图规范化 + 单步活动契约 | 测试用例 |
| M4（+3 天）| 插件 3：review-separation + subagent 编排 + 驳回撤回 | 评审分离闭环 | 模拟 worker/reviewer 流程 |
| M5（+2 天）| 三插件联调 + 文档（README/架构说明）+ 发布准备 | 完整插件集 | 端到端验收 |

> 时间估计为相对投入，按实际节奏调整。

---

## 7. 风险与开放问题

| 风险/问题 | 影响 | 应对 |
|---|---|---|
| dsh 开发者预览期 API 可能变动 | 插件需跟随适配 | 锁定 dsh 版本，订阅 changelog；插件独立成包便于升级 |
| evidence 守卫可能过度阻塞 | 影响正常会话 | `onFail` 分级（warn / inject-reminder / block），默认提醒不硬拦 |
| reviewer 与 worker 同 provider 的盲区 | 评审独立性下降 | 默认要求 reviewer 用不同 provider（如 worker=internal，reviewer=codex） |
| 事件契约与 dsh 未来版本冲突 | 持久化格式兼容 | 全部走 log-only 事件 + 版本化 payload，避免跨版本格式绑定 |

---

## 8. 参考资料

- 论文：`/Users/song/Downloads/DeepSeek_时空可组合性的编程范式_中文.pdf`
- dsh 仓库：`/Users/song/projects/refre-proj/deepseek-harness`
- dsh 插件规范：`docs/cookbook/adding-a-package.md`、`docs/architecture.md`
- 能力对照：本计划第 1 节
- xiaok 实现参考：`/Users/song/projects/xiaok-cli`（artifact 证据链、Intent Broker）、`/Users/song/projects/kai-xiaok-plugins`
