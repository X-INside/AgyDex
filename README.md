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

**原生异步协作。** AgyDex 借鉴了 Antigravity 原生 [Swarm](https://antigravity.google/docs/swarm/) 的协作模式，直接复用 Antigravity 的[后台任务](https://antigravity.google/docs/mcp/)与自动唤醒机制。Gemini 可以同时调度多个 Codex CLI 任务，继续与你交流或处理其他工作。每个任务完成后，结果自动回传主会话，无需阻塞等待或主动轮询，也无需开启 Swarm。

AgyDex 通过默认的工具描述告诉 Gemini，遇到大规模代码实现、反复调试，或是要从海量日志里排查问题、核验结果时，可以直接把这些脏活交给 GPT。主会话可以只要求返回关键结果，避免大量中间输出撑满上下文，节省主会话额度。**把宝贵的上下文留给顶层算法设计、契约制定、对代码和结果的独立审阅，以及关键决策。**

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

### 方式一 · 让 Agent 安装（推荐）

把下面整段复制给能联网、能操作本机文件的 Agent 即可。首次安装和升级都适用。

```text
请在这台 Windows 电脑上为当前用户安装或升级 Antigravity 插件 AgyDex。
先检查 Node.js 22+、Codex CLI 和 codex login status。缺少依赖或需要登录时请告诉我。
从以下地址下载预构建插件和校验文件，核对 SHA-256，不匹配就停止。
https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip
https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256

如果已安装的 codex-bridge 下有 scripts\hot-update.ps1，优先用该脚本的 -Zip 参数应用官方安装包。
成功后用 -Status 核对 active.version 并结束。失败时报告错误，切勿自动覆盖插件或重启。
首次安装或旧版迁移时，确认没有正在运行或排队的委派任务。升级前备份已有的 codex-bridge 插件目录。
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

### 不中断任务的热更新

已经安装固定入口的用户可以在任务执行期间更新。把可信发布页的 `AgyDex.zip` 和 `AgyDex.zip.sha256` 下载到同一目录，在这个目录下运行已安装的脚本。

```powershell
$update = "$HOME\.gemini\config\plugins\codex-bridge\scripts\hot-update.ps1"
& $update -Zip .\AgyDex.zip
& $update -Status
```

脚本验证校验值、兼容性、工具和界面资源后切换运行版本。看 `active.version` 确认新任务将使用的版本，`entry` 是固定入口的版本。用 `& $update -Rollback` 将新任务切回上一版。原有卡片、排队任务和执行中的任务仍由原版本处理。CLI 退出前保留写锁，旧后端会保留卡片回复直到缓存到期，随后自动退出。已打开的页面可能需要重新打开才能显示新版样式。

如果没有该脚本，或者入口、钩子或工具协议不兼容，请等委派结束后按上面的手动安装步骤完整升级。运行中请勿覆盖插件目录、重启 MCP 服务或退出 Antigravity，这些操作可能中断任务。运行文件按安装位置隔离，保存在 `~/.gemini/config/codex-bridge-state/runtimes/`，不覆盖插件目录。只使用可信来源的包，校验文件用于检查内容是否一致。

### 安装后开启项目

无论使用哪种安装方式，保存当前工作后重启 Antigravity，在侧栏打开 **AgyDex → 项目权限**，开启目标项目。新项目默认关闭。关闭开关会阻止新任务，已运行的任务可以继续完成。

**从 AgyShuttle 或 Codex Bridge 升级**时请保留 `codex-bridge` 目录名。项目开关、调用设置、用量记录和工具名 `codex_exec` 都会保留。安装后请确认清单文件位于 `plugins\codex-bridge\plugin.json`。

[版本说明](https://github.com/X-INside/AgyDex/releases/latest) · [SHA-256 校验值](https://github.com/X-INside/AgyDex/releases/latest/download/AgyDex.zip.sha256) · [从源码构建](#开发)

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

**判断线程状态** · 卡片分开显示本机 CLI 进程状态和距上次 CLI 事件的时间。长命令静默时，服务约每 5 秒检查一次子进程，检查不会重置事件计时。超过 15 秒没有新检查结果时，状态变为待确认。进程存活只能确认本机进程存在，远程服务或命令仍可能阻塞。卡片沿用启动时「调用设置」里的连续无事件提醒，默认 3 分钟，可关闭。未提供事件流的自定义命令只显示可确认的状态。

**进展来源** · 只展示 CLI 明确标为 `commentary` 的公开消息。Codex 自己写的“我正在调用 Wolfram 工具核对计算”会保留。工具自身的进度、参数、日志、返回内容和内部推理不会作为进展正文。CLI 没有发出说明时，卡片不会编写说明。长任务可在指令里请 Codex 在开始、关键节点和长时间等待前各给一句公开进展。避免在说明中包含敏感信息。

会话给卡片分配宽度。在本机 Antigravity 2.43.1 桌面会话中，内嵌区域实测宽 300 CSS 像素。AgyDex 会用满这个区域，窄屏折叠时保留单行标题、状态或计划步数、耗时。点击整行可查看被截断的标题和模型信息。

主模型先用 `codex_card` 提交标题和完整 prompt，再将返回的一次性 `card` 编号交给 [`codex_exec`](src/server.mjs)。后者继续由 Antigravity 在后台运行。每个任务通过原调用独立返回结果，收起卡片或切换会话不取消执行。并行委派时每项各用一张卡片，无需等待工具。

**隐私与升级** · 原始指令属于当前会话的工具输入，能看到会话的人也能展开查看。AgyDex 只在内存中暂存待启动的 prompt，领取后即移除，未领取的编号 5 分钟后失效。每张卡的服务端进展缓存最多保留最近 64 条、合计 24,000 字符，单段过长会截断。结束 5 分钟后或服务重启后，重新打开卡片只能从历史恢复统计。用量文件不保存 prompt、进展正文、命令正文或最终答案。升级后请新建会话以刷新工具定义。旧记录不会补生成卡片。

不支持 MCP Apps 的客户端保持原有的单步 `codex_exec` 调用方式。例如在 agy CLI 中可使用以下参数。

```json
{
  "prompt": "对比 results/ 目录下的两份评测报告，说明哪些指标发生了变化，并给出对应文件路径。",
  "effort": "max",
  "writes": []
}
```

插件通过标准输入原样传递 `prompt`，不追加指令，也不自动转发整段 Antigravity 对话。最终回复通过原调用返回，有命令异常时附带计数提示。真实委派使用本机登录的 Codex 账号，会消耗模型额度。

## 并行委派与回执

「运行策略 → 并发上限」默认 **3 项**，可设为 1–16。同一个本机用户下共用状态目录的服务进程共享名额，最多另有 64 项排队。调低上限时，已启动的 CLI 会继续执行。首页显示排队原因和等待时间。排队不计入调用次数和用量。

在 `codex_exec` 上指定 `writes`，桌面端仍先准备卡片。把相同的文件范围写进任务指令，包含测试、构建和生成产物。

| `writes` | 调度行为 |
| --- | --- |
| 省略 | 保留整个项目的写入权，适合旧调用和范围不确定的任务。 |
| `["src/parser.mjs","test/parser.test.mjs"]` | 声明项目相对路径，最多 32 项。相同文件、目录和子路径依序写入，互不重叠时可并行。 |
| `[]` | 明确只读，使用 CLI 的 `--sandbox read-only`，可与写任务同时执行。已有沙箱参数冲突时拒绝启动。 |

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

**命令状态** · 已观察的命令全部非零退出时，显示「命令失败」并返回 `command_failed` 和 MCP 错误标记。成功与失败并存或有未知退出码时显示「需核对」并返回 `warning`。中途试错、预期非零退出等情况需要结合回复判断。卡片和记录保留计数，旧记录有计数时也按此规则展示。提前回传时 `cliExited` 为 `false`，无告警时状态为 `returned`，最终以进程结束后的记录为准。

## 实际执行方式

在 **运行策略** 选好固定模型、推理强度和会话识别方式，点击「保存策略」。这些设置对所有项目的新调用生效，已启动的任务继续使用原设置。模型列表优先读取本机 Codex CLI 的缓存，缓存缺失时提供内置选项。实际可用性取决于账号。可选参数 `model` 必须与所选模型一致。Antigravity 主会话仍使用你在宿主中选择的模型。

插件将所选模型和实际生效的档位填入默认命令模板。

```text
codex exec --model {model} --effort {effort} --no-read-memories --disable apps --disable plugins --ephemeral --skip-git-repo-check
```

- **推理强度** · 自动模式下由主会话请求 `xhigh` 或 `max`，再应用下表的会话规则。选择固定档位后，每次都使用该档位，忽略调用方的档位建议，会话记录仍然正常分组。
- **上下文** · 默认每次启动临时会话，跳过 Codex 已保存的记忆，禁用 Codex Apps 和 Plugins。Codex 自身的配置、项目指令和单独配置的 MCP 服务仍可能生效。继续之前的工作时，请提供必要的结论或文件路径。
- **长任务** · [AgyDex 的 MCP 配置](mcp_config.json)将 `bridge.timeoutSeconds` 设为 `-1`，关闭 Antigravity 对该服务的连接和单次工具调用超时。超过 3 分钟的任务可以继续运行，你仍可手动取消。升级后请重启 Antigravity，让新配置生效。
- **执行权限** · 只为可信项目开启调用。Codex 可以直接改动工作区文件，默认命令由 CLI 自身决定沙箱、审批及网络行为。项目开关不会授予 SSH 权限，非交互执行时需要人工审批的操作可能失败。

| 自动模式下的会话识别 | 生效规则 |
| --- | --- |
| 按主会话（默认） | 同一主会话及其子会话共享档位下限，升至 `max` 后不降档。新主会话可直接选 `xhigh`，无需声明独立任务。无法识别时仅本次用 `max`。 |
| 严格识别 | 在新对话第一条委派消息开头写「独立新任务：」并说明目标，通过[身份检查](src/context.mjs)后才可使用 `xhigh`。无法确认独立性时使用 `max`，也可能将同一项目的其他会话锁定为 `max`。 |
| 每次独立 | 按本次请求的档位执行，不沿用上次的档位。 |

未设置会话识别方式时默认按主会话，升级保留已保存的选择。严格识别与按主会话分别保留[档位记录](src/effort.mjs)。切回原模式时继续沿用该模式的记录。默认工具描述随策略更新，手动编辑过的描述会原样保留。

## 侧栏面板

| 页面 | 功能 |
| --- | --- |
| 用量概览 | 顶部自动更新所有进行中的任务。下方按日期和项目统计插件用量，账号额度涵盖所有客户端。 |
| 调用记录 | 按 Antigravity 主会话筛选、汇总和展开每次委派，查看模型、耗时、Token 和实际档位。 |
| 项目权限 | 按 Antigravity 本地项目开启或关闭委派。 |
| 调用设置 | 编辑工具描述和命令模板。默认跟随 Antigravity 主题，关闭跟随后可固定浅色或深色，点击「保存设置」保留选择。 |
| 运行策略 | 查看 CLI 版本、登录状态，选择模型、推理强度和会话识别方式。 |

**运行进度** · 点击首页任务可展开对应调用，未识别会话时只显示该次调用。首页和调用记录分别保留日期范围。面板增量更新当前活动、命令数和用时，刷新时保留手动折叠状态。只有 CLI 自行发出带完成状态的计划步骤时才显示进度条，数值代表已完成步骤数，计划调整时分母也会变化。插件不会请求模型补报进度，也不会修改 `prompt`。

**任务时间线** · 可见的用量和记录页面每秒查询一次增量，隐藏后暂停。用同一主会话内的调用序号区分并行任务，点击卡片中的会话名可定位并高亮相应记录。窄屏优先显示状态。展开记录可查看启动、命令、文件变更、工具调用、搜索和收尾等阶段的时间。并行阶段的用时可能重叠。每次保留启动和最近 47 个阶段，省略的阶段会标明数量。命令按事件编号去重，分别统计成功、非零退出和退出码未知，保留可用的退出码。一次命令非零退出后，任务仍可能完成。

**耗时提醒** · 「调用设置」中可分别调整或关闭累计运行和连续无事件提醒，默认 15 分钟和 3 分钟。面板显示两种提醒，任务卡片显示静默提醒。收到新事件会清除静默提醒，任务继续执行。较早版本的记录和没有 JSON 事件流的命令不补造时间线和退出码，仅有运行时长时不会触发无事件提醒。

**会话归属** · 同一主会话中的多次调用归入同一组。即使复用了 Codex 线程，每次执行也会独立计数，同一调用的副本只计一次。没有会话标识的旧记录和未识别调用逐条保留，继续计入用量。分组不会让临时 Codex 会话共享上下文。

**调用方名称** · 「进行中的任务」和「最近调用」显示发起委派的 Antigravity 会话名。子会话直接调用时显示子会话名，展开明细可查看主会话。历史分组和档位仍按主会话处理。旧记录只有主会话标识时显示主会话名。在「调用记录」设置的本机别名优先显示，清空后保存即可还原。

面板从本机 Antigravity 桌面端和 CLI 索引匹配标题。没有正式标题或别名时，沿用 `agy conversations list` 的显示方式，从匹配会话的预览开头取最多 60 个字符作为显示名，其中可能包含首条消息的片段。标题生成或更名后会自动更新。没有可用名称时显示「未命名会话」，无法确认来源时显示「未识别会话」。

工具描述帮助主会话模型判断何时委派，不会附加到传给 Codex CLI 的提示词中。[命令编辑器](src/settings.mjs)接受一条 `codex exec` 命令，必须保留 `--model {model}` 和 `--effort {effort}` 各一次。参数直接传给程序，不经过 Shell。保存后，下一次任务使用新命令。

首页用量卡片按项目和日期汇总，以亿为单位显示总量、输入和输出。将鼠标悬停在数字上可查看精确值。趋势图和调用记录保留原始 Token 数。输入已包含缓存部分，总量按输入加输出计算。只有总数的旧记录仍计入合计，缺少的明细显示为「—」。账号额度优先显示每周剩余量，涵盖所有客户端。

默认执行时，AgyDex 追加 `--json`，直接从 CLI 事件读取回复和用量，不创建回复临时文件。收到明确标记为 `final_answer` 的完整消息和成功的 `turn.completed` 后，插件通过原来的 `codex_exec` 回传回复。卡片标题栏计时停在回传时刻，展开可查看后台收尾时间和进程总时长。回传时间表示插件交出结果的时刻，主模型收到通知还需要宿主调度。

CLI 退出后，插件更新记录。如果回传后进程异常退出，卡片和记录会显示「收尾异常」。宿主提前关闭可能导致「收尾中断」。已经发出的回复无法撤回，插件不会再次回传或重试。旧版 CLI 未标明消息阶段、事件流异常等情况仍等进程退出并检查退出码。中途进度消息不会作为最终回复。

自定义命令若已指定 `--json`、`-o` 或 `--output-last-message`，插件保留原始标准输出，不重复追加参数，等进程退出再返回。显式指定 `--json` 时也会读取事件。没有 JSON 事件时，仅显示运行状态、耗时和 CLI 报告的 Token 总数。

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

`npm.cmd run package` 按本机时间生成 `1.0.YYYYMMDDHH` 版本号，写入插件清单、包清单和锁文件，再构建 `dist/` 并生成 `release/v1.0.YYYYMMDDHH/AgyDex.zip` 和校验文件。0.1 系列包单独保留。插件 ID 仍为 `codex-bridge`，同一台机器只启用一个版本。同一小时内重复打包沿用相同版本号。`npm.cmd run build` 保留现有版本号。测试使用临时项目和模拟 CLI，不发起付费模型请求。

**可选的真实 CLI 测试会消耗模型额度并留下调用记录。** 安装后在源码目录运行以下命令，将项目和主模型替换为本机已开启的可信项目及可用模型。脚本使用 `agy --no-server --print`，通过当前进程的 `--settings` 临时允许 `mcp(codex-bridge_bridge/codex_exec)`，不修改持久权限。

```powershell
node scripts/test-agy.mjs AgyDex gemini-4-neon-low
```

默认发起一次简单计算，核验工具事件、计算结果和已安装插件的记录。追加 `--suite` 可在「自动 + 按主会话」下依次测试会话 A 的 `xhigh`、会话 B 的 `max` 和续聊 A 的 `xhigh`，共三次委派。

测试单独报告委派是否完成、响应是否含独立的正确结果行，以及全部回复是否严格匹配。追加 `--strict` 会将多余文字判为失败。脚本不自动重试。

[MCP 服务](src/server.mjs)连接 [Antigravity 钩子](hooks.json)、[项目识别](src/projects.mjs)和 [CLI 执行器](src/run.mjs)。[构建脚本](build.mjs)会一起打包服务端与[侧栏页面](ui/)。[集成测试](test/)直接加载编译后的服务，因此改完源码需先构建再测试。更新本机插件时，重新执行安装步骤即可。

## 许可证

项目使用 [MIT 许可证](LICENSE)。构建时会生成第三方依赖声明 `dist/THIRD-PARTY.txt`。分发安装包时请一并保留该文件和 `LICENSE`。
