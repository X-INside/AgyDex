<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">AgyShuttle</h1>

<p align="center">
  在 Antigravity 中把任务交给本机 Codex CLI，在独立上下文中执行，再把结果带回主会话。
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文 · <a href="LICENSE">MIT</a>
</p>

一次测试失败可能产生上万行日志，主会话真正需要的往往只有第一处错误、根因和复现命令。AgyShuttle 让 Antigravity 把排查过程交给 Codex，再拿着结果做判断。

两个模型**各自维护对话上下文，共用同一份项目文件**。主会话可以专注于算法设计、任务约定、独立审阅和关键决策，把大规模代码实现、数据处理、训练和评测交给 Codex。具体怎么做、返回什么，由调用方决定。

## 从源码安装

以下步骤适用于 Windows PowerShell。请先准备支持插件的 Antigravity、Git、Node.js 22 或更高版本、npm，以及已登录的 Codex CLI。当前版本需要账号能使用 `gpt-6.3-astra` 及其 `xhigh`、`max` 推理档位。

### 1. 构建并测试

```powershell
git clone https://github.com/X-INside/AgyShuttle.git
Set-Location AgyShuttle
npm.cmd ci --ignore-scripts
npm.cmd run build
npm.cmd test
```

构建会生成 `dist/`。自动化测试使用临时项目和模拟 CLI，不会发起付费模型请求。

### 2. 安装到 Antigravity

构建成功后，在仓库根目录执行以下命令。更新时会覆盖同名插件文件，如果手动修改过安装目录，请先备份。

```powershell
$plugin = Join-Path $HOME '.gemini\config\plugins\codex-bridge'
New-Item -ItemType Directory -Path $plugin -Force | Out-Null
$files = 'assets','dist','skills','hooks.json','mcp_config.json','plugin.json','LICENSE','README.md','README.zh-CN.md'
Copy-Item -LiteralPath $files -Destination $plugin -Recurse -Force
```

AgyShuttle 沿用原 **Codex Bridge** 的插件标识 `codex-bridge`。老用户可以直接更新，项目开关、调用设置和用量记录都会保留。

### 3. 开启项目

在 Antigravity 左栏打开 **AgyShuttle → 项目权限**，找到目标项目，打开「允许调用 Codex CLI」。如果侧栏没有出现入口，请重新加载插件或重启 Antigravity。新项目默认关闭。关掉开关后会阻止新任务，已经运行的任务可以继续完成。

## 第一次委派

在已开启的 AgyShuttle 项目对话里，可以试试这条请求。

> /delegate-codex 运行测试。如果有失败，定位第一处错误并给我最小复现命令。不要修改文件。

也可以直接用自然语言说明任务。插件只向 Antigravity 模型提供一个委派工具 [`codex_exec`](src/server.mjs)。下面是一次调用示例。

```json
{
  "prompt": "对比 results/ 目录下的两份评测报告，说明哪些指标发生了变化，并给出对应文件路径。",
  "effort": "max"
}
```

插件通过标准输入原样传递 `prompt`，不追加指令，也不自动转发整段 Antigravity 对话。成功时直接返回 CLI 的标准输出。需要特定格式时，在任务中说明即可。真实委派使用本机登录的 Codex 账号，会消耗模型额度。

## 实际执行方式

可选的 `model` 参数固定为 `gpt-6.3-astra`。调用方根据任务难度选择 `xhigh` 或 `max`。插件将模型和实际生效的档位填入默认命令模板。

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --ephemeral --skip-git-repo-check
```

- **推理档位** · 同一任务升至 `max` 后不再降档。无法确认任务独立时也会使用 `max`。如果是全新的目标，可以在新对话第一条委派消息开头写「独立新任务：」，后面接具体目标。通过[身份检查](src/context.mjs)后才有机会使用 `xhigh`。仅新建对话不会重置[档位记录](src/effort.mjs)。
- **上下文** · 默认每次启动临时会话，跳过 Codex 已保存的记忆，禁用 Codex Apps 和 Plugins。Codex 自身的配置、项目指令和单独配置的 MCP 服务仍可能生效。继续之前的工作时，请提供必要的结论或文件路径。
- **执行权限** · 只为可信项目开启调用。Codex 可以直接改动工作区文件，默认命令由 CLI 自身决定沙箱、审批及网络行为。项目开关不会授予 SSH 权限，非交互执行时需要人工审批的操作可能失败。

## 侧栏面板

| 页面 | 功能 |
| --- | --- |
| 用量概览 | 按日期和项目文件夹名查看插件用量。账号剩余额度和重置时间涵盖所有客户端。 |
| 调用记录 | 查看耗时、Token、请求档位与实际档位。 |
| 项目权限 | 按 Antigravity 本地项目开启或关闭委派。 |
| 调用设置 | 编辑工具描述和命令模板，应用到本机所有项目。两项可分别恢复默认。 |
| 运行策略 | 查看 CLI 版本、登录状态、模型及档位规则。 |

工具描述供 Antigravity 判断何时委派，不会附加到 Codex 提示词中。[命令编辑器](src/settings.mjs)接受一条 `codex exec` 命令，必须保留 `--model {model}` 和 `--effort {effort}` 各一次。参数直接传给程序，不经过 Shell。保存后，下一次任务使用新命令。

Credits 来自 Codex 对相应线程的估算。临时会话有时拿不到明细，此时显示「—」。插件不会根据账号额度的变化推算某次调用的费用。

## 常见问题

在**目标项目根目录**执行以下诊断命令。诊断不会启动模型推理。

```powershell
$bridge = Join-Path $HOME '.gemini\config\plugins\codex-bridge\dist\server.cjs'
node $bridge doctor .
```

| 现象 | 排查方法 |
| --- | --- |
| 找不到项目或开关关闭 | 在 Antigravity 中打开本地项目，刷新「项目权限」并核对路径。更换项目目录后开关会重置。 |
| 找不到 Codex CLI | 检查 Antigravity 能否找到 Codex。也可在 `~/.gemini/config/codex-bridge.json` 中将 `codexPath` 设为可执行文件的绝对路径。 |
| 对话仍显示旧工具描述 | 新建对话或重新加载插件，刷新宿主缓存。 |
| CLI 缺少参数或账号不支持模型 | 运行 `codex exec --help` 并核对模型访问权限。插件不会自动换用较弱的模型重试。 |

设置、项目开关、档位历史和用量记录保存在 `~/.gemini/config/codex-bridge-state/`。用量记录包含项目文件夹名和 Codex 线程标识，不保存提示词、回答或原始命令日志。请勿在编辑器中填写密钥。

## 开发

[MCP 服务](src/server.mjs)连接 [Antigravity 钩子](hooks.json)、[项目识别](src/projects.mjs)和 [CLI 执行器](src/run.mjs)。[构建脚本](build.mjs)会一起打包服务端与[侧栏页面](ui/)。[集成测试](test/)直接加载编译后的服务，因此改完源码需先构建再测试。更新本机插件时，重新执行安装步骤即可。

## 许可证

项目使用 [MIT 许可证](LICENSE)。构建时会生成第三方依赖声明 `dist/THIRD-PARTY.txt`。分发安装包时请一并保留该文件和 `LICENSE`。
