<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">AgyDex</h1>

<p align="center">
  Delegate tasks from Antigravity through your local Codex CLI.
</p>

<p align="center">
  <a href="https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip">Download AgyDex-Install.zip</a> · <a href="#update-while-tasks-are-running">Updates</a> · English · <a href="README.md">简体中文</a> · <a href="LICENSE">MIT</a>
</p>

**Gemini in Antigravity** is good at talking through a rough idea, explaining trade-offs, and turning requirements into tasks with clear acceptance criteria. **GPT in Codex CLI** excels at sustained implementation work, editing across files, running tests, and fixing failures as they surface. **AgyDex** brings those strengths together.

**AgyDex is a plugin that lets Antigravity call Codex CLI.** When the main model delegates a task through `codex_exec`, AgyDex launches your local Codex CLI to run the task with GPT and brings the result back to the main conversation. The two sessions share project files and keep separate conversation histories.

**Native asynchronous collaboration.** Inspired by how Antigravity’s [Swarm](https://antigravity.google/docs/swarm/) coordinates work, AgyDex uses Antigravity’s built-in [background tasks](https://antigravity.google/docs/mcp/) and automatic wake-ups. Gemini can delegate several Codex CLI tasks in parallel and keep chatting with you or working on something else. As each task finishes, its result returns automatically to the main conversation. Gemini doesn’t need to wait or poll for updates, and you don’t need to enable Swarm.

The default tool description tells Gemini when to hand the heavy lifting to GPT, from large implementation tasks and repeated debugging to tracking down failures and verifying results in noisy logs. Asking for only the key findings saves quota and keeps intermediate output from filling the main context window. **Keep that context for high-level algorithm design, defining contracts, independently reviewing code and results, and making key decisions.**

**Continue work across delegations.** Within the same project and verified Antigravity conversation, Codex resumes the main thread by default. Concurrent work uses additional threads as needed. Once the main thread is free, it takes priority again. The [dashboard](#dashboard) shows thread selection and token use per call.

## Asynchronous tasks in the conversation

While two Codex tasks run in parallel, you can keep talking to Gemini about acceptance criteria.

### Expand task cards

The payment investigation started second and finished first. With both cards expanded, you can check the order fix under **进展** (Progress), read the payment findings under **结果** (Result) and discuss next steps with Gemini.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/tasks-reply-dark.png">
    <img src="assets/tasks-reply-light.png" width="620" alt="Both cards are expanded. The first shows progress on the duplicate-order fix, the second shows the payment investigation result, and Gemini answers a follow-up below.">
  </picture>
</p>

<p align="center"><sub>Preview of the Antigravity desktop layout with a Gemini Neon (Low) conversation from agy and AgyDex cards showing sample data.</sub></p>

[See both cards collapsed](#collapse-task-cards) · [See a live Codex progress screenshot](#live-codex-progress)

## Install on Windows

You need Antigravity with plugin support, Node.js on `PATH` (24 LTS recommended, 22.13+ on Node 22 or 23.4+ on Node 23), and a signed-in Codex CLI. The [scheduler](src/scheduler.mjs) uses [built-in SQLite](https://nodejs.org/api/sqlite.html) without a separate database service. The default is `gpt-6.3-astra` with `xhigh` and `max`. Choose a model and level available to your account in 运行策略. The dashboard is in Chinese.

### First installation

Download [AgyDex-Install.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip) and [its SHA-256 checksum](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip.sha256). Verify the checksum and extract the ZIP into `%USERPROFILE%\.gemini\config\plugins\`. It includes the `agydex/` directory and requires no Git or npm build. You can also run this PowerShell command from the download directory.

```powershell
Expand-Archive -LiteralPath .\AgyDex-Install.zip -DestinationPath "$HOME\.gemini\config\plugins"
```

Start Antigravity and open **AgyDex → 设置 → 项目权限** to enable trusted local projects. New projects start disabled. There should be one AgyDex installation under `plugins/agydex/`. The plugin ID and MCP server name are both `agydex`.

<details>
<summary>Installation prompt for an agent</summary>

```text
Install or update AgyDex for my Windows user. Check Node.js with built-in SQLite (24 LTS recommended), Codex CLI and login status.
Download AgyDex-Install.zip and its .sha256 file from https://github.com/X-INside/AgyDex/releases/latest and verify the checksum.
For a first install, extract the ZIP into ~/.gemini/config/plugins/. If agydex is installed, use its scripts/hot-update.ps1 -Zip only when a newer version is available.
Preserve preferences, project permissions and history. Do not enable projects, restart the host or call a model. Stop and report any directory conflict or failed verification.
```

</details>

### Update while tasks are running

In AgyDex, open **设置 → 插件设置 → 检查更新** (Settings → Plugin settings → Check for updates). If an update is available, select **确认热更新** (Confirm update). In older versions, open 插件设置 directly or through 更多 (More) in narrow windows. Running tasks continue on their current version. New tasks use the updated version.

Panels running v1.0.2026123120 or later automatically load the new interface after a successful update. Your current tab and unsaved settings stay in place. If loading fails, select 重新加载界面 (Reload interface) to try again without reinstalling. When updating from an older panel for the first time, close and open it once to load this feature.

**Delegation instructions** · In the standard installation directory, `delegate-codex/SKILL.md` follows the active version once the queue is idle. Local edits are preserved. On first install or upgrade from an older version, sync starts when the new MCP service loads. If a conversation has cached the old instructions, open a new conversation. No reinstall is needed.

**Background service** · On first activation in a global plugin, AgyDex registers a [Sidecar](https://antigravity.google/docs/sidecars/#sidecars-in-plugins) in `sidecars/dispatch/`. Antigravity 2.43.1 on Windows picked it up without restarting. Look under Plugins → Installed → AgyDex → Automations. The launcher follows the selected runtime. Rolling back to a version without Sidecar support stops new dispatches from that launcher. Existing workers can finish.

If the updater reports an **incompatible launcher**, let active and queued tasks finish, then exit Antigravity and agy. Back up `plugins/agydex/` outside `plugins/` and follow the [first installation](#first-installation) instructions to extract the full package. Keep the separate configuration file `~/.gemini/config/agydex.json` and data directory `~/.gemini/config/agydex/`. AgyDex does not import data from other paths.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/preferences-dark.png">
    <img src="assets/preferences-light.png" width="880" alt="Plugin settings with the update button at the upper right. Sample data.">
  </picture>
</p>

AgyDex checks [GitHub Releases](https://github.com/X-INside/AgyDex/releases/latest) on request and downloads the update after confirmation. It verifies the SHA-256 checksum and tests the new version before switching. Updates preserve settings, history and project permissions without uploading project or conversation data.

[Release notes](https://github.com/X-INside/AgyDex/releases/latest) · [Build from source](#development)

## Try it

In an enabled project with a test suite, try this request.

> /delegate-codex Run the test suite. If anything fails, isolate the first failure and give me the smallest reproduction command. Leave the files unchanged.

You can also describe the task in plain language. On the desktop, AgyDex 1.0 shows one **live task card** per delegation.

### Collapse task cards

Click a task title to collapse or expand its card independently. Here is the [same conversation](#expand-task-cards) 21 seconds earlier, while both tasks were running. Each collapsed card shows progress and elapsed time on one line.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/tasks-running-dark.png">
    <img src="assets/tasks-running-light.png" width="620" alt="Two collapsed AgyDex cards appear between a user question and Gemini’s reply in Antigravity. Both the duplicate-order fix and payment investigation are running.">
  </picture>
</p>

### Live Codex progress

This screenshot comes from a separate live run in a sample project. Codex has implemented the order logic and is running concurrency and retry tests. The header shows `00:24` since the task started. The current command has been running for `00:01`.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/codex-progress-dark.png">
    <img src="assets/codex-progress-light.png" width="348" alt="Live Progress tab showing two Codex updates about idempotent order handling, one file edit and a running test command.">
  </picture>
</p>

Cards open to **进展** (Progress). User-facing updates from Codex appear between counts of commands and edited files. Running commands show elapsed time. Scroll up to pause following the feed, then choose **最新进展** to return to the bottom. **时间线** (Timeline) shows actions, file names, durations and exit codes. **结果** (Result) and **Prompt** let you inspect or copy the reply and the original instruction. A progress bar appears only when Codex reports plan steps.

**Checking a thread** · The card shows the local CLI process state separately from the age of the last CLI event. During quiet periods the server checks the child about every five seconds without resetting the event clock. After 15 seconds without a fresh check, process status becomes uncertain. A live process can still be waiting on a blocked command or remote service. Each card uses the inactivity threshold in effect at launch, three minutes by default. You can disable the warning. Custom commands without an event stream have limited status information.

**What appears in the feed** · AgyDex accepts only user-facing messages explicitly marked `commentary`. Codex can say “I'm using Wolfram to check the calculation.” Tool-generated progress, arguments, logs, return values and private reasoning stay out of the feed. AgyDex never generates missing updates. For long jobs, consider asking Codex to give a short public update at the start, at milestones and before a long wait. Keep sensitive information out of updates.

Antigravity sets the inline frame width. In our desktop test on version 2.43.1 it measured 300 CSS pixels. The card fills the frame and keeps the title, status or step count, and timer on one line at that width. Expand the row for the complete title and model information.

The main model sends a title and the complete prompt to `codex_card`, then passes its one-time `card` reference to [`codex_exec`](src/server.mjs). Antigravity runs the latter in the background. Each invocation returns its own answer even if you collapse the view or switch conversations. Parallel tasks use separate cards and require no wait tool.

**Privacy and upgrades** · Anyone with access to the conversation can inspect the instruction in the card’s tool input. Unused cards expire after five minutes. AgyDex encrypts prompts and replies locally for [recovery](#shared-scheduling-and-recovery). Progress stays in memory for up to 64 entries and 24,000 characters. Metrics and unexpired replies remain available after a restart. Usage files omit prompts, commentary, command text and replies.

Clients without MCP Apps, including the agy CLI, continue to call `codex_exec` in one step using arguments like these.

```json
{
  "prompt": "Compare the two evaluation reports in results/. Explain which metrics changed and point to the supporting files. Leave all files unchanged.",
  "effort": "max",
  "writes": []
}
```

The plugin sends `prompt` over UTF-8 stdin without forwarding the full Antigravity chat. By default, an [editable prompt prefix](src/delegation.mjs) precedes the original text once per Codex thread. Resumed threads receive it only if missing or changed. Each ephemeral call starts fresh. Delegations use your Codex account and can consume quota.

The default prefix asks Codex to work within the current scope and report results objectively, including key code or paths to raw metrics when relevant. Codex offers recommendations only when the user explicitly requests them. The Antigravity conversation retains decision-making authority.

## Parallel tasks and individual results

### Reusing Codex threads

Each project directory and verified Antigravity root conversation, including its child conversations, shares a [thread pool](src/threads.mjs). The first delegation starts the main thread. Later calls resume it by ID, even after a plugin restart. Include any decisions that were only discussed in Antigravity.

When the main thread is busy, AgyDex reuses an idle parallel thread before creating another. Each has its own history and returns its answer asynchronously. Default calls prefer the main thread again once it is free. The scheduler assigns threads after checking write conflicts and capacity. An early reply keeps the thread and write claims reserved until the CLI exits.

| Optional `codex_exec` argument `continuation` | Behavior |
| --- | --- |
| Omitted | Select a thread automatically. |
| Previous AgyDex `callId` | Wait for that thread and resume its latest state. Only valid calls in the same conversation and project are eligible. |
| `"ephemeral"` | Run an isolated task without changing a saved thread. |
| `"fresh"` | Start with empty context. Replace the selected thread once the first turn completes. |

Changing `writes` between review and implementation keeps the same thread. If an older thread saved a read-only sandbox and the current command omits the sandbox option, AgyDex uses `codex exec fork` once to inherit the history with project defaults. Calls without verified conversation identity are ephemeral. If the CLI explicitly reports a missing local thread before execution, automatic routing starts a new one once. Explicit follow-ups report the missing thread instead.

### Write scope and concurrency

Under 运行策略 → 并发上限, set the maximum number of simultaneous CLIs to 1–16. The default is **3** across servers sharing this local user's state directory. Up to 64 more jobs can wait. Lowering the cap leaves running processes alone. The dashboard shows why tasks are waiting and for how long. Queued jobs do not count towards usage.

Set `writes` on `codex_exec` after preparing the desktop card. Include the same scope in the prompt and account for generated files, builds and test artifacts.

| `writes` | Scheduling |
| --- | --- |
| Omitted | Reserve all project writes. Use this when the scope is uncertain. |
| `["src/parser.mjs","test/parser.test.mjs"]` | Claim up to 32 project-relative files or directories. Equal or nested paths serialize. Disjoint writes may overlap. |
| `[]` | Declare that the task will write no files. It takes no write locks and can run alongside writers. Explicitly ask Codex to leave files unchanged in the prompt. |

`writes` only controls scheduling. AgyDex leaves CLI sandbox options unchanged, so a task declaring `[]` may still have write access. To enforce read-only access for every task using a command, add `--sandbox read-only` to that command explicitly.

The [scheduler](src/scheduler.mjs) gives priority to earlier conflicting writers and lets independent work use spare slots. The declarations coordinate jobs. Actual permissions follow the CLI sandbox. Undeclared files and changes made outside AgyDex remain unprotected. Wait for producers to finish before reading their outputs. Omit `writes` for a custom command that redirects output to a file or changes working directories.

### Shared scheduling and recovery

The global desktop plugin uses a [Sidecar](sidecars/dispatch/sidecar.json) to supervise the [execution service](src/executor.mjs). MCP saves requests in local SQLite and signals the service over an encrypted local channel. Multiple clients share a worker and the scheduler assigns concurrency slots, write claims and Codex threads. Write claims stay reserved until CLI exit, including after an early reply. When Sidecars are unavailable, including in workspace plugins and the agy CLI, MCP starts a detached worker on demand.

**MCP disconnect** · Queued and running tasks continue as long as the worker stays alive. Explicit cancellation removes a queued task or requests that a running task stop.

**Closing the window on Windows** · To keep tasks running, enable **Run in background** in Antigravity before clicking ×. Choosing **Quit** or closing the last window with background mode off also stops the Sidecar and any Codex CLI processes it launched.

**Reopening Antigravity** · If AgyDex saved a result before shutdown but had yet to send a notice, the Sidecar tries to notify the original conversation on startup. If Codex CLI started but no result was saved, AgyDex reports an interruption and does not retry. Check the outputs before resubmitting to avoid duplicate writes. The scheduler resumes a task only if it can confirm that no CLI PID was registered. It rechecks project permissions before launch.

**Proactive delivery** · The connected client receives its reply asynchronously. After disconnect, the running desktop Sidecar can notify the original conversation through the [Agent API](https://antigravity.google/docs/sidecars/#agentapi) even with no MCP client connected. The notice contains a task ID and one-time retrieval arguments. Task text and replies stay out of command lines and notification logs. The original agent can immediately call `codex_exec` to collect the reply without starting Codex CLI. Waking an idle conversation may consume Antigravity model credits.

**Fallback** · If the host is unavailable, notification delivery is uncertain or a reply remains unclaimed, the next verified delegation from the same project and caller carries pending replies. Child results belong to the originating child. Unverified conversations cannot receive cross-connection deliveries. The original card can still retrieve the result with its access key.

Only one connection can claim a result for a given `callId`. After a headless client disconnects, retrying an undelivered request with identical arguments in the same verified scope reattaches to the original task. Submitting again after delivery starts a new task. AgyDex can confirm a write to the MCP transport. If the host crashes before displaying that response, check the original card.

**Local storage** · Tables in `scheduler.sqlite` hold AES-256-GCM encrypted instructions, execution settings, detailed timelines and replies. They expire seven days after a response or completion. The running service removes expired entries. Windows DPAPI protects `executor.key` for the current user. Other systems use owner-only file permissions. Keep this key with its database. Scheduler events include IDs, PIDs and timestamps. Live jobs also record the project folder name and hashes of thread pools and write targets. Temporary markers in `queue/` support hot updates and rollback.

Each invocation has a distinct `callId`. On the desktop, **each card automatically shows its own reply and ID** as soon as the reply arrives. You can read and copy it with the details closed, even when Antigravity groups earlier chat replies under “2 updates”. Scroll within a long reply or choose **复制** to copy the full text. Incoming replies leave the selected tab in place.

Reading a card leaves delivery to the original conversation intact and never restarts the task. Loaded text stays visible. If the reply expires or the host omits the card key, check the tool result in the original conversation.

For agy CLI, run either command from the plugin directory with the conversation UUID.

```powershell
$conversationId = 'replace with the conversation UUID'
node dist/server.cjs receipts $conversationId
node dist/server.cjs receipts $conversationId --follow
```

Each line is one JSON object with `task`, `step`, `at` and `result`. Follow mode replays existing receipts and emits each task ID once until Ctrl+C. Only this explicit command reads the requested session's local notification log. The parser supports the format observed in agy 1.6.5. Missing or truncated logs and host format changes can affect results. Output may contain sensitive replies.

**Blocked tasks** · Codex manages resources unless the main conversation specifies otherwise. It fixes minor problems independently. When an issue needs the user's attention, Codex ends the turn and reports the cause, progress and decisions needed. A final reply beginning with `[AGYDEX_BLOCKED]` on its own line followed by a report returns status `blocked` after the turn completes and the CLI exits successfully. The main conversation can resume via the original `callId`. AgyDex does not automatically retry or kill unresponsive commands. Custom output options `--json`, `-o`, `--output-last-message` and `--output-schema` preserve raw input and skip this protocol.

**Task status** · Other successful Codex exits show as completed. An early reply shows as delivered with `cliExited` set to `false` and status `returned` until the process exits. Expand a card or history entry to see command counts and recorded exit codes. Nonzero or missing command exit codes do not change the task status. This also applies to historical records.

## What runs

In **运行策略**, choose a Codex model, effort, and session policy, then click 保存策略. Changes apply to new calls across all projects. The model menu uses the local CLI cache when available and built-in choices otherwise. Access depends on your account. If supplied, the optional `model` argument must match the saved choice. Your main conversation keeps its own Antigravity model.

AgyDex fills in the selected model and effective effort in the command template.

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --skip-git-repo-check
```

- **Reasoning** · In automatic mode, the main model requests `xhigh` or `max` and the session policy below applies. A fixed effort overrides the caller's suggestion. History still groups calls by conversation.
- **Context** · New threads skip saved Codex memories and disable Apps and Plugins by default. Resume and fork omit the new-prompt memory flags. A custom `--ephemeral` flag still takes priority. Commands with a custom working directory, output file, remote endpoint or manual thread selection skip automatic reuse.
- **Local history** · Codex CLI stores resumable conversations locally. AgyDex keeps only thread mappings, read-only flags and cumulative usage in `threads/`. Choose 每次使用临时会话 in 运行策略 → Codex 上下文 for isolated calls. Existing history stays on disk. Ephemeral sessions cannot be resumed.
- **Long tasks** · [AgyDex](mcp_config.json) sets `agydex.timeoutSeconds` to `-1`. This disables Antigravity’s connection and tool call timeouts for this MCP server. Tasks can run past three minutes and you can still cancel them manually. Restart Antigravity only after replacing the MCP configuration during a full upgrade.
- **Permissions** · Enable only projects you trust. Codex may change files in the working tree. The default template leaves sandbox, approval, and network behavior to Codex CLI. A project switch does not grant SSH access. Noninteractive operations that require approval may fail.

| Session policy in automatic mode | Behavior |
| --- | --- |
| 按主会话 (default) | The root conversation and its children share an effort floor. Once at `max`, they stay there. A new root can use `xhigh` without a special declaration. An unidentified call uses `max` for that call alone. |
| 严格识别 | For a separate goal, start a new conversation with `独立新任务：` followed by the goal. This makes `xhigh` eligible if the [identity checks](src/context.mjs) pass. Uncertain task identity selects `max` and can also lock other conversations in the project to `max`. |
| 每次独立 | Use the requested effort for each call independently. |

Conversation mode applies when no policy is set. Upgrades preserve saved choices. Strict and conversation modes keep separate [effort histories](src/effort.mjs). Switching back restores the corresponding history. Changes update the default tool description and preserve custom descriptions.

## Dashboard

AgyDex opens on 任务 (Tasks). Running and queued tasks stay above the filters. The history appears directly below in reverse chronological order. Select 按会话 (By conversation), then 展开 to see calls in a conversation and 详情 to open a task card. The screenshot uses sample data.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/sessions-dark.png">
    <img src="assets/sessions-light.png" width="880" alt="An expanded conversation with two calls, between two collapsed conversations.">
  </picture>
</p>

| Dashboard tab | Purpose |
| --- | --- |
| 任务 | Monitor running and queued tasks across projects. Browse calls by time or conversation and filter by project, conversation, date and status. |
| 用量 | View trends, main conversation prompt lengths, usage by project or model, and cached input. |
| 设置 → 项目权限 | Enable or disable delegation for each local Antigravity project. |
| 设置 → 运行策略 | Check the CLI version, path and login status. Choose the model, reasoning effort and thread policy. |
| 设置 → 插件设置 | Check and install GitHub releases, preview themes, adjust reminders and edit the tool description, Codex CLI prompt prefix and command template. Click 保存设置 to save preferences. |

运行环境 shows the detected CLI version. Expand CLI 路径 to see how AgyDex located the CLI and its full path. Automatic detection works for most installations. To choose among multiple installations, set `codexPath` in `~/.gemini/config/agydex.json` to the absolute path of the executable. Antigravity uses the fixed MCP tool name `codex_exec` for background delegations.

任务 (Tasks) and 用量 (Usage) keep separate filters. The history shows up to 15 calls or conversations per page, with page controls below the list. Selecting a project limits the conversation picker to that project. The dashboard uses the colors and fonts supplied by Antigravity when available. To lock the panel to a light or dark theme, open 设置 → 插件设置.

**Live tasks** · Click a queued or running task to expand or collapse its card in place. While queued, 进展 (Progress) explains the wait and 时间线 (Timeline) shows when the task entered the queue and how long it has waited. Select Prompt to read or copy the original instruction. When execution starts, the card stays open on the selected tab and keeps any displayed prompt. Refreshes preserve project and date filters. An open card stays in place after completion until you collapse it or leave Tasks. A progress bar appears only when the CLI emits structured plan steps with completion states. It counts finished steps in the current plan, which can change. Progress tracking leaves the prompt untouched and makes no requests to the model.

**Call cards** · The chronological and grouped views share the conversation card’s tab controls, progress scrolling and copy action. Each call opens on 进展 (Progress). Public updates are available briefly in the original card process. Other calls show command counts or task status. Select 时间线 for stages or 明细 for thread, effort, token and command details.

The dashboard reads the reply or prompt only when you select 结果 or Prompt. Access requires a locally authorized project that is still enabled and an unexpired [encrypted record](#shared-scheduling-and-recovery). Switching tabs or collapsing a card clears its displayed text. Viewing a reply leaves delivery to the conversation intact. Usage records contain neither prompts nor replies.

**Timeline** · Expand a task or conversation card and select 时间线. Common commands show the operation and tool or file name, such as “运行测试 · npm test” or “读取文件 · main.tex”. AgyDex tries to identify the first command in a compound script. Unrecognized commands retain the generic label. File events distinguish additions, edits and deletions and show up to three file names. Filter by commands, file changes or nonzero exits. Select 耗时 ↓ to sort timed operations by duration. Overlapping operations may run concurrently. A nonzero exit does not change the completion status of a task.

**Timeline records** · Visible task, usage and history views poll for changes every second. Event IDs prevent duplicate command counts. The detailed timeline retains launch and the most recent 511 stages. It is encrypted locally and accessible for the same period as the reply while the authorized project remains enabled. Timeline records omit full commands, output, search terms and full paths. For older calls, expired records or unavailable details, the usage file supplies launch and the latest 47 stages without file names. Truncated timelines show overall command totals and the omission count. Filters apply to retained actions only.

**Time reminders** · In 插件设置, set or disable the elapsed and quiet-time thresholds independently. Defaults are 15 minutes of runtime and 3 minutes without a new CLI event. The panel shows both reminders. Task cards also show the inactivity notice. These reminders never interrupt execution. New events clear the inactivity notice. Earlier records and commands without JSON events lack stage data and exit codes. Elapsed time alone never triggers an inactivity warning.

**Conversations** · Calls from a verified root conversation share a group. Expand a card or history row to see which thread was selected and how. For resume and fork, AgyDex subtracts the previous usage snapshot from the CLI's cumulative counters. Each execution counts once, even if a record is copied. Older and unidentified calls still count toward totals.

**Caller names** · Queued tasks, running tasks and recent calls show the Antigravity conversation that invoked Codex. Queued cards show the project and queue entry time underneath, with a short task ID for duplicate or missing names. A child call shows its own name and lists the root in its details. Grouping and conversation effort still use the root. Older records with only a root ID show the root name. Set a local alias in 任务 → 按会话 to override the name, then clear and save it to restore the original.

The dashboard checks both local Antigravity indices. Without a title or alias, it follows the display convention of `agy conversations list` and uses up to 60 characters from the matching preview. This may include part of the opening message. Names update when the host sets or changes the title. Untitled and unidentified conversations have separate labels.

**Tool description** helps Antigravity decide when to delegate. AgyDex never adds it to the prompt sent to Codex CLI.

**Codex CLI prompt prefix** applies to all projects. Edit it under 插件设置 → 调用工具 → Codex CLI 提示词前缀. Each thread, including parallel threads, receives the prefix on first use and again on its next task after a change. Running tasks are unaffected. Select 每次委派 to send it on every call. AgyDex separates the prefix from the task with a blank line and performs no variable substitution. Keep secrets out of the prefix.

Save an empty prefix to turn it off. Existing threads keep their history. 恢复默认 resets the text and frequency when saved. Updates preserve custom text and the disabled state. Keep the `[AGYDEX_BLOCKED]` instruction if you want Codex to flag blocked tasks.

The [command editor](src/settings.mjs) takes one `codex exec` command with exactly one `--model {model}` and one `--effort {effort}`. Arguments are passed directly without a shell. Changes apply to subsequent calls.

The usage tab uses exact counts for small values and scales larger ones by 10,000 (万) or 100 million (亿). Click the info button for exact totals and coverage. Select a trend bar to filter the page to its interval, and select it again to clear the filter. Input includes cached tokens. Total equals input plus output. Older records with only a total still count toward the sum. A dash means the breakdown is unavailable. Account quota covers all clients and prioritizes the weekly window. Click the top-right indicator to check the reset time or refresh the quota.

- **Main conversation prompts** · Only direct calls from an identified main conversation qualify. At send time AgyDex counts Unicode code points in the task and the prefix actually sent, including whitespace and line breaks. Usage files gain only numbers. The dashboard never reads old prompts to backfill counts. Select a bar to inspect one call. Paging leaves the aggregate unchanged.
- **Prompt shares** · The text share divides task characters by task plus prefix characters. The estimated input share uses only calls with both prompt counts and positive CLI input. The estimate counts roughly one token per four ASCII characters and one per other character. Do not use it for billing or quota accounting.
- **Distribution and cache** · Select a project to compare models and actual reasoning efforts. 按项目 returns to all projects. Per-call averages use only measured calls. The cached fraction divides cached tokens by input tokens for calls with valid cache data. Choose 未缓存输入 to plot uncached input.

By default, AgyDex appends `--json` and reads the reply and usage directly from CLI events without creating a temporary reply file. Once a complete message marked `final_answer` is followed by a successful `turn.completed`, AgyDex returns the reply through the original `codex_exec` call. The card header stops timing at handoff. Expand the timeline to see background cleanup and total process time. Antigravity schedules delivery to the main model separately.

After the CLI exits, AgyDex updates the record. A late process failure appears on the card and in history as 收尾异常. A background service crash can interrupt cleanup (收尾中断). The plugin cannot retract a delivered reply and never retries or sends a second result. If an older CLI omits the message phase or the event stream is damaged, AgyDex waits for exit and checks the exit code. Progress messages marked as commentary stay out of the reply.

If a custom command already sets `--json`, `-o`, or `--output-last-message`, AgyDex preserves the original standard output, adds no extra flags and waits for exit. Explicit `--json` still enables event tracking. Plain output provides status, elapsed time, and the token total when reported.

## Troubleshooting

From the **target project's root**, run this diagnostic without starting a model turn.

```powershell
$agydex = Join-Path $HOME '.gemini\config\plugins\agydex\dist\server.cjs'
node $agydex doctor .
```

| Symptom | What to check |
| --- | --- |
| Project missing or disabled | Open a local folder as an Antigravity project, refresh 项目权限, and check the exact folder. Changing the project's folders resets the switch. |
| `connection closed` after an update | Let active tasks finish, then fully exit and restart Antigravity to reconnect MCP. |
| CLI not found | Check that Antigravity can find Codex CLI. You can set `codexPath` to the absolute executable path in `~/.gemini/config/agydex.json`. |
| Old tool description | Start a fresh conversation or reload the plugin to refresh cached tools. |
| Missing flag or unsupported model | Check `codex exec --help` and model access. AgyDex never retries with a weaker model. |
| Failed call or crashed process | AgyDex extracts a short reason from CLI failure events and masks common credentials. Locks recover when the owner has exited. |
| `agy --print` exits with 0 but no record appears | Print mode may deny MCP calls. Verify the completed tool event, actual response and matching completed record. The optional test below grants temporary permission for `codex_exec`. |

Local settings, project switches, reasoning history, and usage records live under `~/.gemini/config/agydex/`. Usage records include call IDs, project folder names, models, Codex thread IDs, and hashed Antigravity root and child caller IDs. Manual aliases live in `session-names.json`. Host titles and short preview labels appear only in the local dashboard. They stay out of usage files and Codex prompts. AgyDex encrypts prompts and replies for [recovery](#shared-scheduling-and-recovery). It does not retain plan text or raw command logs. Keep credentials out of the editor.

## Development

**Dashboard MCP tools**　`open_agydex` opens the panel, `agydex_stats` reads data, `agydex_settings` saves preferences, `agydex_switch` toggles project permissions, `agydex_alias` edits conversation aliases and `agydex_update` checks for and installs updates. These tools are app-only. The model delegates tasks through `codex_exec` and first calls `codex_card` on hosts with card support.

```powershell
git clone https://github.com/X-INside/AgyDex.git
Set-Location AgyDex
npm.cmd ci --ignore-scripts
npm.cmd run package
npm.cmd test
```

Run `npm.cmd run package` to generate `AgyDex-Install.zip` and `AgyDex-Install.zip.sha256` in `release/v1.0.YYYYMMDDHH/`. Fresh installs and hot updates use the same pair. Publish both files under their original names with a higher version number than the previous release. Use `npm.cmd run build` to keep the current version. Tests use temporary projects and a simulated CLI.

Edit the main conversation's delegation instructions in [src/delegate-codex/SKILL.md](src/delegate-codex/SKILL.md). The build bundles the text with the verified server. [Skill sync](src/skill.mjs) reads it from the active runtime without resending it with each task. Maintain the Codex-side rules in [delegation.mjs](src/delegation.mjs) and the default tool description in [settings.mjs](src/settings.mjs).

Older updaters verify the initial copy at `skills/delegate-codex/SKILL.md` in the ZIP. Keep that copy, the launcher, hooks and MCP configuration stable. Test upgrades and rollback from the previous public ZIP before publishing.

**The optional live test consumes model quota and creates usage records.** After installation, run this from the source directory using a trusted, enabled project and an available Antigravity model. It uses `agy --no-server --print` with a process-local `--settings` grant for `mcp(agydex_agydex/codex_exec)`. Persistent permissions stay unchanged.

```powershell
node scripts/test-agy.mjs AgyDex gemini-4-neon-low
```

The test checks a single calculation against tool events, the reply, and the installed dashboard's records. With automatic effort and conversation mode, append `--suite` to run three calls in order, requesting `xhigh` in A, `max` in B, then `xhigh` when resuming A.

The script reports delegation, a correct standalone answer, and an exact response separately. Append `--strict` to fail on any extra text. There are no automatic retries.

The [MCP server](src/server.mjs) connects the [Antigravity hook](hooks.json), [project matching](src/projects.mjs), and [CLI runner](src/run.mjs). The [dashboard](ui/) is bundled alongside the server by [build.mjs](build.mjs). After editing the source, rebuild before running [tests](test/) because the integration tests load the compiled server. Use the [hot update script](scripts/hot-update.ps1) for compatible local upgrades.

## License

[MIT](LICENSE). The build collects bundled dependency notices in `dist/THIRD-PARTY.txt`. Include that file and `LICENSE` when redistributing the plugin.
