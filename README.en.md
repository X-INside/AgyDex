<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">AgyDex</h1>

<p align="center">
  Delegate tasks from Antigravity through your local Codex CLI.
</p>

<p align="center">
  <a href="https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip">Download AgyDex.zip</a> · English · <a href="README.md">简体中文</a> · <a href="LICENSE">MIT</a>
</p>

**Gemini in Antigravity** is good at talking through a rough idea, explaining trade-offs, and turning requirements into tasks with clear acceptance criteria. **GPT in Codex CLI** excels at sustained implementation work, editing across files, running tests, and fixing failures as they surface. **AgyDex** brings those strengths together.

**AgyDex is a plugin that lets Antigravity call Codex CLI.** When the main model delegates a task through `codex_exec`, AgyDex launches your local Codex CLI to run the task with GPT and brings the result back to the main conversation. The two sessions share project files and keep separate conversation histories.

The default tool description tells Gemini when to hand the heavy lifting to GPT, from large implementation tasks and repeated debugging to tracking down failures and verifying results in noisy logs. Asking for only the key findings saves quota and keeps intermediate output from filling the main context window. **Keep that context for high-level algorithm design, defining contracts, independently reviewing code and results, and making key decisions.**

## Install on Windows

You need Antigravity with plugin support, Node.js 22+ on `PATH`, and a signed-in Codex CLI with access to `gpt-6.3-astra` at `xhigh` and `max`. The dashboard is in Chinese.

### Option 1 · Ask an agent to install AgyDex (recommended)

Copy the entire block into an agent that can download files and work on your computer. It covers both new installations and upgrades.

```text
Install or update the AgyDex plugin for Antigravity for my Windows user account.
Check Node.js 22+, Codex CLI, and codex login status. Tell me if a dependency or login is missing.
Download the prebuilt plugin and its checksum from these URLs. Verify SHA-256 and stop if it differs.
https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip
https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256

Check that no delegated task is running. Back up any existing codex-bridge plugin folder before updating.
Extract the ZIP into "%USERPROFILE%\.gemini\config\plugins". It already contains the codex-bridge folder.
Keep my settings and permissions. Do not enable projects or close my current session.
Check plugin.json and dist\server.cjs under codex-bridge. If agy is available, validate in PowerShell.
agy plugin validate --strict "$HOME\.gemini\config\plugins\codex-bridge"
Report the install path, version, and checks. Do not run a model request to test the plugin.
```

### Option 2 · Install manually

Download **[AgyDex.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip)**. No Git or npm build is needed. GitHub's automatic source archives require a build.

1. Finish any active delegations and exit Antigravity. Back up any hand-edited files inside the plugin folder.
2. Extract **AgyDex.zip** into `%USERPROFILE%\.gemini\config\plugins\`. The archive already contains the `codex-bridge` folder. Allow file replacement when updating.

If you prefer PowerShell, run this command from the folder containing the downloaded ZIP for step 2.

```powershell
Expand-Archive -LiteralPath .\AgyDex.zip -DestinationPath "$HOME\.gemini\config\plugins" -Force
```

### Enable a project after installation

After either method, save your work and restart Antigravity. Open **AgyDex → 项目权限** in the sidebar and enable the desired local project. New projects start disabled. Turning a project off blocks new calls and leaves running tasks alone.

**Upgrading from AgyShuttle or Codex Bridge?** Keep the folder name `codex-bridge`. Your project switches, settings, usage history, and the `codex_exec` tool name carry over. Check that the manifest is at `plugins\codex-bridge\plugin.json`.

[Release notes](https://github.com/X-INside/AgyDex/releases/latest) · [SHA-256 checksum](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256) · [Build from source](#development)

## Try it

In an enabled project with a test suite, try this request.

> /delegate-codex Run the test suite. If anything fails, isolate the first failure and give me the smallest reproduction command. Leave the files unchanged.

You can also describe the task in plain language. AgyDex exposes one delegation tool, [`codex_exec`](src/server.mjs), to the model selected in Antigravity. A call looks like this.

```json
{
  "prompt": "Compare the two evaluation reports in results/. Explain which metrics changed and point to the supporting files.",
  "effort": "max"
}
```

The plugin passes `prompt` through standard input without adding instructions or forwarding the full Antigravity chat. By default, only the final Codex reply goes back to the main conversation. The caller controls the response format. Actual delegations use your Codex account and can consume quota.

## What runs

AgyDex leaves the choice of model in Antigravity up to you. The optional `model` argument applies only to the model invoked by Codex CLI and is currently fixed to `gpt-6.3-astra`. The main model requests `xhigh` or `max` based on task difficulty. AgyDex fills in the model and effective effort in the command template.

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --ephemeral --skip-git-repo-check
```

- **Reasoning** · Once a task reaches `max`, follow-ups stay there. Uncertain task identity also selects `max`. For a genuinely separate goal, start a new conversation with the literal prefix `独立新任务：` followed by the goal. This makes `xhigh` eligible if the [identity checks](src/context.mjs) pass. A new chat alone does not reset the [effort history](src/effort.mjs).
- **Context** · Each default invocation starts an ephemeral session, skips saved Codex memories, and disables Codex Apps and Plugins. Codex can still load its own configuration, workspace instructions, and independently configured MCP servers. Include relevant details or file paths for follow-ups.
- **Long tasks** · Starting in v0.7.1, [AgyDex](mcp_config.json) sets `bridge.timeoutSeconds` to `-1`. This disables Antigravity’s connection and tool call timeouts for this MCP server. Tasks can run past three minutes and you can still cancel them manually. Restart Antigravity after upgrading to load the new configuration.
- **Permissions** · Enable only projects you trust. Codex may change files in the working tree. The default template leaves sandbox, approval, and network behavior to Codex CLI. A project switch does not grant SSH access. Noninteractive operations that require approval may fail.

## Dashboard

| Sidebar tab | Purpose |
| --- | --- |
| 用量概览 | Filter plugin usage by date and project folder name. Account quota and reset times cover all clients. |
| 调用记录 | Inspect individual calls, duration, reported tokens, and requested versus effective effort. |
| 项目权限 | Enable or disable delegation for each local Antigravity project. |
| 调用设置 | Edit the tool description and command template for all projects. Restore either default independently. |
| 运行策略 | Check CLI version, login status, model, and reasoning rules. |

The tool description helps the main model decide when to delegate. AgyDex never adds it to the prompt sent to Codex CLI. The [command editor](src/settings.mjs) takes one `codex exec` command with exactly one `--model {model}` and one `--effort {effort}`. Arguments are passed directly without a shell. Changes apply to subsequent calls.

Starting in v0.7.2, the dashboard replaces estimated credits with input, output, and total tokens by project and date. Input includes cached tokens. Total equals input plus output. Older records with only a total still count toward the sum. A dash means the breakdown is unavailable. Account quota covers all clients and prioritizes the weekly window.

By default, AgyDex appends `--json -o <temp file>`, reads usage from CLI events, and retrieves the final reply from the temporary file before removing it. If a custom command already sets `--json`, `-o`, or `--output-last-message`, AgyDex preserves the original standard output and adds no extra flags. In that case it records only the total when the CLI reports one.

## Troubleshooting

From the **target project's root**, run this diagnostic without starting a model turn.

```powershell
$bridge = Join-Path $HOME '.gemini\config\plugins\codex-bridge\dist\server.cjs'
node $bridge doctor .
```

| Symptom | What to check |
| --- | --- |
| Project missing or disabled | Open a local folder as an Antigravity project, refresh 项目权限, and check the exact folder. Changing the project's folders resets the switch. |
| `connection closed` after an update | Let active tasks finish, then fully exit and restart Antigravity to reconnect MCP. |
| CLI not found | Check that Antigravity can find Codex CLI. You can set `codexPath` to the absolute executable path in `~/.gemini/config/codex-bridge.json`. |
| Old tool description | Start a fresh conversation or reload the plugin to refresh cached tools. |
| Missing flag or unsupported model | Check `codex exec --help` and model access. AgyDex never retries with a weaker model. |

Local settings, project switches, reasoning history, and usage records live under `~/.gemini/config/codex-bridge-state/`. Usage records include project folder names and Codex thread IDs. They omit prompts, answers, and raw command logs. Keep credentials out of the editor.

## Development

```powershell
git clone https://github.com/X-INside/AgyDex.git
Set-Location AgyDex
npm.cmd ci --ignore-scripts
npm.cmd run package
npm.cmd test
```

`npm.cmd run package` builds `dist/` and uses Windows PowerShell to create `release/AgyDex.zip` and its checksum. Install that ZIP as above. Tests use temporary projects and a simulated CLI without paid model calls.

The [MCP server](src/server.mjs) connects the [Antigravity hook](hooks.json), [project matching](src/projects.mjs), and [CLI runner](src/run.mjs). The [dashboard](ui/) is bundled alongside the server by [build.mjs](build.mjs). After editing the source, rebuild before running [tests](test/) because the integration tests load the compiled server. Repeat the installation step to update the local plugin.

## License

[MIT](LICENSE). The build collects bundled dependency notices in `dist/THIRD-PARTY.txt`. Include that file and `LICENSE` when redistributing the plugin.
