<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">AgyDex</h1>

<p align="center">
  在 Antigravity 主会话中，通过本机 Codex CLI 委派任务。
</p>

<p align="center">
  <a href="https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip">下载 AgyDex.zip</a> · <a href="README.en.md">English</a> · 简体中文 · <a href="LICENSE">MIT</a>
</p>

**Antigravity 里的 Gemini** 擅长把模糊的想法聊清楚，讲明白不同方案的取舍，再把需求拆成可验收的任务。**Codex CLI 里的 GPT** 擅长持续推进复杂的实现工作，能跨文件改代码、跑测试、根据报错反复修正。**AgyDex** 帮你结合并放大两者的优势。

**AgyDex 是帮助 Antigravity 调用 Codex CLI 的插件。** 主会话模型通过 `codex_exec` 委派任务，AgyDex 启动本机 Codex CLI，由 GPT 执行任务，再把结果带回主会话。两边共享项目文件，对话上下文彼此独立。

AgyDex 通过默认的工具描述告诉 Gemini，遇到大规模代码实现、反复调试，或是要从海量日志里排查问题、核验结果时，可以直接把这些脏活交给 GPT。主会话可以只要求返回关键结果，避免大量中间输出撑满上下文，节省主会话额度。**把宝贵的上下文留给顶层算法设计、契约制定、对代码和结果的独立审阅，以及关键决策。**

## Windows 快速安装

需要支持插件的 Antigravity、可从 `PATH` 找到的 Node.js 22 或更高版本，以及已登录的 Codex CLI。账号需支持 `gpt-6.3-astra` 的 `xhigh` 和 `max` 推理档位。

### 方式一 · 让 Agent 安装（推荐）

把下面整段复制给能联网、能操作本机文件的 Agent 即可。首次安装和升级都适用。

```text
请在这台 Windows 电脑上为当前用户安装或升级 Antigravity 插件 AgyDex。
先检查 Node.js 22+、Codex CLI 和 codex login status。缺少依赖或需要登录时请告诉我。
从以下地址下载预构建插件和校验文件，核对 SHA-256，不匹配就停止。
https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip
https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256

确认没有正在运行的委派任务。升级前备份已有的 codex-bridge 插件目录。
将 ZIP 直接解压到 "%USERPROFILE%\.gemini\config\plugins"，包内已有 codex-bridge 目录。
保留现有设置和项目权限，不要替我开启项目或关闭当前会话。
检查 codex-bridge 下的 plugin.json 和 dist\server.cjs。若有 agy 命令，用 PowerShell 验证插件。
agy plugin validate --strict "$HOME\.gemini\config\plugins\codex-bridge"
告诉我安装路径、插件版本和检查结果。无需发起模型请求。
```

### 方式二 · 手动安装

下载 **[AgyDex.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip)** 即可，无需 Git 或 npm。GitHub 自动生成的 Source code 压缩包需要自行编译。

1. 等正在执行的委派任务结束后退出 Antigravity。如果手动修改过插件目录里的文件，请先备份。
2. 把 **AgyDex.zip** 解压到 `%USERPROFILE%\.gemini\config\plugins\`。压缩包内已有 `codex-bridge` 文件夹，升级时覆盖同名文件即可。

第 2 步也可以在下载目录打开 PowerShell，执行以下命令。

```powershell
Expand-Archive -LiteralPath .\AgyDex.zip -DestinationPath "$HOME\.gemini\config\plugins" -Force
```

### 安装后开启项目

无论使用哪种安装方式，保存当前工作后重启 Antigravity，在侧栏打开 **AgyDex → 项目权限**，开启目标项目。新项目默认关闭。关闭开关会阻止新任务，已运行的任务可以继续完成。

**从 AgyShuttle 或 Codex Bridge 升级**时请保留 `codex-bridge` 目录名。项目开关、调用设置、用量记录和工具名 `codex_exec` 都会保留。安装后请确认清单文件位于 `plugins\codex-bridge\plugin.json`。

[版本说明](https://github.com/X-INside/AgyDex/releases/latest) · [SHA-256 校验值](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256) · [从源码构建](#开发)

## 第一次委派

在已开启委派且有测试套件的项目里，可以试试这条请求。

> /delegate-codex 运行测试。如果有失败，定位第一处错误并给我最小复现命令。不要修改文件。

也可以直接用自然语言说明任务。AgyDex 向 Antigravity 主会话中选用的模型提供一个委派工具 [`codex_exec`](src/server.mjs)。下面是一次调用示例。

```json
{
  "prompt": "对比 results/ 目录下的两份评测报告，说明哪些指标发生了变化，并给出对应文件路径。",
  "effort": "max"
}
```

插件通过标准输入原样传递 `prompt`，不追加指令，也不自动转发整段 Antigravity 对话。默认只把 Codex 的最终回复带回主会话。需要特定格式时，在任务中说明即可。真实委派使用本机登录的 Codex 账号，会消耗模型额度。

## 实际执行方式

AgyDex 不限定 Antigravity 主会话使用哪个模型。可选参数 `model` 只指定 Codex CLI 调用的模型，当前固定为 `gpt-6.3-astra`。主会话模型根据任务难度选择 `xhigh` 或 `max`。插件将模型和实际生效的档位填入默认命令模板。

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --ephemeral --skip-git-repo-check
```

- **推理档位** · 同一任务升至 `max` 后不再降档。无法确认任务独立时也会使用 `max`。如果是全新的目标，可以在新对话第一条委派消息开头写「独立新任务：」，后面接具体目标。通过[身份检查](src/context.mjs)后才有机会使用 `xhigh`。仅新建对话不会重置[档位记录](src/effort.mjs)。
- **上下文** · 默认每次启动临时会话，跳过 Codex 已保存的记忆，禁用 Codex Apps 和 Plugins。Codex 自身的配置、项目指令和单独配置的 MCP 服务仍可能生效。继续之前的工作时，请提供必要的结论或文件路径。
- **长任务** · 从 v0.7.1 起，[AgyDex 的 MCP 配置](mcp_config.json)将 `bridge.timeoutSeconds` 设为 `-1`，关闭 Antigravity 对该服务的连接和单次工具调用超时。超过 3 分钟的任务可以继续运行，你仍可手动取消。升级后请重启 Antigravity，让新配置生效。
- **执行权限** · 只为可信项目开启调用。Codex 可以直接改动工作区文件，默认命令由 CLI 自身决定沙箱、审批及网络行为。项目开关不会授予 SSH 权限，非交互执行时需要人工审批的操作可能失败。

## 侧栏面板

| 页面 | 功能 |
| --- | --- |
| 用量概览 | 按日期和项目文件夹名查看插件用量。账号剩余额度和重置时间涵盖所有客户端。 |
| 调用记录 | 查看耗时、Token、请求档位与实际档位。 |
| 项目权限 | 按 Antigravity 本地项目开启或关闭委派。 |
| 调用设置 | 编辑工具描述和命令模板，应用到本机所有项目。两项可分别恢复默认。 |
| 运行策略 | 查看 CLI 版本、登录状态、模型及档位规则。 |

工具描述帮助主会话模型判断何时委派，不会附加到传给 Codex CLI 的提示词中。[命令编辑器](src/settings.mjs)接受一条 `codex exec` 命令，必须保留 `--model {model}` 和 `--effort {effort}` 各一次。参数直接传给程序，不经过 Shell。保存后，下一次任务使用新命令。

从 v0.7.2 起，面板按项目和日期统计输入、输出及总 Token，取代 Credits 估算。输入已包含缓存部分，总量按输入加输出计算。只有总数的旧记录仍计入合计，缺少的明细显示为「—」。账号额度优先显示每周剩余量，涵盖所有客户端。

默认执行时，AgyDex 追加 `--json -o <临时文件>`，从 CLI 事件流读取用量，从临时文件读取最终回复，随后清理文件。自定义命令若已指定 `--json`、`-o` 或 `--output-last-message`，插件保留原始标准输出，不重复追加参数。此时仅在 CLI 报告总数时记录总量。

## 常见问题

在**目标项目根目录**执行以下诊断命令。诊断不会启动模型推理。

```powershell
$bridge = Join-Path $HOME '.gemini\config\plugins\codex-bridge\dist\server.cjs'
node $bridge doctor .
```

| 现象 | 排查方法 |
| --- | --- |
| 找不到项目或开关关闭 | 在 Antigravity 中打开本地项目，刷新「项目权限」并核对路径。更换项目目录后开关会重置。 |
| 升级后出现 `connection closed` | 等正在运行的任务结束，完全退出并重新启动 Antigravity，以重建 MCP 连接。 |
| 找不到 Codex CLI | 检查 Antigravity 能否找到 Codex CLI。也可在 `~/.gemini/config/codex-bridge.json` 中将 `codexPath` 设为可执行文件的绝对路径。 |
| 对话仍显示旧工具描述 | 新建对话或重新加载插件，刷新宿主缓存。 |
| CLI 缺少参数或账号不支持模型 | 运行 `codex exec --help` 并核对模型访问权限。插件不会自动换用较弱的模型重试。 |

设置、项目开关、档位历史和用量记录保存在 `~/.gemini/config/codex-bridge-state/`。用量记录包含项目文件夹名和 Codex 线程标识，不保存提示词、回答或原始命令日志。请勿在编辑器中填写密钥。

## 开发

```powershell
git clone https://github.com/X-INside/AgyDex.git
Set-Location AgyDex
npm.cmd ci --ignore-scripts
npm.cmd run package
npm.cmd test
```

`npm.cmd run package` 会构建 `dist/`，再用 Windows PowerShell 生成 `release/AgyDex.zip` 和校验文件。按上面的安装步骤解压即可。测试使用临时项目和模拟 CLI，不发起付费模型请求。

[MCP 服务](src/server.mjs)连接 [Antigravity 钩子](hooks.json)、[项目识别](src/projects.mjs)和 [CLI 执行器](src/run.mjs)。[构建脚本](build.mjs)会一起打包服务端与[侧栏页面](ui/)。[集成测试](test/)直接加载编译后的服务，因此改完源码需先构建再测试。更新本机插件时，重新执行安装步骤即可。

## 许可证

项目使用 [MIT 许可证](LICENSE)。构建时会生成第三方依赖声明 `dist/THIRD-PARTY.txt`。分发安装包时请一并保留该文件和 `LICENSE`。
