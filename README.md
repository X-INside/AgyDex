<p align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">AgyDex</h1>

<p align="center">
  在 Antigravity 主会话中，通过本机 Codex CLI 委派任务。
</p>

<p align="center">
  <a href="https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip">下载 AgyDex-Install.zip</a> · <a href="#不中断任务的热更新">已有用户热更新</a> · <a href="README.en.md">English</a> · 简体中文 · <a href="LICENSE">MIT</a>
</p>

**Antigravity 里的 Gemini** 擅长把模糊的想法聊清楚，讲明白不同方案的取舍，再把需求拆成可验收的任务。**Codex CLI 里的 GPT** 擅长持续推进复杂的实现工作，能跨文件改代码、跑测试、根据报错反复修正。**AgyDex** 帮你结合并放大两者的优势。

**AgyDex 是帮助 Antigravity 调用 Codex CLI 的插件。** 主会话模型通过 `codex_exec` 委派任务，AgyDex 启动本机 Codex CLI，由 GPT 执行任务，再把结果带回主会话。两边共享项目文件，对话上下文彼此独立。

**原生异步协作。** AgyDex 借鉴了 Antigravity 原生 [Swarm](https://antigravity.google/docs/swarm/) 的协作模式，直接复用 Antigravity 的[后台任务](https://antigravity.google/docs/mcp/)与自动唤醒机制。Gemini 可以同时调度多个 Codex CLI 任务，继续与你交流或处理其他工作。每个任务完成后，结果自动回传主会话，无需阻塞等待或主动轮询，也无需开启 Swarm。

AgyDex 通过默认的工具描述告诉 Gemini，遇到大规模代码实现、反复调试，或是要从海量日志里排查问题、核验结果时，可以直接把这些脏活交给 GPT。主会话可以只要求返回关键结果，避免大量中间输出撑满上下文，节省主会话额度。**把宝贵的上下文留给顶层算法设计、契约制定、对代码和结果的独立审阅，以及关键决策。**

**同一会话，连续委派。** 在同一项目和可识别的 Antigravity 主会话里，Codex 默认续接主线程。并行任务按需使用其他线程，主线程空闲后优先回到主线程。你可以在[调用记录](#侧栏面板)中查看每次调用的线程和 Token 用量。

## 会话里的异步任务

两项 Codex 任务在后台并行执行时，你可以继续和 Gemini 讨论验收标准。

### 展开任务卡片

后启动的支付排查先完成了，下单修复仍在运行。展开两张卡片，就能同时查看下单修复的「进展」和支付排查的「结果」，再和 Gemini 讨论下一步。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/tasks-reply-dark.png">
    <img src="assets/tasks-reply-light.png" width="620" alt="Antigravity 会话示例。两张卡片都已展开，上方显示下单修复的命令和进展，下方显示支付超时排查结果，Gemini 在卡片下方回答追问。">
  </picture>
</p>

<p align="center"><sub>会话布局按 Antigravity 桌面端重现。对话来自 agy 中的 Gemini Neon (Low)，AgyDex 卡片使用示例数据。</sub></p>

[查看收起的任务卡片](#收起任务卡片) · [查看 Codex 实时进展截图](#codex-的实时进展)

## Windows 快速安装

需要支持插件的 Antigravity、可从 `PATH` 找到的 Node.js 22 或更高版本，以及已登录的 Codex CLI。默认使用 `gpt-6.3-astra` 的 `xhigh` 和 `max` 档位，可在「运行策略」选择账号支持的其他模型或档位。

### 首次安装

下载 [AgyDex-Install.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip) 和 [SHA-256 校验文件](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex-Install.zip.sha256)。核对校验值后，将安装包解压至 `%USERPROFILE%\.gemini\config\plugins\`。包内已包含 `agydex/`，无需 Git 或 npm。也可在下载目录运行下面的 PowerShell 命令。

```powershell
Expand-Archive -LiteralPath .\AgyDex-Install.zip -DestinationPath "$HOME\.gemini\config\plugins"
```

启动 Antigravity，打开 **AgyDex → 项目权限**，只开启需要委派的本地项目。新项目默认关闭。安装后应只有一个 AgyDex 插件，目录为 `plugins/agydex/`，插件 ID 和 MCP 服务名都是 `agydex`。

<details>
<summary>复制给 Agent 的安装指令</summary>

```text
请为当前 Windows 用户安装或更新 AgyDex。先检查 Node.js 22+、Codex CLI 和登录状态，以及 ~/.gemini/config/plugins/ 下已有的插件。
如果只有 codex-bridge 且带 scripts/hot-update.ps1，请下载官方最新 Release 的 AgyDex.zip 和 AgyDex.zip.sha256，用已安装脚本的 -Zip 参数热更新，等待自动迁移。
如果已有 agydex，使用 AgyDex-Install.zip 和 AgyDex-Install.zip.sha256 热更新。不要降级。
首次安装时也使用 AgyDex-Install.zip，核对 SHA-256 后解压到 ~/.gemini/config/plugins/。
仓库为 https://github.com/X-INside/AgyDex 。遇到目录冲突、缺少更新脚本或校验失败请停止并说明。
保留项目授权、设置和历史。不要自动开启项目、重启宿主或发起模型请求。最后确认目录、插件 ID 和 MCP 服务名均为 agydex。
```

</details>

### 不中断任务的热更新

**已经安装 AgyDex 的用户请直接更新，勿在旧目录旁解压第二份插件。** 插件会自动选择对应的发布包。

| 当前安装 | 操作 |
| --- | --- |
| v1.0.2026123111，有「检查更新」 | 打开 **插件设置 → 检查更新 → 确认热更新**，即可自动迁移。窄窗口先点「更多」。 |
| v1.0.2026123017，有热更新脚本 | 使用下方 PowerShell 命令完成一次迁移，以后在面板里更新。 |
| 已迁移到 `agydex` | 继续从面板更新。手动更新时使用 `AgyDex-Install.zip` 和同名校验文件。 |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/preferences-dark.png">
    <img src="assets/preferences-light.png" width="880" alt="插件设置示例，右上角是检查更新按钮。">
  </picture>
</p>

**迁移过程**　旧版更新器会下载 [AgyDex.zip](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip) 和 [校验文件](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256)。它们专供旧版使用，内含完整新版。插件校验文件并试启动新版，等执行中和排队的委派全部完成后，将原目录移到 `~/.gemini/config/plugin-backups/`，安装 `agydex` 并保留原启用状态。目标目录或配置已存在时停止迁移，避免覆盖。

原有 CLI 配置 `~/.gemini/config/codex-bridge.json` 和数据目录 `~/.gemini/config/codex-bridge-state/` 继续使用。调用设置、项目授权、历史、别名和 Codex 线程映射无需导入。手写的外部工具规则若引用旧名称，请核对 `agydex_agydex/codex_exec`，插件不会擅自放宽外部授权。

<details>
<summary>旧版只有脚本时，点此展开一次性升级命令</summary>

在 Windows PowerShell 运行。脚本下载 v1.0.2026123112 的两个旧版兼容附件，并由已安装的脚本校验。缺少热更新脚本的更早版本需要等任务结束后退出宿主，将旧插件目录备份到 `plugins` 之外，再按首次安装步骤操作。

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

**确认迁移**　保存面板中尚未提交的编辑，重新打开 AgyDex。如果 Windows 正占用旧目录，插件会逐项移走旧文件并备份，留下的空目录会在解除占用后或下次启动时尝试清理。如果宿主仍缓存旧名称或持续占用文件，请在空闲时退出并重新启动 Antigravity 和 agy。迁移进度可查看 `~/.gemini/config/codex-bridge-state/agydex-migration.json`。如需手动操作，在任务结束后按需取消下列对应行的注释。`-Rollback` 用于同一入口下的常规版本回滚，`-RestoreLegacy` 用于恢复本次迁移前的旧插件和启用状态。

```powershell
$update = "$HOME\.gemini\config\plugins\agydex\scripts\hot-update.ps1"
& $update -Status
# & $update -Zip .\AgyDex-Install.zip
# & $update -Rollback
# & $update -RestoreLegacy
```

常规更新由用户主动触发。插件只访问官方 [GitHub Releases](https://github.com/X-INside/AgyDex/releases/latest) 检查更新和下载附件，不发送项目、会话或用量数据。确认有效期为 10 分钟。插件核对 SHA-256、入口兼容性、工具和界面资源后切换。请只使用可信来源的发布包。

[版本说明](https://github.com/X-INside/AgyDex/releases/latest) · [从源码构建](#开发)

## 第一次委派

在已开启委派且有测试套件的项目里，可以试试这条请求。

> /delegate-codex 运行测试。如果有失败，定位第一处错误并给我最小复现命令。不要修改文件。

也可以直接用自然语言说明任务。桌面端 1.0 为每次委派显示独立的**实时任务卡片**。

### 收起任务卡片

点击任务标题可以单独收起或展开卡片。下图比[展开示例](#展开任务卡片)早 21 秒，两项任务都还在运行。收起后，每项任务只占一行，仍能看到进度和耗时。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/tasks-running-dark.png">
    <img src="assets/tasks-running-light.png" width="620" alt="Antigravity 会话示例。两张收起的 AgyDex 任务卡片位于用户提问与 Gemini 回复之间，分别显示下单修复和支付排查的进度。">
  </picture>
</p>

### Codex 的实时进展

下面是另一次真实运行的截图。Codex 在独立的示例项目中写好了下单逻辑，正在运行并发和重试测试。标题栏的 `00:24` 是任务总用时，底部的 `00:01` 是当前命令已运行的时间。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/codex-progress-dark.png">
    <img src="assets/codex-progress-light.png" width="348" alt="AgyDex 进展页实测。Codex 说明如何复用同一幂等键的请求结果，编辑了一个文件，随后开始运行测试。">
  </picture>
</p>

展开卡片默认打开「进展」。Codex CLI 发给用户的说明按时间分段显示，穿插已运行的命令数、编辑文件数和当前命令用时。向上滚动可以停留在原处，点击「最新进展」回到底部。「时间线」保留逐项耗时和退出码。「结果」和「Prompt」分别显示本项回复和原始指令，都可复制。只有 CLI 报告计划步数时才显示进度条。

**判断线程状态** · 卡片分开显示本机 CLI 进程状态和距上次 CLI 事件的时间。长命令静默时，服务约每 5 秒检查一次子进程，检查不会重置事件计时。超过 15 秒没有新检查结果时，状态变为待确认。进程存活只能确认本机进程存在，远程服务或命令仍可能阻塞。卡片沿用启动时「插件设置」里的连续无事件提醒，默认 3 分钟，可关闭。未提供事件流的自定义命令只显示可确认的状态。

**进展来源** · 只展示 CLI 明确标为 `commentary` 的公开消息。Codex 自己写的“我正在调用 Wolfram 工具核对计算”会保留。工具自身的进度、参数、日志、返回内容和内部推理不会作为进展正文。CLI 没有发出说明时，卡片不会编写说明。长任务可在指令里请 Codex 在开始、关键节点和长时间等待前各给一句公开进展。避免在说明中包含敏感信息。

会话给卡片分配宽度。在本机 Antigravity 2.43.1 桌面会话中，内嵌区域实测宽 300 CSS 像素。AgyDex 会用满这个区域，窄屏折叠时保留单行标题、状态或计划步数、耗时。点击整行可查看被截断的标题和模型信息。

主模型先用 `codex_card` 提交标题和完整 prompt，再将返回的一次性 `card` 编号交给 [`codex_exec`](src/server.mjs)。后者继续由 Antigravity 在后台运行。每个任务通过原调用独立返回结果，收起卡片或切换会话不取消执行。并行委派时每项各用一张卡片，无需等待工具。

**隐私与升级** · 原始指令属于当前会话的工具输入，能看到会话的人也能展开查看。AgyDex 只在内存中暂存待启动的 prompt，领取后即移除，未领取的编号 5 分钟后失效。每张卡的服务端进展缓存最多保留最近 64 条、合计 24,000 字符，单段过长会截断。结束 5 分钟后或服务重启后，重新打开卡片只能从历史恢复统计。用量文件不保存 prompt、进展正文、命令正文或最终答案。若宿主仍缓存旧工具定义，可新建会话刷新。旧记录不会补生成卡片。

不支持 MCP Apps 的客户端保持原有的单步 `codex_exec` 调用方式。例如在 agy CLI 中可使用以下参数。

```json
{
  "prompt": "对比 results/ 目录下的两份评测报告，说明哪些指标发生了变化，并给出对应文件路径。不要修改或生成文件。",
  "effort": "max",
  "writes": []
}
```

插件通过标准输入原样传递 `prompt`，不追加指令，也不自动转发整段 Antigravity 对话。最终回复通过原调用返回。命令计数和退出码可在任务详情中查看。真实委派使用本机登录的 Codex 账号，会消耗模型额度。

## 并行委派与回执

### Codex 线程复用

默认情况下，同一项目目录、同一 Antigravity 主会话及其子会话使用一个[线程池](src/threads.mjs)。第一次委派创建主线程，后续委派用明确的线程 ID 调用 `codex exec resume`。重启插件后仍可续接。Codex 只会继承该线程已有的历史，主会话里尚未委派的讨论需要写进任务指令。

主线程忙时，调度器优先复用空闲并行线程，全部占用时才扩展。各线程的历史独立，结果仍由原任务异步返回。主线程空闲后，下一次默认调用回到主线程。写入冲突或并发名额不足时先排队，获得执行机会后才分配线程。提前回传结果后，线程和写入范围都保留到 CLI 退出。

| `codex_exec` 的可选参数 `continuation` | 行为 |
| --- | --- |
| 省略 | 自动选择线程，适合连续委派。 |
| 之前的 AgyDex `callId` | 等待并续接该任务所属线程的最新进度。仅接受同一主会话和项目中仍有效的调用编号。 |
| `"ephemeral"` | 临时执行一次，适合独立复核，不改动原线程。 |
| `"fresh"` | 从空白上下文开始，首轮完成后替换本次分配到的线程。 |

先审查再修改，或在修改后继续核对时，改变 `writes` 仍会续接原线程。若旧线程保存了只读沙箱，而当前命令未指定沙箱，首次恢复项目默认权限时会用 `codex exec fork` 继承历史，之后继续复用。无法验证主会话时使用临时会话。若 CLI 明确报告本地线程已丢失，且尚未开始执行，自动模式会新建一次。指定调用编号时会直接报告失效。

### 写入范围与并发上限

「运行策略 → 并发上限」默认 **3 项**，可设为 1–16。同一个本机用户下共用状态目录的服务进程共享名额，最多另有 64 项排队。调低上限时，已启动的 CLI 会继续执行。首页显示排队原因和等待时间。排队不计入调用次数和用量。

在 `codex_exec` 上指定 `writes`，桌面端仍先准备卡片。把相同的文件范围写进任务指令，包含测试、构建和生成产物。

| `writes` | 调度行为 |
| --- | --- |
| 省略 | 保留整个项目的写入权，适合旧调用和范围不确定的任务。 |
| `["src/parser.mjs","test/parser.test.mjs"]` | 声明项目相对路径，最多 32 项。相同文件、目录和子路径依序写入，互不重叠时可并行。 |
| `[]` | 声明任务不会写文件，不占用写入范围，可与写任务并行。请在指令中明确要求不改动文件。 |

`writes` 只控制排队和并行。AgyDex 不会根据它添加或更改沙箱参数。即使声明 `[]`，CLI 仍可能有写权限。如需强制只读，可在调用命令中显式指定 `--sandbox read-only`，该设置对使用这条命令的所有任务生效。

[调度器](src/scheduler.mjs)优先处理较早的冲突写入，独立任务可使用空位。写入声明用于协调，CLI 的实际权限仍由沙箱决定。漏报文件、项目外进程或其他客户端直接改写不会受到保护。读取依赖上游生成的内容时，先等上游完成。自定义命令设置额外输出文件或工作目录时，请省略 `writes`。

断开 MCP 连接或取消请求会撤销相应的等待任务，包括正在等待档位记录的任务。已启动的任务会收到停止请求，直到进程退出才释放名额与写入权。启动前再次检查项目授权。临时调度记录位于本机状态目录的 `queue/`，包含进程号、项目文件夹名、时间和路径摘要，不含任务原文、路径明文或回复。

每次回传都有独立 `callId`。桌面端的每张任务卡会在收到回复时**自动显示该项原文和编号**。即使未展开详情，或 Antigravity 把较早的聊天回复折叠进「2 updates」，也能直接阅读和复制各项结果。长回复可在卡片内滚动，「复制」会复制全文。查看进展期间收到回复不会切换标签页。

卡片仅凭本项读取凭据向插件取回原文。当前服务进程在内存中保留回复最多 10 分钟，合计不超过 64 条、8 MiB。已加载的内容可继续阅读。重新打开卡片时，若回复已过期、服务已重启或宿主未转交读取凭据，请查看原会话中的工具结果。

在插件目录中运行以下命令，可单独读取指定 agy CLI 会话已有的 AgyDex 任务通知。将占位符换成该会话的 UUID。

```powershell
$conversationId = '填入会话 UUID'
node dist/server.cjs receipts $conversationId
node dist/server.cjs receipts $conversationId --follow
```

每条通知输出一行 JSON，包含 `task`、`step`、`at` 和 `result`。跟随模式先回放已有通知，再按任务编号去重，按 Ctrl+C 结束。只有显式执行此命令才读取指定会话的本机通知日志。此功能按 agy 1.6.5 的记录格式解析，日志缺失、截断或格式变化可能影响结果。输出可能包含敏感回复。

**任务状态** · Codex 正常结束后显示「已完成」。提前回传回复时显示「已回传」，此时 `cliExited` 为 `false`，状态为 `returned`。展开任务卡片或调用记录可查看命令统计和已记录的退出码。中间命令非零退出或缺少退出码不影响任务状态，历史记录也按此规则显示。

## 实际执行方式

在 **运行策略** 选好固定模型、推理强度、档位识别和 Codex 上下文，点击「保存策略」。这些设置对所有项目的新调用生效，已启动的任务继续使用原设置。模型列表优先读取本机 Codex CLI 的缓存，缓存缺失时提供内置选项。实际可用性取决于账号。可选参数 `model` 必须与所选模型一致。Antigravity 主会话仍使用你在宿主中选择的模型。

插件将所选模型和实际生效的档位填入默认命令模板。

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --skip-git-repo-check
```

- **推理强度** · 自动模式下由主会话请求 `xhigh` 或 `max`，再应用下表的会话规则。选择固定档位后，每次都使用该档位，忽略调用方的档位建议，会话记录仍然正常分组。
- **上下文** · 新线程默认跳过 Codex 已保存的记忆，禁用 Apps 和 Plugins。续接和继承历史时移除仅限新任务的记忆参数。旧版默认命令自动迁移。自定义命令中的 `--ephemeral` 仍生效。手动指定工作目录、输出文件、远程服务或续接命令时不参与自动复用。
- **本机历史** · Codex CLI 会在本机保存可续接的对话内容。AgyDex 的 `threads/` 只存线程映射、只读标记和累计用量。可在「运行策略 → Codex 上下文」改成「每次使用临时会话」，已有历史仍保留。升级前的临时任务无法恢复。
- **长任务** · [AgyDex 的 MCP 配置](mcp_config.json)将 `agydex.timeoutSeconds` 设为 `-1`，关闭 Antigravity 对该服务的连接和单次工具调用超时。超过 3 分钟的任务可以继续运行，你仍可手动取消。仅完整替换 MCP 配置后才需重启 Antigravity。
- **执行权限** · 只为可信项目开启调用。Codex 可以直接改动工作区文件，默认命令由 CLI 自身决定沙箱、审批及网络行为。项目开关不会授予 SSH 权限，非交互执行时需要人工审批的操作可能失败。

| 自动模式下的档位识别 | 生效规则 |
| --- | --- |
| 按主会话（默认） | 同一主会话及其子会话共享档位下限，升至 `max` 后不降档。新主会话可直接选 `xhigh`，无需声明独立任务。无法识别时仅本次用 `max`。 |
| 严格识别 | 在新对话第一条委派消息开头写「独立新任务：」并说明目标，通过[身份检查](src/context.mjs)后才可使用 `xhigh`。无法确认独立性时使用 `max`，也可能将同一项目的其他会话锁定为 `max`。 |
| 每次独立 | 按本次请求的档位执行，不沿用上次的档位。 |

未设置会话识别方式时默认按主会话，升级保留已保存的选择。严格识别与按主会话分别保留[档位记录](src/effort.mjs)。切回原模式时继续沿用该模式的记录。默认工具描述随策略更新，手动编辑过的描述会原样保留。

## 侧栏面板

「调用记录」按主会话分组。点击「展开」查看组内调用，再点「详情」查看该次调用的线程、用量和命令状态。下图使用示例数据。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/sessions-dark.png">
    <img src="assets/sessions-light.png" width="880" alt="调用记录示例。中间会话已展开，组内两次调用与相邻会话分开显示。">
  </picture>
</p>

| 页面 | 功能 |
| --- | --- |
| 用量概览 | 顶部显示所有项目的执行和排队任务，空闲时自动收起。按项目和日期查看用量、趋势，切换「最近调用」和「按会话」。 |
| 调用记录 | 按项目、主会话、日期和状态筛选。展开调用查看模型、耗时、Token 和实际档位。 |
| 项目权限 | 按 Antigravity 本地项目开启或关闭委派。 |
| 运行策略 | 查看 CLI 版本、路径和登录状态，选择模型、推理强度、档位识别和上下文复用方式。 |
| 插件设置 | 检查并安装 GitHub 正式版。预览主题、调整提醒、编辑工具描述和命令模板，点击「保存设置」保留更改。 |

「运行环境」显示实际调用的 CLI 版本。展开「CLI 路径」可查看查找来源和完整路径。一般无需配置。安装了多个版本时，可在 `~/.gemini/config/codex-bridge.json` 中将 `codexPath` 设为目标可执行文件的绝对路径。固定的 MCP 工具名 `codex_exec` 用于 Antigravity 后台委派。

窄窗口下，从「更多」进入项目权限、运行策略和插件设置。首页和调用记录分别保留筛选条件。从首页点击「全部调用」，会带着当前项目和日期进入调用记录。

**运行进度** · 点击任务名称定位对应调用，未识别会话时只显示该次调用。点击任务行箭头查看命令数等详情。面板增量更新当前活动、命令数和用时，刷新时保留手动折叠状态。只有 CLI 自行发出带完成状态的计划步骤时才显示进度条，数值代表已完成步骤数，计划调整时分母也会变化。插件不会请求模型补报进度，也不会修改 `prompt`。

**任务时间线** · 可见的用量和记录页面每秒查询一次增量，隐藏后暂停。用同一主会话内的调用序号区分并行任务，点击卡片中的会话名可定位并高亮相应记录。窄屏优先显示状态。展开记录可查看启动、命令、文件变更、工具调用、搜索和收尾等阶段的时间。并行阶段的用时可能重叠。每次保留启动和最近 47 个阶段，省略的阶段会标明数量。命令按事件编号去重，分别统计成功、非零退出和退出码未知，保留可用的退出码。一次命令非零退出后，任务仍可能完成。

**耗时提醒** · 「插件设置」中可分别调整或关闭累计运行和连续无事件提醒，默认 15 分钟和 3 分钟。面板显示两种提醒，任务卡片显示静默提醒。收到新事件会清除静默提醒，任务继续执行。较早版本的记录和没有 JSON 事件流的命令不补造时间线和退出码，仅有运行时长时不会触发无事件提醒。

**会话归属** · 同一主会话中的多次调用归入一组。展开卡片或记录可查看线程和续接方式。续接和继承历史时，插件用 CLI 的累计用量减去该线程上次记录的用量。每次执行独立计数，同一调用的副本只计一次。旧记录和未识别调用仍计入用量。

**调用方名称** · 「进行中的任务」和「最近调用」显示发起委派的 Antigravity 会话名。子会话直接调用时显示子会话名，展开明细可查看主会话。历史分组和档位仍按主会话处理。旧记录只有主会话标识时显示主会话名。在「调用记录」设置的本机别名优先显示，清空后保存即可还原。

面板从本机 Antigravity 桌面端和 CLI 索引匹配标题。没有正式标题或别名时，沿用 `agy conversations list` 的显示方式，从匹配会话的预览开头取最多 60 个字符作为显示名，其中可能包含首条消息的片段。标题生成或更名后会自动更新。没有可用名称时显示「未命名会话」，无法确认来源时显示「未识别会话」。

工具描述帮助主会话模型判断何时委派，不会附加到传给 Codex CLI 的提示词中。[命令编辑器](src/settings.mjs)接受一条 `codex exec` 命令，必须保留 `--model {model}` 和 `--effort {effort}` 各一次。参数直接传给程序，不经过 Shell。保存后，下一次任务使用新命令。

首页按数量显示原值、万或亿。点击「插件用量」旁的信息按钮查看精确值和计入次数，选择柱形查看对应时段的数值。输入已包含缓存部分，总量按输入加输出计算。只有总数的旧记录仍计入合计，缺少的明细显示为「—」。右上角账号额度优先显示每周剩余量，涵盖所有客户端。点击可查看重置时间和刷新额度。

默认执行时，AgyDex 追加 `--json`，直接从 CLI 事件读取回复和用量，不创建回复临时文件。收到明确标记为 `final_answer` 的完整消息和成功的 `turn.completed` 后，插件通过原来的 `codex_exec` 回传回复。卡片标题栏计时停在回传时刻，展开可查看后台收尾时间和进程总时长。回传时间表示插件交出结果的时刻，主模型收到通知还需要宿主调度。

CLI 退出后，插件更新记录。如果回传后进程异常退出，卡片和记录会显示「收尾异常」。宿主提前关闭可能导致「收尾中断」。已经发出的回复无法撤回，插件不会再次回传或重试。旧版 CLI 未标明消息阶段、事件流异常等情况仍等进程退出并检查退出码。中途进度消息不会作为最终回复。

自定义命令若已指定 `--json`、`-o` 或 `--output-last-message`，插件保留原始标准输出，不重复追加参数，等进程退出再返回。显式指定 `--json` 时也会读取事件。没有 JSON 事件时，仅显示运行状态、耗时和 CLI 报告的 Token 总数。

## 常见问题

在**目标项目根目录**执行以下诊断命令。诊断不会启动模型推理。

```powershell
$bridge = Join-Path $HOME '.gemini\config\plugins\agydex\dist\server.cjs'
node $bridge doctor .
```

| 现象 | 排查方法 |
| --- | --- |
| 找不到项目或开关关闭 | 在 Antigravity 中打开本地项目，刷新「项目权限」并核对路径。更换项目目录后开关会重置。 |
| 升级后出现 `connection closed` | 等正在运行的任务结束，完全退出并重新启动 Antigravity，以重建 MCP 连接。 |
| 找不到 Codex CLI | 检查 Antigravity 能否找到 Codex CLI。也可在 `~/.gemini/config/codex-bridge.json` 中将 `codexPath` 设为可执行文件的绝对路径。 |
| 对话仍显示旧工具描述 | 新建对话或重新加载插件，刷新宿主缓存。 |
| CLI 缺少参数或账号不支持模型 | 运行 `codex exec --help` 并核对模型访问权限。插件不会自动换用较弱的模型重试。 |
| 委派失败或进程异常退出 | 插件会从 CLI 失败事件中提取简短原因并遮盖常见凭据。确认持锁进程退出后可自动恢复。旧版空锁文件有 30 秒保护期。 |
| `agy --print` 退出码为 0 却没有记录 | 打印模式可能自动拒绝 MCP 调用。检查工具完成事件、实际回复和对应的已完成记录。下方有只临时放行 `codex_exec` 的测试方法。 |

设置、项目开关、档位历史和用量记录保存在 `~/.gemini/config/codex-bridge-state/`。记录包含调用编号、项目文件夹名、模型、Codex 线程标识以及 Antigravity 主会话和调用子会话的标识摘要。手动别名保存在 `session-names.json`。宿主标题和预览短名只用于本机面板，不写入调用记录，也不会加入 Codex 提示词。AgyDex 不保存任务原文、计划文本、回答或原始命令日志。请勿在编辑器中填写密钥。

## 开发

```powershell
git clone https://github.com/X-INside/AgyDex.git
Set-Location AgyDex
npm.cmd ci --ignore-scripts
npm.cmd run package
npm.cmd test
```

运行 `npm.cmd run package` 在 `release/v1.0.YYYYMMDDHH/` 生成新安装包、兼容迁移包及各自校验文件。版本按本机小时生成，同一小时需要两次发布时可预留下一个版本号。兼容包复用 v1.0.2026123111 的固定入口，构建时优先读取本地发布包，缺失时从 GitHub 下载并核对固定摘要。使用 `npm.cmd run build` 可保留当前版本号。测试使用临时项目和模拟 CLI。

**可选的真实 CLI 测试会消耗模型额度并留下调用记录。** 安装后在源码目录运行以下命令，将项目和主模型替换为本机已开启的可信项目及可用模型。脚本使用 `agy --no-server --print`，通过当前进程的 `--settings` 临时允许 `mcp(agydex_agydex/codex_exec)`，不修改持久权限。

```powershell
node scripts/test-agy.mjs AgyDex gemini-4-neon-low
```

默认发起一次简单计算，核验工具事件、计算结果和已安装插件的记录。追加 `--suite` 可在「自动 + 按主会话」下依次测试会话 A 的 `xhigh`、会话 B 的 `max` 和续聊 A 的 `xhigh`，共三次委派。

测试单独报告委派是否完成、响应是否含独立的正确结果行，以及全部回复是否严格匹配。追加 `--strict` 会将多余文字判为失败。脚本不自动重试。

[MCP 服务](src/server.mjs)连接 [Antigravity 钩子](hooks.json)、[项目识别](src/projects.mjs)和 [CLI 执行器](src/run.mjs)。[构建脚本](build.mjs)会一起打包服务端与[侧栏页面](ui/)。[集成测试](test/)直接加载编译后的服务，因此改完源码需先构建再测试。更新本机插件时可使用[热更新脚本](scripts/hot-update.ps1)。

## 许可证

项目使用 [MIT 许可证](LICENSE)。构建时会生成第三方依赖声明 `dist/THIRD-PARTY.txt`。分发安装包时请一并保留该文件和 `LICENSE`。
