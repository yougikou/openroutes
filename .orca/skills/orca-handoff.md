---
name: orca-handoff
version: 1.0.0
description: OpenRoutes 多智能体统一回报、阻塞上报与交接规范（适用于所有 Orca Worker）
---

# Orca Worker 回报与交接规范

所有被派发至 OpenRoutes 仓库的 Worker（无论角色、无论 Provider、无论任务最终成功或失败）都必须严格遵守本规范。

## 1. CLI 可执行文件约定

执行任何 Orca 命令前，按以下优先级确定可执行文件并复用（下文中用 `ORCA` 指代）：

1. 若环境变量 `ORCA_CLI_COMMAND` 已设置，使用其值。
2. 否则，若在 dev checkout 且存在 `ORCA_DEV_REPO_ROOT`，使用 `orca-dev`。
3. 否则，在 Linux 非 Orca 托管终端下使用 `orca-ide`。
4. 其他情况（含 macOS Orca 终端），使用 `orca`。

> 单行参数优先用单引号包裹；多行正文必须先写入临时文件再通过 `--body-file <path>` 或 `--spec-file <path>` 传递，禁止使用 heredoc（`<<`）或 here-string（`<<<`），以免挂起 shell。

## 2. 结束任务：必须发送 `worker_done`

每个任务结束时（**无论成功还是失败**），必须向协调者发送 `worker_done`，否则该任务不会结算，下游 DAG 依赖也不会更新。

```text
ORCA orchestration send \
  --type worker_done \
  --outcome <succeeded|failed> \
  --task-id <TASK_ID> \
  --dispatch-id <DISPATCH_ID> \
  --files-modified <comma_separated_paths> \
  --subject '<简短结论标题>' \
  --body '<不超过 10 行的精简摘要与验证证据>'
```

补充约束：
- 若派发 preamble 中提供了明确的 `--from`、`--task-id`、`--dispatch-id` 或 `--run`，必须原样使用。
- 即使你执行的检查命令（如 `npm run typecheck` 或 `npm run predeploy`）报错，只要你已完成分配的分析/修复尝试并把真实报错作为证据记录清楚，**分析/审查类任务**应以 `--outcome succeeded` 回报并在正文列出问题；只有因环境阻塞、权限缺失或需求矛盾导致**任务无法完成**时，才使用 `--outcome failed`。
- 若产出了较长报告（如《改进 Brief》、审查清单、PR 汇总说明），统一写入 `/Users/yougikou/orca/reports/openroutes/`（例如 `<日期>-<run或任务>-<角色>.md`）并附带 `--report-path <path>`；**禁止**写入 `~/Library/Application Support/` 下的会话内部目录，也不要向仓库根目录散落临时报告文件。
- 若存在代码改动，必须填写 `--files-modified`（例如 `components/apis/GeoDataAPI.ts,utils/offlineTileCoverage.ts`）；只读任务可省略该参数。

## 3. 阻塞与需人工确认：必须通过 `orca orchestration ask` 上报

遇到以下任一情况时，**禁止猜测或擅自绕过**，必须立刻上报并结束当前回合等待回复（Orca 会在收到答复后唤醒你）：

- 涉及 OpenRoutes 架构红线（如引入常驻后端、修改 Cloudflare Worker 鉴权/CORS 边界、硬编码密钥或新增环境变量）。
- 涉及破坏性变更、生产部署、版本升级（`package.json` / `package-lock.json` / `app.json` SemVer 变更）或跨仓库 Workflow 同步（`deploy.yml`）。
- 需求存在歧义，或发现目标文件与任务描述严重不符。
- 缺少必需的 Secret / Token / 外部权限，或命令被环境拒绝。

命令模板：

```text
ORCA orchestration ask \
  --question '<具体阻塞问题与影响范围>' \
  --options '<选项A>,<选项B>,<选项C>'
```

说明：
- 发出 `ask` 后立即结束当前回合；不要使用轮询脚本或 `sleep` 等待。
- 如需同步非阻塞进度，使用 `ORCA orchestration task-update --note '<简短进度>'`；**不要**指望无 `--thread-id` 的 `--type status` 唤醒协调者。

## 4. 统一回报摘要模板

`--body`（或 `--body-file` 指向的报告）应包含以下要素：

```markdown
- Task / Dispatch: <TASK_ID> / <DISPATCH_ID>
- Outcome: succeeded | failed
- Worktree / Branch: <路径或分支名>
- Summary: <1-3 句说明做了什么及结论>
- Files Modified: <列表或 "none (read-only)">
- Verification:
  - `npm run typecheck`: <PASS / FAIL + 关键报错摘要>
  - `npm run predeploy`: <PASS / FAIL / 未执行及原因>
  - 其他检查/测试: <命令与结果>
- Open Risks / Follow-ups: <待确认事项、后续建议或 "none">
```
