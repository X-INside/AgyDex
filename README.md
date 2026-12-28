<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">AgyDex</h1>

<p align="center">
  Delegate work from Antigravity to your local Codex CLI in a separate context.
</p>

<p align="center">
  <a href="https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip">Download AgyDex.zip</a> · English · <a href="README.zh-CN.md">简体中文</a> · <a href="LICENSE">MIT</a>
</p>

When a failing test produces 10,000 lines of logs, your main conversation may only need the first failure, its cause, and a way to reproduce it. AgyDex lets Antigravity send that investigation to Codex and bring the answer back.

Antigravity decides what to delegate and what to ask for in return. Codex works in the local project directory. The two agents have **separate conversations and a shared working tree**. You can keep design decisions and independent review in the main conversation while delegating implementation, data processing, training runs, or evaluation.

## Install on Windows

Use the **[prebuilt AgyDex.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip)** for a first install or an upgrade. The automatic GitHub source archives require a build.

You need Antigravity with plugin support, Node.js 22+ on `PATH`, and a signed-in Codex CLI with access to `gpt-6.3-astra` at `xhigh` and `max`. The dashboard is in Chinese.

1. Finish any active delegations and exit Antigravity. Back up any hand-edited files inside the plugin folder.
2. Extract **AgyDex.zip** into `%USERPROFILE%\.gemini\config\plugins\`. The archive already contains the `codex-bridge` folder. Allow file replacement when updating.
3. Start Antigravity. Open **AgyDex → 项目权限** in the sidebar and enable the desired local project. New projects start disabled. Turning a project off blocks new calls and leaves running tasks alone.

If you prefer PowerShell, run this command from the folder containing the downloaded ZIP for step 2.

```powershell
Expand-Archive -LiteralPath .\AgyDex.zip -DestinationPath "$HOME\.gemini\config\plugins" -Force
```

**Upgrading from AgyShuttle or Codex Bridge?** Keep the folder name `codex-bridge`. Your project switches, settings, usage history, and the `codex_exec` tool name carry over. Check that the manifest is at `plugins\codex-bridge\plugin.json`.

[Release notes](https://github.com/X-INside/AgyDex/releases/latest) · [SHA-256 checksum](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256) · [Build from source](#development)

## Try it

In an enabled project with a test suite, try this request.

> /delegate-codex Run the test suite. If anything fails, isolate the first failure and give me the smallest reproduction command. Leave the files unchanged.

You can also ask Antigravity in natural language. Its only model-facing tool from this plugin is [`codex_exec`](src/server.mjs). A call looks like this.

```json
{
  "prompt": "Compare the two evaluation reports in results/. Explain which metrics changed and point to the supporting files.",
  "effort": "max"
}
```

The plugin passes `prompt` through standard input without adding instructions or forwarding the full Antigravity chat. On success it returns the CLI's standard output. The caller controls the response format. Actual delegations use your Codex account and can consume quota.

## What runs

The optional `model` argument is fixed to `gpt-6.3-astra`. The caller chooses `xhigh` or `max`. AgyDex fills in both values in the default command template.

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --ephemeral --skip-git-repo-check
```

- **Reasoning** · Once a task reaches `max`, follow-ups stay there. Uncertain task identity also selects `max`. For a genuinely separate goal, start a new conversation with the literal prefix `独立新任务：` followed by the goal. This makes `xhigh` eligible if the [identity checks](src/context.mjs) pass. A new chat alone does not reset the [effort history](src/effort.mjs).
- **Context** · Each default invocation starts an ephemeral session, skips saved Codex memories, and disables Codex Apps and Plugins. Codex can still load its own configuration, workspace instructions, and independently configured MCP servers. Include relevant details or file paths for follow-ups.
- **Permissions** · Enable only projects you trust. Codex may change files in the working tree. The default template leaves sandbox, approval, and network behavior to Codex CLI. A project switch does not grant SSH access. Noninteractive operations that require approval may fail.

## Dashboard

| Sidebar tab | Purpose |
| --- | --- |
| 用量概览 | Filter plugin usage by date and project folder name. Account quota and reset times cover all clients. |
| 调用记录 | Inspect individual calls, duration, reported tokens, and requested versus effective effort. |
| 项目权限 | Enable or disable delegation for each local Antigravity project. |
| 调用设置 | Edit the tool description and command template for all projects. Restore either default independently. |
| 运行策略 | Check CLI version, login status, model, and reasoning rules. |

The tool description guides Antigravity. It is never prepended to the Codex prompt. The [command editor](src/settings.mjs) takes one `codex exec` command with exactly one `--model {model}` and one `--effort {effort}`. Arguments are passed directly without a shell. Changes apply to subsequent calls.

Credits are estimates for matching Codex threads. A dash means no estimate was available, which can happen for ephemeral sessions. The plugin does not infer its own cost from changes in account quota.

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
| CLI not found | Check that Antigravity can find Codex. You can set `codexPath` to the absolute executable path in `~/.gemini/config/codex-bridge.json`. |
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
