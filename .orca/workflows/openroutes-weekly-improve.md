---
id: openroutes-weekly-improve
version: 1.0.0
description: OpenRoutes 每周持续改善标准多智能体 DAG 工作流
---

# 工作流：OpenRoutes 每周持续改善（`openroutes-weekly-improve`）

本工作流定义 OpenRoutes 每周迭代的标准 DAG 流程，由**总协调者（Master Coordinator）**调度，依据 [registry.json](../registry.json) 分派角色与算力。

## 1. DAG 流程图

```mermaid
flowchart LR
  S0["Coordinator: 创建 Run 与本轮目标"] --> PM["Stage 1: pm-director (antigravity, current)<br/>巡检 Issues / 代码 / 护栏<br/>产出《改进 Brief》与 1~3 个互斥子任务"]
  PM --> Gate1{"人工 / 协调者确认<br/>子任务范围与文件隔离"}
  Gate1 --> C1["Stage 2a: architect-coder (codex, worktree)<br/>子任务 A 实现与校验"]
  Gate1 --> C2["Stage 2b: architect-coder (codex, worktree)<br/>子任务 B 实现与校验（可选）"]
  Gate1 --> C3["Stage 2c: architect-coder (codex, worktree)<br/>子任务 C 实现与校验（可选）"]
  C1 --> UI["Stage 3a: ui-visual-designer (antigravity, current)<br/>Leaflet / PWA / 空态与多语言审查"]
  C2 --> UI
  C3 --> UI
  C1 --> QA["Stage 3b: qa-reviewer (antigravity, current)<br/>护栏 Review / 边界核查 / 构建验证"]
  C2 --> QA
  C3 --> QA
  UI --> Gate2{"交叉审查结论<br/>均为 PASS/APPROVE?"}
  QA --> Gate2
  Gate2 -- "CHANGES_REQUESTED" --> Fix["打回原 architect-coder Worktree 修复<br/>(orca orchestration send)"]
  Fix --> UI
  Fix --> QA
  Gate2 -- "PASS / APPROVE" --> PR["Stage 4: Coordinator 汇总 PR 说明<br/>含变更清单、验证结果、版本与 CI 检查项"]
```

## 2. 各阶段执行规范

### Stage 1：巡检与 Brief 产出（`pm-director`）
- **Provider / 模型 / 工作区**：`antigravity`（`gemini-helium` / `high`） / `--worktree current`（只读，不改业务代码）。
- **输入**：巡检范围（`app/`、`components/`、`utils/`、`worker/`、`scripts/`、`.github/workflows/`、可选 GitHub Issues）。
- **必读 Skill**：`orca-handoff`、`openroutes-guardrails`、`geo-data-audit`。
- **退出标准**：
  - 产出包含 1~3 个子任务的《改进 Brief》。
  - 每个子任务必须列明**精确且互斥的允许修改文件清单**，避免并行 Worktree 冲突。
  - 若涉及 `worker/**`、架构红线或版本号变更，显式标注并上报协调者确认。
- **注意**：协调者须先审阅 Brief 再启动 Stage 2（不要盲目依赖 Task completed 自动放行有问题的 Brief）。

### Stage 2：并行独立 Worktree 实现（`architect-coder` × 1~3）
- **Provider / 模型 / 工作区**：`codex`（`gpt-6-luna` / `xhigh`） / `--worktree new-child --name <short-name>`（每个子任务一个独立 Git Worktree，分支互不干扰）。
- **文件隔离铁律**：任意两个并行子任务不得修改同一文件；若无法拆分，则合并为一个子任务或改为串行。
- **必读 Skill**：`orca-handoff`、`openroutes-guardrails`、`geo-data-audit`。
- **退出标准**：
  - 干净的 git diff（禁止提交 `dist/`、`dist/version.json`、`.env`）。
  - 在各自 Worktree 中实测通过 `npm run typecheck`；触及 Web 路由/SW/构建配置时额外运行 `npm run predeploy`。
  - 发送 `worker_done`，附带 `--files-modified`、验证输出与已知风险。

### Stage 3：交叉审查（`ui-visual-designer` + `qa-reviewer` 并行）
- **Provider / 模型 / 工作区**：`antigravity`（`gemini-helium` / `high`） / `--worktree current`（只读审查，不改业务代码）。
- **职责分工**：
  - `ui-visual-designer`：聚焦 `MapScreen.tsx` / `WorldMapScreen.tsx` Leaflet 交互、移动端 PWA 布局、加载态/空态/离线态、多语言溢出与 `designTokens.ts` 一致性。
  - `qa-reviewer`：逐项核对 `openroutes-guardrails.md` 与 `geo-data-audit.md`，复核 `npm run typecheck` 与 `npm run predeploy`（确认 `dist/version.json` 未被 `sw.js` 预缓存、未污染仓库），并检查是否需要派发 `codex` 在独立 Worktree 补充边界单元测试（当前仓库无 Jest/Vitest/ESLint，可用 Node 22 内置 `node --test` 验证纯函数）。
- 返修原则：若任一审查返回 `CHANGES_REQUESTED`，优先通过 `orca orchestration send --to dispatch:<architect_dispatch_id>` 将修复清单发回原 `architect-coder` Worktree 继续修复；若需切换至默认模型（`gpt-6-luna` / `xhigh`），则在该现有 Worktree 上用 `worker-start --worktree <selector> --model gpt-6-luna --effort xhigh` 启动。修复后再复审。

### Stage 4：汇总 PR 说明与发布前核对（Master Coordinator）
汇总所有通过审查的 Worktree 产出 PR 说明，必须包含：
1. 变更摘要（按子任务/分支列出）与关联 Issue / AC 达成情况。
2. 风险分级与交叉审查结论（`ui-visual-designer` + `qa-reviewer`）。
3. 实测校验结果：`npm run typecheck`、`npm run predeploy`、边界测试结果。
4. 护栏与发布前清单（遵循 `AGENTS.md`）：
   - 生产发布前按 SemVer 同步递增 `package.json`、`package-lock.json` 根版本字段与 `app.json`（`expo.version`）。
   - 确认 `dist/version.json` 未入库且不在 Workbox 预缓存。
   - 若改动了 `worker/**`，合并 `main` 后需同时确认 `.github/workflows/deploy.yml` 与 `.github/workflows/deploy-worker.yml` 均成功。
5. 回滚说明与遗留 Follow-up 事项。

## 3. Orca CLI 编排模板

> 以下 `orca` 代表本会话解析出的 Orca CLI 可执行文件；多行 spec 与报告统一存放于 `/Users/yougikou/orca/reports/openroutes/`（严禁写入 `~/Library/Application Support/`），通过 `--spec-file <path>` 传递，避免 shell 转义问题。

```bash
# 0. 创建本周 Run
orca orchestration run-create --environment local --objective 'openroutes-weekly-improve'

# 1. 启动 pm-director（只读巡检，当前工作区；Gemini Helium 高档）
orca orchestration worker-start \
  --environment local \
  --worktree current \
  --agent antigravity \
  --model gemini-helium \
  --effort high \
  --task-title 'Weekly patrol & Brief' \
  --spec 'Read .orca/roles/pm-director.md and all referenced skills under .orca/skills/. Inspect OpenRoutes (app/, components/, utils/, worker/, scripts/, .github/workflows/) and write a concise Improvement Brief with 1-3 conflict-free subtasks to /Users/yougikou/orca/reports/openroutes/. Send worker_done when finished.'

# 2. 审阅 Brief 后，并行启动 1~3 个 architect-coder（独立 Git Worktree；Codex Luna 极高档）
# 注意：独立 worker 应在同一个 shell 调用内并发启动，或使用 --deps 绑定 DAG 依赖。
orca orchestration worker-start \
  --environment local \
  --worktree new-child \
  --name weekly-task-a \
  --agent codex \
  --model gpt-6-luna \
  --effort xhigh \
  --task-title 'Task A: <简短标题>' \
  --spec 'Read .orca/roles/architect-coder.md and all referenced skills. Implement Task A from the Improvement Brief. Allowed files: <...>. Run npm run typecheck (and npm run predeploy if web/SW/build touched). Send worker_done with --files-modified.'

# 3. Task A~C 完成后，并行启动 ui-visual-designer 与 qa-reviewer 交叉审查（Gemini Helium 高档）
orca orchestration worker-start \
  --environment local \
  --worktree current \
  --agent antigravity \
  --model gemini-helium \
  --effort high \
  --task-title 'UI cross-review' \
  --spec 'Read .orca/roles/ui-visual-designer.md and referenced skills. Review diffs from worktree(s) <...>. Write report under /Users/yougikou/orca/reports/openroutes/ and send worker_done with PASS/CHANGES_REQUESTED.'

orca orchestration worker-start \
  --environment local \
  --worktree current \
  --agent antigravity \
  --model gemini-helium \
  --effort high \
  --task-title 'QA & guardrails review' \
  --spec 'Read .orca/roles/qa-reviewer.md and referenced skills. Review diffs from worktree(s) <...> against openroutes-guardrails.md and geo-data-audit.md. Verify typecheck/predeploy. Write report under /Users/yougikou/orca/reports/openroutes/ and send worker_done with APPROVE/CHANGES_REQUESTED.'
```

## 4. 升级与人工决策门槛

遇以下情形必须在对应阶段通过 `orca orchestration ask` 暂停并等待人工批准：
- 修改 `worker/index.js` 或 `worker/wrangler.toml` 的鉴权、CORS、限流、上传格式契约。
- 准备合并到 `main` 并执行版本递增 / GitHub Pages 或 Cloudflare Worker 生产发布。
- 引入新的测试框架、构建依赖或任何可能影响静态包体积（Workbox 10 MB 预缓存上限）的大型库。
