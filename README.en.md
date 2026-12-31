<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">AgyDex</h1>

<p align="center">
  Delegate tasks from Antigravity through your local Codex CLI.
</p>

<p align="center">
  <a href="https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip">Download AgyDex-Install.zip</a> · <a href="#update-while-tasks-are-running">Update an existing installation</a> · English · <a href="README.md">简体中文</a> · <a href="LICENSE">MIT</a>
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

You need Antigravity with plugin support, Node.js 22+ on `PATH`, and a signed-in Codex CLI. The default is `gpt-6.3-astra` with `xhigh` and `max`. Choose a model and level available to your account in 运行策略. The dashboard is in Chinese.

### First installation

Download [AgyDex-Install.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip) and [its SHA-256 checksum](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip.sha256). Verify the checksum and extract the ZIP into `%USERPROFILE%\.gemini\config\plugins\`. It includes the `agydex/` directory and requires no Git or npm build. You can also run this PowerShell command from the download directory.

```powershell
Expand-Archive -LiteralPath .\AgyDex-Install.zip -DestinationPath "$HOME\.gemini\config\plugins"
```

Start Antigravity and open **AgyDex → 项目权限** to enable trusted local projects. New projects start disabled. There should be one AgyDex installation under `plugins/agydex/`. The plugin ID and MCP server name are both `agydex`.

<details>
<summary>Installation prompt for an agent</summary>

```text
Install or update AgyDex for my Windows user. Check Node.js 22+, Codex CLI, login status and existing plugins in ~/.gemini/config/plugins/.
Use the latest official release at https://github.com/X-INside/AgyDex . If only codex-bridge is installed, download AgyDex.zip and AgyDex.zip.sha256 and pass the ZIP to its installed scripts/hot-update.ps1 -Zip. Wait for automatic migration.
For an existing agydex installation use AgyDex-Install.zip and its checksum with the installed updater. Do not downgrade.
For a first install, verify the SHA-256 of AgyDex-Install.zip and extract it into ~/.gemini/config/plugins/.
Stop if the installation conflicts with another directory, a required script is missing or verification fails. Preserve preferences, permissions and history. Do not enable projects, restart the host or call a model. Confirm that the directory, plugin ID and MCP server name are agydex.
```

</details>

### Update while tasks are running

**Existing users should update in place.** Installing a second copy next to the old plugin can prevent automatic migration.

| Current installation | How to update |
| --- | --- |
| v1.0.2026123111 with an update button | Select **插件设置 → 检查更新 → 确认热更新** (Plugin settings → Check for updates → Confirm). In narrow windows open 更多 first. |
| v1.0.2026123017 with an update script | Run the one-time PowerShell block below. Future updates are available from the panel. |
| Already using `agydex` | Continue using the panel. For manual updates use `AgyDex-Install.zip` and its checksum. |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/preferences-dark.png">
    <img src="assets/preferences-light.png" width="880" alt="Plugin settings with the update button at the upper right. Sample data.">
  </picture>
</p>

**Migration**　The legacy updater selects [AgyDex.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip) and [its checksum](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256). This compatibility archive contains the full new installation. The updater verifies and tests the new backend, waits for running and queued work to finish, moves the original directory into `~/.gemini/config/plugin-backups/`, installs `agydex` and preserves the enabled state. If the destination directory or plugin configuration already exists, migration stops to avoid overwriting it.

AgyDex continues to use `~/.gemini/config/codex-bridge.json` and `~/.gemini/config/codex-bridge-state/` for CLI configuration, preferences, project permissions, history, aliases and Codex thread mappings. If you maintain external tool rules, check any references to the old name against `agydex_agydex/codex_exec`. Migration does not grant additional external tool permissions.

If Windows locks the legacy working directory, AgyDex moves its contents into the backup and retries removing the empty directory after the host releases it or on the next launch. If the old name stays visible or files remain locked, restart Antigravity and agy when idle.

<details>
<summary>One-time migration command for versions with a script only</summary>

Run this in Windows PowerShell. It downloads the v1.0.2026123112 compatibility assets for your installed script to verify. If you have an earlier version without a script, finish outstanding work, exit Antigravity, back up the old plugin outside `plugins` and follow the first installation instructions.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $update = "$HOME\.gemini\config\plugins\codex-bridge\scripts\hot-update.ps1"
    $version = '1.0.2026123112'
    $current = (& $update -Status | ConvertFrom-Json).active.version
    if (!$current) { throw 'Cannot read the active AgyDex version.' }
    if ([version]$current -ge [version]$version) { Write-Output "Already on v$current"; return }
    $url = "https://github.com/X-INside/AgyDex/releases/download/v$version"
    $dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
    foreach ($file in 'AgyDex.zip','AgyDex.zip.sha256') {
        Invoke-WebRequest -UseBasicParsing -Uri "$url/$file" -OutFile (Join-Path $dir.FullName $file)
    }
    & $update -Zip (Join-Path $dir.FullName 'AgyDex.zip')
    Write-Output 'Migration queued. AgyDex will switch folders when idle.'
}
```
</details>

**Verify migration**　Save unsaved edits and reopen AgyDex. If Antigravity caches the old name or holds a directory lock, restart it when idle. The migration status is in `~/.gemini/config/codex-bridge-state/agydex-migration.json`. For manual recovery, wait for outstanding work to finish and uncomment the desired line. Use `-Rollback` for a regular backend rollback under the same launcher, or `-RestoreLegacy` to restore the installation from before the rename.

```powershell
$update = "$HOME\.gemini\config\plugins\agydex\scripts\hot-update.ps1"
& $update -Status
# & $update -Zip .\AgyDex-Install.zip
# & $update -Rollback
# & $update -RestoreLegacy
```

Updates run on request. AgyDex checks official [GitHub Releases](https://github.com/X-INside/AgyDex/releases/latest) without sending project, conversation or usage data. Confirm within 10 minutes. The updater checks SHA-256, launcher compatibility, tools and UI resources before switching. Use only trusted releases.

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

Cards open to **进展** (Progress). User-facing updates from Codex appear between counts of commands and edited files. Running commands show elapsed time. Scroll up to pause following the feed, then choose **最新进展** to return to the bottom. **时间线** (Timeline) shows individual durations and exit codes. **结果** (Result) and **Prompt** let you inspect or copy the reply and the original instruction. A progress bar appears only when Codex reports plan steps.

**Checking a thread** · The card shows the local CLI process state separately from the age of the last CLI event. During quiet periods the server checks the child about every five seconds without resetting the event clock. After 15 seconds without a fresh check, process status becomes uncertain. A live process can still be waiting on a blocked command or remote service. Each card uses the inactivity threshold in effect at launch, three minutes by default. You can disable the warning. Custom commands without an event stream have limited status information.

**What appears in the feed** · AgyDex accepts only user-facing messages explicitly marked `commentary`. Codex can say “I'm using Wolfram to check the calculation.” Tool-generated progress, arguments, logs, return values and private reasoning stay out of the feed. AgyDex never generates missing updates. For long jobs, consider asking Codex to give a short public update at the start, at milestones and before a long wait. Keep sensitive information out of updates.

Antigravity sets the inline frame width. In our desktop test on version 2.43.1 it measured 300 CSS pixels. The card fills the frame and keeps the title, status or step count, and timer on one line at that width. Expand the row for the complete title and model information.

The main model sends a title and the complete prompt to `codex_card`, then passes its one-time `card` reference to [`codex_exec`](src/server.mjs). Antigravity runs the latter in the background. Each invocation returns its own answer even if you collapse the view or switch conversations. Parallel tasks use separate cards and require no wait tool.

**Privacy and upgrades** · Anyone with access to the conversation can inspect the prompt in the card's tool input. AgyDex keeps pending prompts in memory until claimed or until the five-minute reservation expires. A card's in-memory feed holds up to 64 recent entries and 24,000 characters in total. Long paragraphs are truncated. Reopening a card more than five minutes after completion or after a service restart restores only historical metrics. Usage records omit prompts, commentary, command text and final replies. If the host caches old tool definitions, start a new conversation to refresh them. Older tasks keep their existing history.

Clients without MCP Apps, including the agy CLI, continue to call `codex_exec` in one step using arguments like these.

```json
{
  "prompt": "Compare the two evaluation reports in results/. Explain which metrics changed and point to the supporting files. Leave all files unchanged.",
  "effort": "max",
  "writes": []
}
```

The plugin passes `prompt` through standard input without adding instructions or forwarding the full Antigravity chat. Each call returns the final Codex reply. Command counts and exit codes appear in the details. Actual delegations use your Codex account and can consume quota.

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
| Omitted | Reserve all project writes. Use this when the scope is uncertain. Older callers get this behavior automatically. |
| `["src/parser.mjs","test/parser.test.mjs"]` | Claim up to 32 project-relative files or directories. Equal or nested paths serialize. Disjoint writes may overlap. |
| `[]` | Declare that the task will write no files. It takes no write locks and can run alongside writers. Explicitly ask Codex to leave files unchanged in the prompt. |

`writes` only controls scheduling. AgyDex leaves CLI sandbox options unchanged, so a task declaring `[]` may still have write access. To enforce read-only access for every task using a command, add `--sandbox read-only` to that command explicitly.

The [scheduler](src/scheduler.mjs) gives priority to earlier conflicting writers and lets independent work use spare slots. The declarations coordinate jobs. Actual permissions follow the CLI sandbox. Undeclared files and changes made outside AgyDex remain unprotected. Wait for producers to finish before reading their outputs. Omit `writes` for a custom command that redirects output to a file or changes working directories.

Disconnecting MCP or cancelling a request removes the corresponding waiters, including those awaiting the effort lock. Running jobs receive a stop request. Slots and write claims stay reserved through CLI exit. AgyDex rechecks project permission before launch. Temporary tickets in the local state directory's `queue/` contain process IDs, a project folder name, timing and path hashes. They omit raw paths, prompts and replies.

Each invocation has a distinct `callId`. On the desktop, **each card automatically shows its own reply and ID** as soon as the reply arrives. You can read and copy it with the details closed, even when Antigravity groups earlier chat replies under “2 updates”. Scroll within a long reply or choose **复制** to copy the full text. Incoming replies leave the selected tab in place.

Each card retrieves its reply with its own access key. The serving process keeps replies in memory for at most 10 minutes, up to 64 replies or 8 MiB in total. Already loaded text stays visible. When reopening a card after expiration or a server restart, or if the host omits the access key, check the tool result in the original conversation.

For agy CLI, run either command from the plugin directory with the conversation UUID.

```powershell
$conversationId = 'replace with the conversation UUID'
node dist/server.cjs receipts $conversationId
node dist/server.cjs receipts $conversationId --follow
```

Each line is one JSON object with `task`, `step`, `at` and `result`. Follow mode replays existing receipts and emits each task ID once until Ctrl+C. Only this explicit command reads the requested session's local notification log. The parser supports the format observed in agy 1.6.5. Missing or truncated logs and host format changes can affect results. Output may contain sensitive replies.

**Task status** · A successful Codex exit shows as completed. An early reply shows as delivered with `cliExited` set to `false` and status `returned` until the process exits. Expand a card or history entry to see command counts and recorded exit codes. Nonzero or missing command exit codes do not change the task status. This also applies to historical records.

## What runs

In **运行策略**, choose a Codex model, effort, and session policy, then click 保存策略. Changes apply to new calls across all projects. The model menu uses the local CLI cache when available and built-in choices otherwise. Access depends on your account. If supplied, the optional `model` argument must match the saved choice. Your main conversation keeps its own Antigravity model.

AgyDex fills in the selected model and effective effort in the command template.

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --skip-git-repo-check
```

- **Reasoning** · In automatic mode, the main model requests `xhigh` or `max` and the session policy below applies. A fixed effort overrides the caller's suggestion. History still groups calls by conversation.
- **Context** · New threads skip saved Codex memories and disable Apps and Plugins by default. Resume and fork omit the new-prompt memory flags. The old default template migrates automatically. A custom `--ephemeral` flag still takes priority. Commands with a custom working directory, output file, remote endpoint or manual thread selection skip automatic reuse.
- **Local history** · Codex CLI stores resumable conversations locally. AgyDex keeps only thread mappings, read-only flags and cumulative usage in `threads/`. Choose 每次使用临时会话 in 运行策略 → Codex 上下文 for isolated calls. Existing history stays on disk. Earlier ephemeral tasks cannot be restored.
- **Long tasks** · [AgyDex](mcp_config.json) sets `agydex.timeoutSeconds` to `-1`. This disables Antigravity’s connection and tool call timeouts for this MCP server. Tasks can run past three minutes and you can still cancel them manually. Restart Antigravity only after replacing the MCP configuration during a full upgrade.
- **Permissions** · Enable only projects you trust. Codex may change files in the working tree. The default template leaves sandbox, approval, and network behavior to Codex CLI. A project switch does not grant SSH access. Noninteractive operations that require approval may fail.

| Session policy in automatic mode | Behavior |
| --- | --- |
| 按主会话 (default) | The root conversation and its children share an effort floor. Once at `max`, they stay there. A new root can use `xhigh` without a special declaration. An unidentified call uses `max` for that call alone. |
| 严格识别 | For a separate goal, start a new conversation with `独立新任务：` followed by the goal. This makes `xhigh` eligible if the [identity checks](src/context.mjs) pass. Uncertain task identity selects `max` and can also lock other conversations in the project to `max`. |
| 每次独立 | Use the requested effort for each call independently. |

Conversation mode applies when no policy is set. Upgrades preserve saved choices. Strict and conversation modes keep separate [effort histories](src/effort.mjs). Switching back restores the corresponding history. Changes update the default tool description and preserve custom descriptions.

## Dashboard

In 调用记录 (Call history), expand a conversation with 展开 and select 详情 for the thread, token count and command status of one call. The screenshot uses sample data.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/sessions-dark.png">
    <img src="assets/sessions-light.png" width="880" alt="An expanded conversation with two calls, between two collapsed conversations.">
  </picture>
</p>

| Dashboard tab | Purpose |
| --- | --- |
| 用量概览 | See running and queued tasks across projects. The task list hides when idle. Filter usage by date and project, then switch between recent calls and conversations. |
| 调用记录 | Filter by project, conversation, date and status. Expand calls to inspect the model, duration, tokens and effort. |
| 项目权限 | Enable or disable delegation for each local Antigravity project. |
| 运行策略 | Check the CLI version, path and login status. Choose the model, reasoning effort and thread policy. |
| 插件设置 | Check and install GitHub releases, preview themes, adjust reminders and edit the tool description and command template. Click 保存设置 to save preferences. |

运行环境 shows the detected CLI version. Expand CLI 路径 to see how AgyDex located the CLI and its full path. Automatic detection works for most installations. To choose among multiple installations, set `codexPath` in `~/.gemini/config/codex-bridge.json` to the absolute path of the executable. Antigravity uses the fixed MCP tool name `codex_exec` for background delegations.

In narrow windows, open 更多 to reach permissions, settings and policy. Each tab keeps its own filters. Opening 全部调用 from the overview carries the selected project and date range into the history.

**Live tasks** · Click a task name to open its call, or the arrow to inspect activity and command counts. If the conversation is unknown, the dashboard shows only that call. Incremental updates preserve collapsed groups. A progress bar appears only when the CLI emits structured plan steps with completion states. It counts finished steps in the current plan, which can change. Progress tracking leaves the prompt untouched and makes no requests to the model.

**Timeline** · Visible usage and history tabs poll for changes every second. Call numbers distinguish concurrent tasks in one conversation. Click a name to highlight the matching record. Narrow views retain task status. Expand a call for measured stages such as launch, command execution, file changes and finalization. Stages can overlap. Each record retains launch and the latest 47 stages, with an omission count. Commands with event IDs are deduplicated. Totals distinguish success, nonzero exits and unknown exit codes. Individual commands can fail even if the overall task completes.

**Time reminders** · In 插件设置, set or disable the elapsed and quiet-time thresholds independently. Defaults are 15 minutes of runtime and 3 minutes without a new CLI event. The panel shows both reminders. Task cards also show the inactivity notice. These reminders never interrupt execution. New events clear the inactivity notice. Earlier records and commands without JSON events lack stage data and exit codes. Elapsed time alone never triggers an inactivity warning.

**Conversations** · Calls from a verified root conversation share a group. Expand a card or history row to see which thread was selected and how. For resume and fork, AgyDex subtracts the previous usage snapshot from the CLI's cumulative counters. Each execution counts once, even if a record is copied. Older and unidentified calls still count toward totals.

**Caller names** · Active tasks and recent calls show the Antigravity conversation that invoked Codex. A child call shows its own name and lists the root in its details. Grouping and conversation effort still use the root. Older records with only a root ID show the root name. Set a local alias in 调用记录 to override the name, then clear and save it to restore the original.

The dashboard checks both local Antigravity indices. Without a title or alias, it follows the display convention of `agy conversations list` and uses up to 60 characters from the matching preview. This may include part of the opening message. Names update when the host sets or changes the title. Untitled and unidentified conversations have separate labels.

The tool description helps the main model decide when to delegate. AgyDex never adds it to the prompt sent to Codex CLI. The [command editor](src/settings.mjs) takes one `codex exec` command with exactly one `--model {model}` and one `--effort {effort}`. Arguments are passed directly without a shell. Changes apply to subsequent calls.

The overview uses exact counts for small values and scales larger ones by 10,000 (万) or 100 million (亿). Click the info button for exact totals and coverage, or select a bar for its interval. Input includes cached tokens. Total equals input plus output. Older records with only a total still count toward the sum. A dash means the breakdown is unavailable. Account quota covers all clients and prioritizes the weekly window. Click the top-right indicator to check the reset time or refresh the quota.

By default, AgyDex appends `--json` and reads the reply and usage directly from CLI events without creating a temporary reply file. Once a complete message marked `final_answer` is followed by a successful `turn.completed`, AgyDex returns the reply through the original `codex_exec` call. The card header stops timing at handoff. Expand the timeline to see background cleanup and total process time. Antigravity schedules delivery to the main model separately.

After the CLI exits, AgyDex updates the record. A late process failure appears on the card and in history as 收尾异常. Closing the host early can interrupt cleanup (收尾中断). The plugin cannot retract a delivered reply and never retries or sends a second result. If an older CLI omits the message phase or the event stream is damaged, AgyDex waits for exit and checks the exit code. Progress messages marked as commentary stay out of the reply.

If a custom command already sets `--json`, `-o`, or `--output-last-message`, AgyDex preserves the original standard output, adds no extra flags and waits for exit. Explicit `--json` still enables event tracking. Plain output provides status, elapsed time, and the token total when reported.

## Troubleshooting

From the **target project's root**, run this diagnostic without starting a model turn.

```powershell
$bridge = Join-Path $HOME '.gemini\config\plugins\agydex\dist\server.cjs'
node $bridge doctor .
```

| Symptom | What to check |
| --- | --- |
| Project missing or disabled | Open a local folder as an Antigravity project, refresh 项目权限, and check the exact folder. Changing the project's folders resets the switch. |
| `connection closed` after an update | Let active tasks finish, then fully exit and restart Antigravity to reconnect MCP. |
| CLI not found | Check that Antigravity can find Codex CLI. You can set `codexPath` to the absolute executable path in `~/.gemini/config/codex-bridge.json`. |
| Old tool description | Start a fresh conversation or reload the plugin to refresh cached tools. |
| Missing flag or unsupported model | Check `codex exec --help` and model access. AgyDex never retries with a weaker model. |
| Failed call or crashed process | AgyDex extracts a short reason from CLI failure events and masks common credentials. Locks recover when the owner has exited. Empty legacy locks have a 30-second grace period. |
| `agy --print` exits with 0 but no record appears | Print mode may deny MCP calls. Verify the completed tool event, actual response and matching completed record. The optional test below grants temporary permission for `codex_exec`. |

Local settings, project switches, reasoning history, and usage records live under `~/.gemini/config/codex-bridge-state/`. Usage records include call IDs, project folder names, models, Codex thread IDs, and hashed Antigravity root and child caller IDs. Manual aliases live in `session-names.json`. Host titles and short preview labels appear only in the local dashboard. They stay out of usage files and Codex prompts. AgyDex does not save prompts, plan text, answers, or raw command logs. Keep credentials out of the editor.

## Development

```powershell
git clone https://github.com/X-INside/AgyDex.git
Set-Location AgyDex
npm.cmd ci --ignore-scripts
npm.cmd run package
npm.cmd test
```

Run `npm.cmd run package` to create the installation ZIP, migration ZIP and checksums in `release/v1.0.YYYYMMDDHH/`. The packager uses local time or a later reserved version slot. It reuses the v1.0.2026123111 launcher from a local release or downloads it from GitHub and verifies the pinned hash. `npm.cmd run build` preserves the current version. Tests use temporary projects and a simulated CLI.

**The optional live test consumes model quota and creates usage records.** After installation, run this from the source directory using a trusted, enabled project and an available Antigravity model. It uses `agy --no-server --print` with a process-local `--settings` grant for `mcp(agydex_agydex/codex_exec)`. Persistent permissions stay unchanged.

```powershell
node scripts/test-agy.mjs AgyDex gemini-4-neon-low
```

The test checks a single calculation against tool events, the reply, and the installed dashboard's records. With automatic effort and conversation mode, append `--suite` to run three calls in order, requesting `xhigh` in A, `max` in B, then `xhigh` when resuming A.

The script reports delegation, a correct standalone answer, and an exact response separately. Append `--strict` to fail on any extra text. There are no automatic retries.

The [MCP server](src/server.mjs) connects the [Antigravity hook](hooks.json), [project matching](src/projects.mjs), and [CLI runner](src/run.mjs). The [dashboard](ui/) is bundled alongside the server by [build.mjs](build.mjs). After editing the source, rebuild before running [tests](test/) because the integration tests load the compiled server. Use the [hot update script](scripts/hot-update.ps1) for compatible local upgrades.

## License

[MIT](LICENSE). The build collects bundled dependency notices in `dist/THIRD-PARTY.txt`. Include that file and `LICENSE` when redistributing the plugin.
