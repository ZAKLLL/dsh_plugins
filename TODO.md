# TODO

> 仓库级待办。约定：每项写清「背景 / 决定 / 步骤 / 验收」，完成后从本文件删除并进提交历史。

## 1. Codex 子代理被算到根会话头上（**已修** `fix: codex 用 thread 自己的 id`）

**现象**：列表里出现 63 行同名「修复 sandboxbash 多行命令」，全是 Codex。

**根因**：`session_meta` 有**两个 id**，我取错了：

```
subagent:  session_id=019f25a3…  id=019f2699…  parent_thread_id=019f25a3…
root    :  session_id=019ed32f…  id=019ed32f…
```

`session_id` 是**根会话**，对子代理等于父；**`id` 才是这条 thread 自己**。`buildCodex` 取 `session_id`，于是把子代理全都算到根头上——不只是 63 行同名，`codex resume <id>` 也会去 resume 根而不是那个子代理。

实测对照：

```
按 session_id 分组 → 177 组，最大一组 63 段     ← 我原来走这条
按 id 分组         → 269 组，最大一组  4 段     ← 正确
```

**修法**：`sessionId` 改用 `meta.id`，并补上 `subagent` / `parentSessionId`（原先这两个字段根本没填）。结果：codex 276 张卡片 269 个唯一 id，最大同 id 组 6 段，**101 条子代理全部正确挂到父节点**，树对 Codex 也生效了。

**顺带排除了一个错误结论**：我先前说「rollout 是分段、同一会话被列成多行」——**那个判断是错的**。真正的大头是子代理归属错误。分段确实存在（`compacted` 是真实事件类型，同 id 最多 6 段），但那是个小得多的问题。

**仍待做**：

- [ ] 同一 `id` 的多段（最多 6 段）仍然一个文件一张卡片——需要按 id 合并，且 `fullValueByKey` 要按时间拼接各段
- [ ] 子代理标题仍在漏注入文本：最大标题簇是 21 条 `"The following is the Codex agent history"`、8 条 `"## Handoff ### Goal / design User chose…"`——`looksInjected` 需要认这些委派前言

## 2. adapter 提供 getModelUsage（**已完成**）

`reading` 增加 `model`（当前模型）与 `models`（模型 → 用量），由共享的
`accumulate` 在累加总量时**顺手分桶**——一次遍历两个答案。新增 `models` op，
`preview` 与 `messages` 也带出。界面：实时详情面板列出每个模型的用量，
阅读器头部标出当前模型。

**五家全部打通**（实测覆盖）：

| agent | 来源 | 有模型 | 多模型会话 |
| --- | --- | --- | --- |
| dsh | `request/header` 的 `data.header.config` | 19/20 | 0 |
| claude | assistant 消息的 `message.model`（与 usage 同一条） | 31/34 | 9 |
| codex | 事件的 `payload.model` | 269/269 | 20 |
| gemini | `type:"gemini"` 事件的 `model`（与该轮 tokens 同一条） | 9/10 | 1 |
| pi | `model_change` 的 provider + modelId | 28/28 | 0 |

**过程中修掉三个自己的错**：

1. **`total` 不能自己加**：Codex 的 `cached_input_tokens` **已经包含在**
   `input_tokens` 里，四项相加会把缓存算两遍——实测 33,472,212 对权威的
   16,773,939。现在 `total` 优先用方言自己的数字，没有才退回相加。
   （原先「claude 完全一致」的验证是**循环论证**：拿自己算的和跟自己算的和比。）
2. **DSH 有两个 `readStoreEvent` 键**（我先加模型、它后面已有审批的那个），
   同名字面量**后者生效**，模型跟踪静默失效（0/20）。已合并为一个。
3. **DSH 的 token 用量并非不存在**——`assistant/attempt` 的流里确实有 `usage`
   chunk，只是本机**全为 0**（provider 不上报），且无法从零值反推它是每轮还是
   累计，所以不从它取数。先前「DSH 没有 token 事件」的说法不准确。

**不变量测试**：`models` 各桶之和必须等于会话总量——**这条正是抓出 Codex
那个 bug 的检查**，现由 preview 测试以两个模型 + 各自用量的 fixture 钉住；
另有一条断言 DSH 的模型与审批必须同时生效，防同名键再次互相覆盖。

## 3. 实时视图的详情面板## 3. 实时视图的详情面板## 3. 实时视图的详情面板

已完成：宿主 `reference` op + 行右侧引用按钮（DSH 走原生 mention，其余走 `@` + `adapter.sessionFile(card).path`）。

**2026-10-08 修正**：上一版两个毛病都在这条线上——① `@` 按钮对 DSH 插的是 `@[label](dsh-session:…)` 纯文本（插件只有 `insertText`，拿不到 chip API），看得见点不动、路径也没进 prompt；② 拖拽载荷是转录 `File`，而合成 `File` 的路径永远是空的，所以拖进去只有一张**文件名** chip，agent 拿到的是二手导出。用户的原话（第八轮 seq 4802）本来就是「拖动本质是拖动会话文件……然后自动补充后面 prompt，引用 xxx agent 的 xxx 会话，你来继续推进工作」。

现在：宿主 `handoff` op（↔ `sessionFile` 契约，**不落盘**）返回 `{ path, text: @path, prompt }`，`@` 按钮与拖拽共用同一个载荷；拖拽不再挂 `File`。DSH 指到会话自己的帧目录，其余指到各自 jsonl/库；预取失败时 `dragstart` 用 `card.file` 现拼 `@path`（不再有 `history still loading` 占位符）。`preview.mjs` 新增 `handoff` 两条断言（dsh 目录 / pi 文件），`render.mjs` 的拖拽断言改为「载荷必须引用存储、不得带 File」。

**2026-10-09 再修正**——「点击 at 无反应」是**两个叠在一起的 bug**，都不是设计问题：

1. **`onReference` 根本没绑定**：`SessionRow` 的 props 解构里从来没有 `onReference`，而按钮的 `onClick` 写的是 `run(() => onReference(card))`。这是一个**半成品补丁**——调用点（`h(SessionRow, { onReference, … })`）和定义（`makeHubBody` 里的 `React.useCallback`）都加了，唯独函数签名漏了，于是点击时抛 `ReferenceError: onReference is not defined`。已补进解构。
2. **`insertText` 的返回值读法会静默失败**：老代码 `actions.insertText(text, span) === true`，而 `insertText` 返回的是 **thenable**（`insertAsyncText` 包了一层），`=== true` 恒假 → 每次都走 `setDraft` 整段替换；草稿为空时看起来就像「什么都没发生」。现在 `insertIntoDraft` 按形态判断（`true` / thenable 都算接受），拒绝时**重试一次新 span**，再退化成整段替换，并返回 `"caret" | "replaced" | "refused"`；`refused` 时把文本原样弹出来让人能直接复制（`insertRefused`），不再静默吞掉。

`render.mjs` 为这两条加了**会失败的回归**：用会拒绝 / 会返回 promise / 会接受的三种 composer stub 驱动真实的 `@` 按钮，断言重试次数、是否整段替换、载荷里必须带 `@` 引用。第 1 条 bug 正是这个测试抓出来的。

仍未做：实时视图的详情面板里还没有引用按钮（行上已有）。
---

## 4. `dsh-remote-agent`（**已移除**：能力已并入 session-hub）

原插件把别的机器上的 agent 拉到当前窗口。按「本机/远端用同一个 client 抽象」的方向重构后，它的三样能力去向如下：

| 原能力 | 现在在哪 |
| --- | --- |
| 远端会话的读取/删除/配置 | session-hub 的 store 缝隙 + 环境切换（**已实测**：`215` 上读到 18 条会话） |
| tty 在**侧栏内置终端**里 `ssh -t` | session-hub 的客户端（`openTabFromTarget("terminal")` + 轮询到可写再 `write`）。**现在是退路而不是默认**：cmux 拒绝时的提示里，它是「输进这个窗口的终端」那一项（见第 6 节）；一条命令直接交回客户端的 `tab: true` 路径也还在 |
| 远端 `dsh web`（端口转发 + 抓 token） | **放弃**：它的用途是「在本地看远端会话」，而 session-hub 现在直接读远端会话，这条路已无必要 |
| 远端机器概览 | 由 session-hub 的「⚙ 机器」取代（读 `~/.ssh/config` + 探活 + 每个 agent 的存在性） |

机器清单已迁移：`pro14uu` 现在写在 session-hub 自己的状态文件里，**在没有 remote-agent 的 profile 里实测仍然出现**（`source: saved`）。插件已从 `desktop` profile 卸载，目录已删除；代码在 git 里（`9a2b0c9`），需要时 `git checkout HEAD -- plugins/dsh-remote-agent`。

---

## 4b. 测试里的 hook spool：读写两边曾经指着不同路径（**已修**）

跑全量时 `delete` / `pins` / `preview` / `reload` 四个套件同时报
`list failed: Connection timed out during banner exchange`——它们去 SSH 了。

**我当时的判断是错的。** 我先写成「偶发」（重跑就恢复），又写过一个 `test/env.mjs`
助手去改真实的 `environment.json`——**两者都不对**：问题不在环境状态，而在
**`hook.mjs` 与宿主对「spool 在哪」的算法不一致**。

`sessionHubHome()` 是**可重定位**的（`DSH_SESSION_HUB_HOME`，为测试准备的），宿主读
spool 时走它；而 `hook.mjs` 当时**只认 `DSH_HOME`**——于是把插件状态搬进临时目录后，
**读的一边搬了、写的一边没搬**，写进去的 hook 落在没人读的文件里。preview 套件因此
拿不到本轮的 hook 报告，只有上一次运行留下的陈旧报告。

两处已修（都在 `094be52` 里，当时被 `git add -A` 与文档改动一起提交了）：

- `hook.mjs` 改成和宿主同一套解析（`DSH_SESSION_HUB_HOME` 优先，`DSH_SESSION_HUB_HOOKS` 仍可指名文件）
- `shared.js` 的 `sessionHubHome()` 把这个目录抽成一个概念

**教训**：同一份「文件在哪」的算法出现在两个进程里时，必须只有一个来源；测试里的
重定位只要有一边没跟上，症状会表现为**与本轮无关的陈旧数据**，而不是报错。
`test/env.mjs` 那个助手已删除（它去动使用者真实的文件，而且实测禁用后四个套件照样全绿）。

- [ ] 顺带确认：环境状态是否在**激活时**被读一次并缓存——若是，测试必须在 import 之前
      设好 `DSH_SESSION_HUB_HOME`（`preview.mjs` 目前是 import 之后才设）

## 4d. ACP：把自己从「观察者」变成「运行时」（**内核已完成**，但**已被第 12 节整体移除**）

`acp.js` 已落地：JSON-RPC over stdio、v1 方法名与请求体**逐条取自官方 meta.json /
schema.json**、流式 `session/update`、`session/request_permission` 走注入的应答者、
不认识的请求回错误（否则 agent 永远等）、进程死亡让在飞请求 reject。

测试用**假 ACP server**（`test/fake-acp.mjs`），不联网也不起真 agent，17 条断言。

**已核实的生态事实（别重复调研）**：

- 官方注册表 41 个 agent，本插件的五家全有官方分发（claude-acp / codex-acp / gemini --acp / pi-acp / opencode）
- **不需要给任何 agent 装插件**：`distribution` 只有「怎么运行」，没有「装进谁」
- `loadSession` 在能力矩阵 35 行里**全有**；真正的坎是**认证**（23/35 需要，三种机制）
- **说 v1**：v2 把 `session/load` 换成了 `session/resume`、`authenticate` 换成 `auth/login`，
  而今天的适配器讲 v1

**定盘星（用户定的，别再动摇）**：DSH 的聊天框只是一条**视图**，记录在原始 agent 那里。
所以**不落本地盘**、「两份记录」不成立、「谁拥有会话」这个问题消失。`ctx.sessions`
是内存存储这件事从缺陷变成设计。

**已完成**：`view.js` —— 把 ACP `session/update` 折成 DSH 会话事件（chunk 合并成一条消息、
`surfaceOp:"append"`、`MessageBase` 三件套），**纯函数 + 鸭子类型 append**，39 条断言
不需要 DSH 在跑。字段形状取自 `.ref/` 的 DSH 生成类型。

**边界（已查实，别再调研）**：插件**不能**成为顶层会话的驱动者——loop 独占
`AgentFactory`（`setFactory` 已注册就抛）、`Agent` 只有 `{id}`、`agent/request` 只换
配置不能供响应、输入框走 `sessionController.prompt`。所以「在主输入框打字 → 我的 ACP
会话回答」**做不到**。可组合的只有：**显示**用插件创建的会话（DSH 原生渲染）+ **输入**
由插件在 `conversation.composer.dock` 里自己渲染 + **接收**走
`subagents.registerProvider`（唯一能收到 prompt 的口子）。

**下一步（按依赖顺序）**：
- [ ] 宿主侧把 `chat.js` 接上：`ctx.get("sessions")` + 起 ACP（`spawnChild` 先用
      `node:child_process`，**核实 `SubprocessHandle` 形状后再换 `subprocess`**）
- [ ] 输入：在 composer dock 里渲染一个「对 codex 说…」的输入框
- [ ] 入口：会话行的「打开」弹出方式选择（见下）
- [ ] 方式选择：点击后列出可用方式（聊天框 / 原生 app / 终端），**由声明推导**
      （`acp` 声明决定第一项是否存在，`openPlan` 决定其余）

- [x] ~~先定「谁拥有会话」~~ —— **已消解**：DSH 是视图，不落盘
- [x] **已用真 agent 验完**（`tools/acp-probe.mjs`）：**原生 id 就是 ACP 的 id**、
      `session/load(<原生 id>)` **成功**、codex-acp 免认证（复用已有登录）、pi-acp 需认证
      且**不回应**（所以内核加了 deadline）。详见 README「实测：入口是成立的」。
      **仍未验**：`session/load` 之后 agent 是否把**历史**回放成 `session/update`——
      上面只验到「load 成功返回」，没验回放内容。
- [ ] 宿主侧接上：`sessions.create()` + `acp.loadSession()` + `view.js` 的 append（`onUpdate` 已有回调）

- [ ] 用 `subprocess` 起进程（**先核实 `SubprocessHandle` 的形状再替换 `node:child_process`**，
      现在 `spawnChild` 是注入的，所以替换是一行）
- [ ] `session/request_permission` 接到 DSH 的 `approval.request`
- [ ] 注册成 DSH 的 agent（`agents.setFactory` / `subagents.registerProvider`）——**这一步才真正复用聊天框**
- [ ] 认证三种机制
- [ ] 能力来自注册表（运行时拉 JSON），**不硬编码 agent 清单**
- [ ] `acp-tck` 做一致性

**未核实的两处**（写代码前先查）：`ContentBlock` 的确切形状（我按 `{type:"text",text}` 发的，
假服务器认可，但没对过真 agent）；`SubprocessHandle` 的 stdin/stdout 形状。

## 4c. op 分发的去分支化（**进行中：3/17**）

`sources/` 那套（契约 + 每块一个文件 + 加载时校验）正在用到 op 上。已完成：契约
`ops/op.js`、注册表接线、以及**环境组**（`environment` / `hosts` / `config`）搬进
`ops/environment.js`。`index.js` 2994 → 2793 行。

**剩下 14 个**，按内聚性建议这样分组搬：

- [ ] `ops/inventory.js`：`list` `status`
- [ ] `ops/live.js`：`preview`
- [ ] `ops/reader.js`：`transcript` `messages` `models`
- [ ] `ops/actions.js`：`open` `spawn` `continue` `reference` `vscode` `pin`
- [ ] `ops/store.js`：`delete` `delete-many`
- [ ] 搬完后把 `OPS` 常量与下半段 `if` 链删掉，注册表成为唯一来源

**每搬一组都要：** `test/imports.mjs` 必须先绿（它会报「调了不在服务面上的东西」），
再跑九套。

> 教训（这次踩的）：依赖是靠**运行时错误逐个暴露**的（`join` → `environmentState`
> → `SOURCES`），一轮一个、很慢。更快的是**求「op 模块用到的标识符」与「宿主模块
> 作用域声明」的交集**——一次就能算全。也顺手补了 `imports.mjs` 的两个盲区：不扫
> `ops/`、不认 `[...spread]` 与对象字面量简写。

## 5. `dsh-session-hub` 的 remote 模式（**代码与自动化验收已完成**，桌面端待重启生效）

**背景**：把远端机器的会话来进 Session Hub，**不是**再加一个平行插件，而是在 adapter 层下面换一层「字节从哪来」——所以六个 adapter 一行都没改。

**已完成（本机全绿 + 一次性 profile 的真实运行时全绿）**：

- [x] **store 缝隙**：`store.js`（`localStore` / `createRemoteStore`）+ `ssh.js` + `environments.js`。所有会话存储的读写都过 store；pins / hook spool / 进程表 / `code` CLI / transcript 落盘**明确留成本机**。
- [x] **本机行为逐字节不变**：`smoke` / `preview` / `render` 三个老测试在重构后原样全绿（含批量化的 `cachedCards`）。
- [x] **`home()`/`dshHome()` 按环境定 scope**，所以 adapter 的 `root()` / `configFiles()` 自动跟着环境走，零方言代码改动。
- [x] **批量**：`statMany` + `readHeads`（NUL 分帧 + base64），`cachedCards` 按前缀大小分轮，一轮一次 ssh——不是每文件一次。
- [x] **「连不上」不冒充「没有会话」**：环境不可用时所有读存储的 op 返回 `ok:false` + ssh 原话，**不带 `sessions` 字段**。真 HTTP 实测（桌面实例之外的一次性 profile）：`set pro14uu` → `reachable:false`，`list` → `ok:false`、无 `sessions`。
- [x] **环境选择记在宿主侧** `~/.dsh/session-hub/environment.json`；**重启一次性实例后确认恢复成上次那台**（"默认就是上次打开的"）。
- [x] **配置文件**：adapter 声明 `configFiles()`，6 家都有；ops `config list/read/write`，**逐字路径围栏** + 写前备份 `<path>.dsh-session-hub.bak` + `sensitive` 需二次「显示」。真 HTTP 实测列出 11 个文件、`opencode.json` 正确显示为未创建。
- [x] **`test/remote.mjs`（68 断言）**：假 `ssh` + `stat` shim 把"远端"跑在本机，覆盖 walk/stat/statMany/readHead/readHeads/readAt/readTail/readFile/writeText/remove/check；并把**合成远端 home** 挂到切换器后面，断言只存在于对面的 Claude 会话被正确列出、本机会话一条不混入。**它抓出一个真 bug**：探针脚本的 `exit 0` 吞掉了收尾哨兵 → 已用子 shell 修掉。
- [x] **`test/environments.mjs`（63 断言）**：环境目录、配置围栏（前缀相同也拒）、备份内容正确、不可达时拒绝且无 `sessions`、切回后清单条数一致。
- [x] **`test/render.mjs` 扩容**：配置编辑器真点进去——`.credentials.yaml` 打开后**无编辑器**、点「显示」后出现并带正文、普通 `settings.json` 直接可编辑（1640 字符）。顺手记下一个**假 React 保真度缺口**（不比较依赖数组 → effect 每轮重跑），测试里改用"只渲染不跑 effect"。
- [x] **客户端 bundle 逐字节核实**：一次性实例的 `plugins/??dsh-session-hub/client.js&rev=…` 返回 200，含新代码（153303 = 源文件 153231 + 72 字节 sourcemap trailer）；`cordis.patch.yml` 的 `environments` 经 `dsh hubcheck --dump-config` 确认组合进真实加载路径。

**剩余（需要你）**：

- [x] **测试不再读你的真实插件状态**：新增 `$DSH_SESSION_HUB_HOME`（默认 `$DSH_HOME/session-hub`），置顶 / hook spool / 记住的环境都从它推。**这条是被真事故逼出来的**：机器清单迁移之后 `environment.json` 里有了 `pro14uu`，于是 6 个测试全部开始在一条断隧道上失败——不是代码回归，是**测试依赖了你上次切到哪台机器**。改的时候又踩第二次：宿主的读取端搬走了、`hook.mjs` 没搬，hook 全被追加进一个没人读的 spool（`preview` 测试当场抓住）。
- [ ] **重启桌面应用**：宿主半边的新 op（`environment` / `config`）要重启才加载——DSH 不给已加载的宿主模块换世代。**客户端半边会随刷新自动生效**（bundle 是逐字节直接服务的），所以在重启前：环境条不显示、点「配置」会报 `unknown op`（`loadEnvironment` 的失败被吞掉，不会崩）。
- [ ] 重启后看一眼：面板顶部是否出现 `环境 · 本机 · ⇄ pro14` 的 chip；点 `⇄ pro14` 在 `pro14uu` 通的时候是否列出对面会话、不通时是否给横幅而不是空列表。
- [x] **机器清单只声明一次**：`dsh-remote-agent` 用 `ctx.provide("remoteHosts", ...)` 发布 `{alias, label, dshHome}`；session-hub 用 `ctx.get("remoteHosts")` 读进来合并成环境，自己的 `cordis.patch.yml` **不再声明 `environments`**（仍保留作为独立运行/覆盖路径，同名时本插件那条赢）。合并是纯函数 `mergeEnvironments()`，测试覆盖「另一个插件发布的机器会变成环境」「同名不重复且本地那条赢」「`local` 不可被冒充」「跨插件边界的 alias 照样过校验」。**两个插件同时装载的一次性 profile 里验过**：session-hub 那行**完全没有 config**，`--dump-config` 里 `environments` 一个字都没有，而 `environment list` 仍返回 `pro14uu`、`set pro14uu` 后 `active.dshHome` 正是发布者给的 `/home/zakl/.dsh`、`list` 依旧 `ok:false` 且无 `sessions`。
- [x] **远端「打开/新建会话」接上了**：`open` / `spawn` 现在按环境翻译——本机照旧；远端是 `ssh -t <alias> 'exec "$SHELL" -lic "cd <远端 cwd> && exec <命令>"'`（`$SHELL -lic` 不能省：`claude` 只在交互式 rc 的 PATH 里；`cd` 必须在对面，否则会拿远端路径在本机跑）。桌面深链与 cmux 聚焦**显式跳过**（都是「跑在这里的 app」），DSH 会话在远端**拒绝打开并说明原因**，`spawn` 也拒绝（否则会往本机工作区注册表里塞一个指向远端路径的 workspace）。客户端不再对远端环境走本机的 DSH 快捷路径，`open` 无命令可给时改为显示宿主给的原因而不是空的「已复制」。`test/remote.mjs` 把生成的字符串**交给真的 `sh`**、让假 `ssh` 报告收到的 argv（必须 3 个，第三个是一整条远端命令，含带空格的 cwd）。
- [x] **远端删除接上了，并且把一条会静默失效的护栏补上**：本机删除的三条护栏里，「还在跑就不许删」在远端**不可能生效**（liveness 来自本机进程表/cmux 记录），而删除照样会成功——卡片看起来空闲、日志没了、无人提醒。现在远端删除默认拒绝（`code: "liveness-unknown"`，指名机器），拿到明确确认（`force: true`）才放行；**`delete-many` 的守卫必须写在批量入口**，因为它的循环给每个 key 都传 `force`，逐会话检查永远走不到（把这条守卫删掉，测试立刻变红）。客户端弹窗在远端**先要求勾选**才让按钮可用。`test/remote.mjs` 真删远端文件：拒绝时无 `deleted` 字段、放行时 `target` 是远端路径、文件消失、**对面的 `session_index.jsonl` 也通过同一个 store 被摘干净**。
- [x] **远端 liveness 真的过去了**：`host.js` 把「跑一条命令」抽成第二个能力（`exec`），`scanAgentProcesses()` 与 `cwdOf()` 改成问**当前环境**——本机 `/bin/sh -c`、远端 `ssh sh -c`。`ps -eo pid=,etime=,args=` 在 macOS/Linux 输出同样字段（无平台分支），cwd 用 `/proc` 优先、`lsof` 回落。**实测**：在 `215` 上起一个叫 `codex` 并声明真实会话 id 的 shebang 进程 → 远端 list 报 `runningCount: 1` + 正确 pid；同一台机器上**别人的** codex 进程没被认领。删除判断随之精确：看见在跑 → `code: "running"`；没看见 → 仍是 `liveness-unknown`（远端更弱：只有报 id 或 cwd 对得上才匹配得到，「没看见」≠「没在跑」）。
- [x] **远端慢的三件事**（实测 冷 47.3s→5.3s，热 16.9s→2.0s）：ssh 连接复用（`ControlMaster`+`%C`+`ControlPersist`，1.34s→0.24s/次，放在 `ssh.js` 这个唯一入口）、一次扫描的 stat 只取一次（批量 `statMany` 之后不再逐卡问）、六个源并发取（`mapLimit` 保序，坏源降级为少一个源）。
- [x] **「回到刚离开的机器」不该是第二次首次访问**：路径缓存（cards / models / previews / readings）改成**每台机器一套**（`environmentCaches` + `adoptEnvironmentCaches`），切换是**换**而不是丢——丢掉才是切换里最贵的一半，重扫一个刚离开的机器等于把它的每个文件再读一次。**不能共用**的原因写在代码里：两台 Mac 都有 `/Users/zakl/.claude/…`，串了就是「把本机会话显示成那台的」。`clearEnvironmentCaches()` 只清**机器级**的东西（进程表、cmux 记录、workspace 列表、`lastCards`），路径键的那些留着。`test/remote.mjs` 8b 用假 ssh 数调用次数：第二次访问必须**严格少于**第一次，且切回本机后远端卡片不能残留。
- [x] **`ControlPersist` 60 → 300 秒，并配心跳**：M→N→M 是切换器最常见的走法，过一分钟回来每次都要重新握手。放宽得快就得让死连接快点被发现，否则一段随网络变化死掉的连接会作为 socket 继续「活着」，下一次调用挂到操作系统自己发现为止——`ServerAliveInterval=15` + `ServerAliveCountMax=3` 让 master 在约 45 秒内回落。这两条都是真机上的往返体验逼出来的，不是猜的。
- [x] **机器管理**：环境条与右栏都有「⚙ 机器」。候选来自 `~/.ssh/config`（解析别名+HostName/User/Port，**跳过通配符与取反**）、remote-agent 发布的、插件配置的、以及面板自己记的；每行标来源，可启用/停用/测试/编辑/忘记。状态文件升到 v2 且**仍读 v1**；`writeActiveId` 改成读-改-写，否则切机器会抹掉机器列表。关掉正在看的那台会送回本机。`hosts` op **唯一不设可达性护栏**——它是从连不上的机器里出来的路。
- [x] **补上 README 声称存在、实际不存在的静态检查**：`test/imports.mjs`，两个方向——「用了没导入」（就是当年 `codex.js` 那个被 try/catch 吞掉的 ReferenceError）与「导入了没用」。先剥注释和字面量再分析（否则每句 JSDoc 的 `@property {() => …} readTail` 都会被读成调用）。**它立刻抓出 39 个死导入**（index.js 10 个：`shq`/`homedir`/`UNTITLED`…；五个 adapter 仍整条导入已被搬走的 `node:zlib`/`node:fs` 助手）。写这个检查时自己踩了一次：模板字面量里的 `${shq(x)}` 被整段抹掉，于是它把**还在用的** `shq` 判成死导入并删掉——**另一个方向当场把它抓回来**，这正好证明两个方向都得留。
- [x] **移除 `dsh-remote-agent`（已完成）**：按「两边都用同一个 client 抽象」的方向重构后，它还剩三样只在那边的能力——远端 `dsh web` 的启动/端口转发/抓 token、**侧栏内置终端**里的 `ssh -t`、远端机器概览。远端 web 模式的价值已被 session-hub 直接读远端会话取代；侧栏终端那条是真实的 UX 缺口。计划：先把侧栏终端按 `host.invocation()` 的方式接上，再把机器清单迁进 session-hub（否则删掉后 `⇄ pro14` 会从环境条消失），最后卸载。**后续修正**：「接上侧栏终端」这一步后来被第 6 节改成**退路**——默认走 cmux，只有 cmux 拒绝时才问要不要输进这个窗口的终端。


**已知边界（写下来免得当成已处理）**：

- `stat -c '%s|%y|%w'` 是 GNU 形式，远端按 Linux 假设（macOS 靠测试里的 shim）。
- 远端 liveness 天然更弱：本机是进程内注册表 / 进程表，远端只能是「ssh 过去 `printf $HOME` 有没有回话」。

**已补掉（原第一版留的洞）**：

- Codex 的线程名索引 / Gemini 的 `.project_root` 原先用 `node:fs` **同步**读——面板指向远端时会读本机，远端每一行 Codex 都会变成 `(untitled)`。现在走契约里的新钩子 `hydrate({ store, files })`：`build` 保持同步，预热通过**活动 store** 完成，幂等且带失效（Codex 按 mtime+size，Gemini 按 5 秒 TTL）。`deletePlan.after(store)` 也改成接收 store，所以远端删会话时清理的是**对面**的索引。
- **更严重的一条**：DSH 的 `frames` 存储（zstd 串联、不可按字节定位）原先由 `buildDsh` **自己**用 `node:fs` 整份读，而且它是 `async`——六个 adapter 里唯一违反「`build` 同步」的那个。远端后果是那条会话**静默消失**（读本机路径 → ENOENT → 从清单里没了），界面上等于「对面的 DSH 没有会话」。现在引擎读字节、adapter 只解码：`build` 的第三个参数对可前缀读的方言是**已解析事件**，对 `frames` 方言是**整份 Buffer**，`buildDsh` 回到同步。
- **这两条都是 `test/remote.mjs` 用「能区分真假」的 fixture 钉住的**：远端线程名 ≠ rollout 首条消息兜底标题、`.project_root` ≠ 目录名、DSH 那条 fixture 只存在于合成的远端 home 且是**两帧** zstd。**把 `frames` 分支临时删掉，测试立刻从 5 条会话变成 4 条**——本机 fixture 抓不到它，因为本机路径恰好是对的。本机 Gemini 10 条会话的 cwd 也复核过（目录名 `zakl-jvs`、解析出 `zakl_jvs`，确实读了 `.project_root`）。
- 顺手清掉 `claude.js` / `dsh.js` / `pi.js` 里重构后残留的**整条未使用的 `node:fs/promises` 导入**——它让 adapter 看起来可能碰文件系统，正是上面两条 bug 的温床。



---

## 6. cmux 先定位、失败要问、以及能停掉一个会话（**代码与自动化验收已完成**，真机点一次待做）

**背景**：三个抱怨，一个方向——「打开」应该落到**已经有那个项目的地方**，而不是每次再开一个新的：

1. 在 cmux 里打开时，**优先定位现有的**：按 workspace，远端就是 `<别名>@<工作区>`；
2. 现在打开会**同时唤起一个普通终端**，不想要；
3. 实时那一格希望有一个**就地 kill 会话**的功能。

**决定**：

- **存储身份是 workspace，不是会话**。名字是「代码在哪」：本机 `<项目目录名>`，远端 `<ssh 别名>@<项目目录名>`（如 `215@work_tree_dev`）。一个项目一个 workspace，第二个会话进同一个 workspace 的第二个 tab。按会话命名会让每次「继续」都多一个工作区，就是抱怨 2 的另一种形态。
- **三个台阶，然后在拒绝处停下**：① cmux 已经在跑这个会话（session 记录里有 `workspace_id` 且 pid 活着）→ 只 `select-workspace` 聚焦，**不 resume 第二份**；② 这个项目已有 workspace（标题等于工作区名）→ `select-workspace` + `new-surface --command "cd <cwd> && <resume>"`（**新 tab，绝不 `send` 进正在跑的 tab**）；③ 都没有 → `new-workspace --name <工作区名>`；④ cmux 拒绝 → `kind: "cmux-failed"` 交回客户端。**第 ④ 步不再自动掉到 Terminal.app**——那个静默降级就是「顺手唤起普通终端」的来源。`native: true` 是提示里那个答案，也是唯一会开 Terminal.app 的路径。
- **socket 已经存在时不拉 cmux**：socket 在、命令被拒 = 权限回答（cmux 只接受它自己启动的进程），拉起/聚焦改变不了它，只会无端多一个窗口。
- **kill 是 `SIGTERM`，只此一种**：让 agent 有机会把 store 冲干净。客户端先弹确认框（不可逆），宿主侧拒绝不在跑的会话（`code: "not-running"`）；本机与远端同一套 op，远端那条走 `host().exec()` 杀对面的 pid。

**已完成**：

- [x] **宿主**：`launchInTerminal` → `launchNativeTerminal`（只会被 `native: true` 或「没有 cmux」用到）；新增 `cmuxWorkspaceKey` / `findCmuxWorkspace`（session 记录的 `workspace_id` ∪ workspace 列表的标题，列表走 legacy `list-workspaces --json`）；`openInTerminal` 重写成上面那三个台阶 + `cmux-failed`；`openOnRemote` 默认走 cmux（`tab: true` 才是旧的 terminal-command）；`spawnSession` 同样。
- [x] **kill op**：`refreshLive(force)` → 取 pid → 不在跑就拒 → `kill -TERM` → 清 `processCache` / `cmuxCache`（否则下一次 3 秒轮询还报「在跑」，按钮看起来没生效）。
- [x] **客户端**：实时格与详情页脚多一个停止按钮（**只在有独立 pid 时出现**，DSH 进程内会话没有），确认框写明 agent/会话/pid；cmux 拒绝时弹提示，把 cmux 原话原样摆出，两个答案是「输进这个窗口的终端 tab」和「用 Terminal.app 打开」；两个组件注册进 `shell.overlay`（`session-hub-fallback` / `session-hub-kill`），`render` 测试的注册数从 9 → 13。
- [x] **`test/cmux.mjs`（新）**：假 cmux CLI 记下每次 argv，逐条断言三个台阶——新建的 `--name`/`--cwd`/`--command`、复用只发 `select-workspace` + `new-surface`（且带 `cd`）而**没有第二个 `new-workspace`**、已在跑的会话只 `select-workspace`。远端那两级用 `hosts save` 加一台假机器（带 `home`/`dshHome`，否则切换要等探针）后断言 `<别名>@<项目>` 命名、以及远端 tab **不带本机 `cd`**。
- [x] **`test/kill.mjs`（新）**：真起一个假 agent（进程名 `claude`、参数带真 session id），进程表用 `parseProcesses` 造行喂进去（这台开发机的 `ps` 被沙箱挡住，测试不该依赖「恰好有谁在跑」），断言 pid 来自进程表、`SIGTERM` 真的送达并退出、key 认不出和「没在跑」两条都拒绝**且拒绝时进程还活着**。
- [x] `test/render.mjs` 扩容：停止按钮（确认前一个信号不发、确认后只问宿主一次、问的是那一格的 key）、cmux 拒绝提示（原话、两个答案分别走 tab 与 `native: true`）；顺手修掉两处新行为带来的旧断言（一格从 1 个按钮变 2 个、页脚从 3 个变 4 个）。

**剩余（需要你）**：

- [ ] **在真机上点一次**：cmux 只接受它自己启动的进程连 socket，所以从开发 shell 里发不出任何一条 cmux 命令——三层分支只有假 CLI 验过。要看的：点「在 cmux 继续」是不是**聚焦/加 tab**而不是再开一个 workspace；同项目第二个会话是否落在同一个 workspace；远端那条的名字是不是 `<别名>@<项目>`；以及**普通终端不再被顺手唤起**。

---

## 7. ACP 起不来时面板上写的是 `HTTP 500`（**已修**，但这条路**已被第 12 节整体移除**）

**怎么发现的**：在 215 那台机器上点一条 codex 会话的「跟它对话」，弹出的是 `失败: session-hub chat: HTTP 500`。

**根因（实测，不是推测）**：215 上**没有 Node**——`node`/`npm`/`npx`/`bun` 全无，只有 `~/.local/bin/codex`（原生二进制 `0.156.1`）。而 codex 的 ACP server 是 JS 包（`npx -y --package=@agentclientprotocol/codex-acp@2.1.1 codex-acp`），所以远端 `sh: npx: command not found` → 退出 127 → 握手等一个已经死掉的进程 → 异常从 op 直穿到路由。

**三层都被挡住，所以真话一句都没露出来**：

1. `chat` op 没接住这个异常（它不是服务器故障，是一个正常答案）；
2. 路由的兜底把任何异常写成 `{ok:false, error}` + `500`；
3. 客户端**只看状态码**，`!response.ok` 就抛 `HTTP 500`，body 里的原因直接丢掉。

**已完成**：

- [x] **op 把「起不来」当答案**：`openAcpChat` 外面包一层，返回 `{ok:false, error}`，错误信息 = agent 自己的最后一句 stderr + **试过的命令**（`… during initialize — tried: npx -y --package=… codex-acp`）。`openAcpChat` 已经停掉了 agent，op 侧无需再清。
- [x] **客户端在失败状态码下也读 body**：`body.error` 优先于 `HTTP <status>`。**这一条对旧 Host 也立刻生效**——不用重启，刷新页面就能看到真话。
- [x] **顺手修掉空会话后遗症**：`openAcpChat` 原来在握手**之前**就 `sessions.create`，于是每一次失败的点击都在 workspace 注册表里留一条空会话（连点两次两条）。现在握手先走、session 后建（`initialize` 不发通知，所以 update handler 挪到它之后注册不会漏事件）。`test/chat-op.mjs` 新增一条「起不来」的拒绝用例，钉住 `ok:false`、原因原话、试过的命令、以及 `created.length` 不变（836 条断言）。
- [x] `test/render.mjs` 新增一条：宿主用 `500` + `{ok:false, error}` 回答时，对话框里显示的是那句话而**不是** `HTTP 500`。
- [x] `reportChatProblem` 的措辞改成 `session-hub: <key>: <原因>`——它同时接「读通知失败」和「起不来」，原来一律写成「could not render an ACP update」，会把读的人引到错的地方。
- [x] README 新增「server 的运行时是那台机器的事」一节，含 215 的实测输出与那句话的原文。

**剩余（需要你）**：

- [ ] **215 上 codex 的 chat 依然不可用，这是事实而不是待修**：那台机器没有 JS 运行时，`codex-acp` 这座桥就起不来，而 `codex` 自己只有 `app-server`（OpenAI 的协议，不是 ACP）。那台机器上能用的是**「在终端里继续」**（`codex resume <id>`）。**但现在已经不会再提供那一项了**（见第 8 节）：那台机器探针答 `runtimes` 里没有 `npx`，行上就没有 chat 这一方式。

---

## 8. 「点之前就答能不能聊」：`canAcp` + 探针报 `runtimes`（**代码与自动化验收已完成**，但**已被第 12 节整体移除**）

第 7 节修的是**失败时说实话**；更好的答案是**不把做不到的摆出来**。这两件事需要两种知识，所以拆成两处：`acp`（adapter 说跑什么）与 `canAcp`（adapter 说那台机器跑不跑得起来），而**事实**（那台机器有什么）由环境探针带回来。

**已完成**：

- [x] **探针同一次 ssh 多问一句**：`KNOWN_RUNTIMES = node npx bun bunx pnpm`，一条 `for r in …; do command -v "$r" …; done` 的 shell 行；本机走**同一条行**（`localRuntimes()`，带 TTL 缓存），所以两头问的是同一个问题、答案不会漂。远端解析 `runtime=` 行进 `probe.runtimes`；本机进 `host.runtimes`（`setLocalRuntimes`，切回本机时重问一次）。
- [x] **`runtimeCheck(runtimes, "npx")` 三种答案**（`shared.js`）：`true` / **字符串原因**（原样给人看）/ **`undefined` = 没人看过 → 照常提供**。最后一条是刻意的：「没探过」就藏掉一个能用的功能，比提供一个可能失败的要糟——失败现在带原因，而少掉的那一行什么都不带。adapter 没声明 `canAcp` 时同理（opencode 没有 server；更早的第三方 adapter）。
- [x] **一个判据三处用**（`index.js` 的 `acpVerdict`）：行上有哪些方式（`openWaysFor(adapter, card, {canAcp})`）、菜单栏那一行能不能点、以及 `chat` op 自己（早退 `{ok:false, error: <那句原因>}`）。`HOST_SERVICES` 暴露 `acpVerdict`；`DSH_SESSION_HUB_ACP` 覆盖生效时一律放行（那是人自己指的 server，声明里「需要 npx」描述的对象已经不是它）。
- [x] **contract 校验**：`canAcp` 必须是函数、且必须有 `acp` 才有意义（没有 `acp` 的 `canAcp` 是接线错误，加载时就报出来）。
- [x] `test/chat-op.mjs`：三种状态、四家 adapter 的 `canAcp`、`openWaysFor` 隐藏/保留 chat 方式、以及**把 `runtimes` 换成没有 `npx` 之后**那行不再有 chat 方式且 op 带着原因拒绝（862 条断言）。`test/remote.mjs`：探针（远端假 ssh 在本机跑）与本机探针都必须报出 `node`（149 条断言）。
- [x] README 新增「『能不能聊』要在点之前答」一节，并修掉菜单表里一条过期的话（「不能回复的 agent 比如 DSH 自己」——DSH 现在**有** ACP 声明）。

**待你确认**：真机上那台没有 Node 的机器（215）现在**不再显示** chat 这一项，只剩「在终端里继续」。这是这次改动的目的，但它改变了你看到的东西，值得看一眼确认是想要的。

---

## 9. 快捷回复：从浮窗改成贴着菜单栏图标的气泡（**代码与自动化验收已完成**；气泡本身**已被第 12 节换成「会话详情弹窗」**）

**怎么发现的**：你给的截图里菜单栏那个快捷回复一直卡在「正在打开对话…」，也发不出信息、看不到内容，而且嫌它丑、不想让它单独弹窗。

**两个根因，一个是 bug 一个是设计**：

1. **卡在「正在打开对话…」**：`menubar.js` 把「op 回了一个 `{ok:false}`」当成成功——`chat-open` 的答案里 `ok === false` 时它只在 `failures` 外轻轻略过。所以一个**起不来**的对话永远停在 opening，既不报错也不重试。（这也是第 7 节那个 500 的另一半：同一个失败在面板上是 `HTTP 500`、在菜单栏上是永远转圈。）
2. **它是个 `NSPanel`**：第二个窗口、自带标题栏、居中、置顶、可缩放——为了回一句话要去找、去拖、去关。你选的形态是**贴着图标的气泡**。

**已完成**：

- [x] **op 说「不」就是失败**：`startConversation` 里 `result?.ok === false` → 写进 `failures` 并把原因发布到菜单（`打开失败：<原因>`），不是当成成功。`test/menubar.mjs` 的假 dispatcher 多一个 `refused:` 用例，断言原因**逐字**出现在快照里、`opening` 为 null。
- [x] **改成 `NSPopover`**（`.transient`，挂在 `statusItem.button` 上）：没有标题栏/关闭按钮，点别处或 Esc 就消失。类名 `ConversationWindow` → `ConversationPopover`。
- [x] **重画**：转录变成**每人一发的气泡**（人在右、accent 底色；agent 在左；工具调用是等宽小灰块），空对话写「还没有内容 — 它说话时会出现在这里」；**高度跟着内容走**（转录区 160–320pt），短对话不再留三分之一空白；来新回答时跟着长高。
- [x] **`--render <png>`（新）**：把气泡**离屏画成一张 PNG**，不弹窗。`--dump-window` 只能证明控件在、字对；只有画出来才能证明**装它们的那个东西有尺寸**。这个开关一次找出四个布局 bug：① 标题和决定行被推到右边（窄行的位置在 `alignment = .width` 下是未定的，布局引擎选了 trailing）；② agent 的回答底色 `controlBackgroundColor` 在浅色模式下**等于气泡自己的背景**，看起来像没有气泡；③ 占位文字被裁掉（它被放在 document 坐标 24pt 处，而 document 只有 8pt 高）；④ 固定 440pt 高度留下大片空白。四个都修了，并把「宽度钉死」的原因写在代码里。
- [x] `test/menubar.mjs`：断言 `POPOVER 1 transient`、每个气泡的原文（从**建出来的 view 上读回来**）、空态占位可见，以及 `--render` 出的 PNG 尺寸（点数与像素，含 retina 倍数）非空。
- [x] README 的「快速回复气泡」一节重写，并加了 `--render` 的说明。

**真机第一眼之后的两处修正**（你给的截图里气泡已经出来了，但写着 `打开失败：Invalid request: This Codex session is in use by ano…`）：

- [x] **原因是整句话，不是一行**：状态行改成最多四行 + tooltip 放全文。同一段 codex 的话从 14pt 一行变成 42pt 三行（离屏量出来的：`.byTruncatingTail` 在 `NSTextField` 上就是一行，要 `cell.wraps` + `cell.truncatesLastVisibleLine` 才会换行，而设 `wraps` 会重置 `lineBreakMode`）。
- [x] **标题写清是哪条会话**：打开失败时没有 `chat` 对象，原来标题只能是「会话」；现在从会话行取名字（截图那一条会显示「修复登录超时」而不是「会话」）。
- [x] `test/menubar.mjs` 加两条：失败态的 `TITLE` 必须是那条会话的名字；**长原因必须让气泡变高**（同一状态短/长两次 `--render` 比高度——dump 只能证明字符串在，只有渲染能证明它**看得见**）。

**剩余（需要你）**：

- [ ] **重启 DSH 才能看到**：Swift 那半边是宿主在启动时用 `swiftc` 编译并 spawn 的子进程，所以现在跑着的还是旧二进制（旧浮窗）。重启后第一次启动会重编译（源文件比二进制新），菜单栏图标点一条会话就是新气泡。
- [ ] **真机看一眼**：气泡的位置/大小是否合适、气泡颜色在深色模式下是否还看得清、输入框回车是否直接发送（`NSApp.activate` + `makeFirstResponder` 在真机上才能验）。

---

## 10. 正在跑的会话怎么办 → `跳到它的窗口`（**代码与自动化验收已完成**，重启 DSH 后可见）

**你问的**：「正在跑也能快捷回复吧」。

**追到根上的答案（真机进程表读出来的，不是猜的）**：你点的那条 codex 会话**不能**被第二个客户端接管，而且**不是插件的锅**：

```
35169  /Applications/ChatGPT.app/…/CodexCLI.app/…/codex app-server --listen stdio://
       父进程：ChatGPT.app/Contents/Resources/cua_node/bin/node_repl
```

持有者是 **ChatGPT.app 内置的 Codex**，它的接口是一条 `stdio` 管道、归 ChatGPT.app 所有——没有窗口可以输入、没有 socket 可以连，codex 自己也明确拒绝第二个客户端（`in use by another Codex client … Close the session there or quit that client`）。同一份进程表还顺手澄清了两件事：

- `claude` 那条“正在跑”的会话（pid 35039 `claude-agent-acp`、35042 `claude --resume`）其实是**我们自己开的 ACP 子进程**，不是别人占着它——所以「正在跑就不提供对话入口」这条路是错的，它会把刚打开的那条对话的入口也一起藏掉。
- 因此有价值的不是“抢写入权”，而是**回到那个已经有它的窗口**。

**已完成**：

- [x] 会话的实时状态多一个 `jump`，**先问清楚去哪、再让你点**：按钮上的字是目的地（`跳到 ChatGPT` / `跳到 work_tree_dev`）。两个判据：① cmux 自己的 session 记录（**按 pid 或按 `<agent>:<sessionId>`**）→ `cmux select-workspace`；② 宿主 app bundle（沿 `ps -eo pid=,ppid=,args=` 往上走，**最外层** `.app` 赢）→ `open -a <App>`。
- [x] **`pid` 只在本机有意义**：按 pid 匹配 cmux 记录只在本机做（远端拿对面的 pid 去比本机 cmux 记录会切错 tab），远端的进程家族树根本不会被问。
- [x] `open {via:"focus"}` **什么都不启动**——没有终端、没有 resume（给活着的会话再起一份是唯一不能有的结果）；无处可去时返回 `focus-unavailable` + 原因，**且一个命令都不跑**。
- [x] 面板「打开方式」里 `focus` 排第一；菜单栏气泡里它自己占一行、就在失败原因下面，**失败态里其它控件全禁用、只有这一颗必须可点**。
- [x] `test/focus.mjs`（新，脚本化的 ps / 家族树 / cmux / 一个假 `open` 记 argv）：按 pid 与按 session id 两种匹配、app 回落、无处可去时日志为空、以及假远端「不许问家族树」。
- [x] `test/menubar.mjs` 加 `session-focus` 命令校验与 op 映射（→ `open` + `via:"focus"`）、`buildMenubarState` 带 `jump`、`JUMP 1 跳到 ChatGPT enabled`（失败态里可点）与 `JUMP 0`（无目的地时按钮消失）。
- [x] README 新增「正在跑的会话：`跳到它的窗口`」一节，含那段进程表证据。
- [x] **（追加，看到气泡截图后）同一行加「在 cmux 中打开」**：发的是面板「在终端里继续」那一个 op（`open {via:"terminal"}`），两边同一条阶梯（cmux 里有这个项目的工作区就切过去、没有就开一个并续接）。两个规矩：① **字面跟着机器**——有没有 cmux 由宿主告诉它（`preview.cmux`），没有 cmux 的机器上写「在 cmux 中打开」就是按钮在说谎，所以那台机器上它是「在终端里继续」；② **一个已经跑着的会话只给「跳」不给「开」**（跳得过去说明窗口就在那儿，旁边再放「打开」等于提供「给活着的会话起第二份」），所以这两颗按钮**永远不会同时出现**。
- [x] 能开出哪些行也由宿主说（`preview.sessions[].canOpen`）：菜单栏没有自己的终端 tab、也不能把会话交给 DSH 窗口，需要这两件事的行（DSH 会话本身、没有 cmux 的远端会话）在气泡里没有这颗按钮——一个完不成的按钮比没有按钮更糟。
- [x] `session-open` **不占命令通道**（fire-and-forget）：cmux 要启动时最多等 15 秒，让下一次点击排队就与「菜单卡死」无异。`test/menubar.mjs` 用一个永不回答的 `open` 断言随后的环境切换照样被读到——**这条断言是有牙的**：把那个提前返回去掉，它立刻失败（验证过）。

**剩余（需要你）**：

- [ ] **重启 DSH**，然后在气泡里点一次 `跳到 ChatGPT`（你那条 codex 会话）——它应该把 ChatGPT.app 切到前台，而不是再开一个终端。
- [ ] 重启后点一次 **`在 cmux 中打开`**（截图里那条「你好」）：应该切到 `zakl_jvs` 的 cmux 工作区并在里面续接；没有这个工作区就新开一个。
- [ ] 真机上在 cmux 里跑一条会话再点一次，确认 `跳到 <项目>` 走的是 `select-workspace`（切到那个工作区、**不新开窗口**）。
- [ ] 已知的小偏差（不在这次范围内）：我们自己开的 ACP 子进程会被当成“这条会话的进程”，所以一条**开着对话**的会话也会显示 `jump`（切到终端）。根源是 `linkProcesses` 按 cwd 把我们的桥接子进程认成了原会话的进程。

---

## 11. 「dsh不是支持acp吗」→ 一条什么都开不了的会话 + 用 ssh 开起 acp（**已修并真机验过**，但 ACP 那一半**已被第 12 节整体移除**）

**你问的**：在 215 上点一条 DSH 会话的 ▶，得到 `无法在这里打开这条会话： a DSH session on 215 belongs to that machine's own DSH`，然后问「dsh 不是支持 acp 吗」。

**答案是「支持，但那台机器上跑不起来」**，而且有两处真该修：

1. **按钮本来就不该出现。** `clientOwned` 的会话（属于那台机器上的某个应用）在**本机**能交给 DSH 窗口，在**远端**既没有那个窗口、也没有任何 CLI 能把一条 DSH 会话在终端里续起来——所以那一项在远端是**只有一种答案的按钮**。：`openWaysFor` 现在收 `remote`，远端的 `clientOwned` 行不再有 terminal 方式。
2. **没有方式可给时要说清楚。** 宿主送事实 `card.blocked = {clientOwned, remote, chat}`，话由客户端说（宿主没有语言）：tooltip（不用点）、点下去的那句提示（**不问宿主**——一次往返换来一个「不」正是要取代的死胡同）、实时卡片上的一行「打开方式」。顺带：**恰好只剩一种方式时 ▶ 走的就是那一种**，不再落到宿主的默认计划（只能被对话的行不该回「终端里起不来」）。

**215 的实测**（这就是你截图里那 8 条 DSH 记录）：`node`/`npx`/`bun`/`bunx`/`pnpm`/`dsh` **一个都不在 PATH 上**（login shell 也没有），`~/.local/share/pnpm` 里只剩一个包 store、没有 nodejs；`~/.dsh/sessions` 的文件停在 9 月 29 日。

端到端验过（真的 ssh 到 215，18 条会话）：DSH 行 `ways: []` + `blocked: {clientOwned: true, remote: true, chat: "PATH 上没有 npx，跑不了 agent 服务器"}`，而 op 被绕过时的拒绝也成了人话 `DSH 会话属于 215 上的 DSH 自己，不能在这里用终端续接`。

**然后你说「用ssh 上去开acp」——照做之后发现「一个都没有」是错的：**

```
$ ssh 215 'ls -la /tmp/node-v24.21.0-linux-x64/bin'
node  npm  npx        # 便携 Node v24.21.0，解在 /tmp；npx --version → 11.19.0
```

`npx` 一直都在，**只是不在那台机器的 PATH 上**（没有 rc 提到它，`~/.local/bin` 里只有一个 `codex` 软链）。所以 `command -v` 找不到它是对的，而「那里没有能跑 acp 的东西」是错的。修法是让**机器自己说**：环境多了 `bin` 字段（面板「机器 → 编辑」里的**解释器目录**；绝对路径，前置到那台机器的 PATH），它同时喂给**探测**（`probeScript` 在 `command -v` 之前先 export）和**每一条命令** + **ACP server 的启动**（`acpRemoteCommand`/`sshAcpSpawner`，前缀在 `$SHELL -lc` 里面）。产品自己的路径跑通之后：

```
probe → reachable: true, runtimes: ["node","npx"]
list  → 18 条会话，13 条 DSH：ways: ["chat"], blocked: null      ← 现在摆的是「跟它对话」
启动  → 产品自己的 sshAcpSpawner 发 initialize，3.0 s 拿到 sessionCapabilities:{close,list,resume}
```

`~/.dsh/session-hub/environment.json` 里 215 已经写好 `bin`（另外三台机器没动）。

- [x] 每个环境可声明 `bin`（`environments.js` 的 config/saved/发布三个来源都会校验并保留绝对路径；相对路径拒绝）；`probeScript` 前置 PATH；`createRemoteHost` 的 `exec`/`processes`/`cwdOf`/`invocation` 全部前置；`acpRemoteCommand`/`sshAcpSpawner` 在登录 shell 内前置（否则「探测说能聊、点了起不来」）；`hosts` op 可保存、`hosts list` 回传（编辑表单能回显）；面板「添加机器」多了这个输入框。
- [x] 测试：`ssh.mjs` 29→33（声明后那一个远程词是自己拼好的 PATH 前缀版；启动器用的是它；没声明时一个字符不变）；`remote.mjs` 160→169（exec/invocation 的前缀、没声明时原样、探测命令在 `command -v` 之前就有那个目录）；`environments.mjs` 116→120（三个来源都保留 `bin`、相对路径在配置里和面板里都被拒且不会覆盖已存的值）；`imports.mjs` 820→821。19 个套件全绿。

- [x] `shared.js` 的 `runtimeCheck` 说中文（宿主那一半唯一一句 UI 文案；契约「原样拿给人看」不变）。
- [x] `openWaysFor` 收 `remote`、`index.js` 计算 `card.blocked` 并随 preview 发布、`openOnRemote` 的拒绝改成完整句子。
- [x] 客户端：`blockedMessage` 组句 + 0 方式时先说话不发 op + 单方式走那一种 + tooltip/实时卡片。
- [x] 测试：`remote.mjs` 149→160（远端 DSH 行没有 terminal 方式、有的还有 chat；换成没有 npx 的宿主后 `ways: []` 且 `blocked` 齐、op 的拒绝是人话）；`chat-op.mjs` 862→868；`render.mjs` 新增「没有方式的行走 tooltip 说明且**一个 op 都不发**」+ **两份词典 214 个 key 与占位符必须一致**的新不变量。

## 11b. 点下去说「会话被占着」：那台机器上的 `dsh web` 开着它（**已修**，但这条对话路径**已被第 12 节整体移除**）

你在 215 上点「你好」得到的是：`Internal error — session "session-80a11642-…" is already owned by an active write handle — tried: sh -c node --input-type=module -e "process.exit(import.meta.main…`（400 字符，截断，尾巴是个跟失败无关的包装命令）。

**占用者我找到了**，不是陈旧的锁，是那台机器上**一直在跑的 `dsh web`**：

```
$ ssh 215 'ps -u jiakui.zhang -o pid,lstart,args | grep "[d]sh web"'
1703370  Tue Sep 29 09:05:24 2026  node …/.bin/dsh web --host 127.0.0.1 --trusted-host 10.0.0.215:8443 --port 3080 --no-open
$ ssh 215 'fuser -v ~/.dsh/sessions/--home-jiakui.zhang-215workspace--/session-80a11642-…/session.lock'
                              USER        PID ACCESS COMMAND
/home/jiakui.zhang/….lock:    jiakui.zhang  1703370 F.... MainThread
```

它跑在 tmux `dsh-web-lan` 里（9 月 29 日开到现在），并且**把那条会话开着**——所以拒绝是对的，同一个会话不能有两个写者。

修的两件事：

- [x] **这一类被单独认出来**：宿主回 `{ok:false, code:"in-use", environment:"215", error:<一句干净的话>}`，**不拼 `tried:`**（那条命令不是失败的原因）。面板说中文：**「215 上的 DSH 正开着这条会话，而同一个会话不能有两个写者。在那边的 DSH 里关掉它（或退出那个 DSH）再试一次。」** 菜单栏那个窗口说它自己的中文（`menubarFailure`），不再把协议原话丢给用户。
- [x] **顺手修掉一个更隐蔽的 bug**：这个拒绝是在**握手成功之后**才来的，而视图会话建在握手之后、续接之前——所以每点一次被占着的会话，工作区里就多一条**空会话**（「不握手就不建」只挡住了「起不来」那一类）。现在视图只在 agent **同意续接之后**才建，期间的通知先缓冲（`session/load` 的历史在自己的请求里重放，不能丢）。
- [x] 真机验过：`open` 2.9 s 后回 `{code:"in-use", environment:"215"}`，`created.length` = **0**。测试：`chat-op.mjs` 868→874（`fake-acp.mjs --resume-in-use` 模拟真机那句话）、`menubar.mjs` 加一条「窗口必须说去哪台机器关掉它，且不能出现 `active write handle` / `tried:`」、`imports.mjs` 820→825；19 个套件全绿。

**你可以怎么办**：在那台机器的 DSH（`http://10.0.0.215:3080`，或 `ssh 215 'tmux kill-session -t dsh-web-lan'`）里把那条会话关掉/退出那个 DSH，再点一次就会进对话。**我没有替你动它**——那是那台机器上正在跑的东西。

## 11c. 切过去还没连完就报 `失败：resolving pro14…`（**已修**）

截图：点 `pro14`，上方「正在连接 pro14…」，下方一行红字 `失败：resolving pro14…`——同一件事两句话，其中一句是错的。

`resolving pro14…` 是宿主写下的**内部标记**（它的唯一职责是：那台机器还没回答时，不许把本机的会话挂在它名下），客户端却把它当失败渲染了（`list` 在探测窗口里被拒 → `hub()` 抛 → 列表正文画成 `失败：…`）。

- [x] 这个拒绝现在带 `code`：`connecting`（还没回答）或 `unreachable`（回答了但连不上）。**话由客户端说**：连接中就用横幅那句「正在连接 pro14…」，正文也说这句，不再有红字。
- [x] 客户端的 `hub()` 对 `connecting` 会**等那台机器回答再重试一次**（最多 60 秒；实测 `pro14` 大约 28 秒），所以正常情况下用户根本看不到失败——只看到它连上了。
- [x] 顺手修掉一个更糟的洞：这个护栏原来只在**目录里没写那台机器 home 在哪**时才生效（`resolving …` 就是那样写下的）。像 `pro14uu` 这种自己声明了 `dshHome` 的机器，探测期间护栏**不生效**——读到一半的切换会把本机会话（或一份空的）挂到它名字下面。现在护栏看的是**探测本身**（`checking`），与那个标记无关。
- [x] 测试：`environments` 120→124（`code === "connecting"` / 答完变 `unreachable`）、`render` 加一段「切换中读到的拒绝不能画成失败，等它答完要自己重试一次（正好两次 `list`）」、`chat-remote` 20→21（这次切换后要等探测答完再读——面板就是这么做的）。

**剩余（需要你）**：

- [ ] 重启 DSH + 刷新页面：切换环境的等待/重试与 `connecting`/`unreachable` 的措辞都在这之后生效。
- [ ] ~~215 上那 13 条 DSH 行直接摆「跟它对话」~~ —— 这条**不做了**，ACP 那一整套已被第 12 节移除；那台机器上的 `bin`（`/tmp/node-v24.21.0-linux-x64`）与 `dsh web` 的占用因此都不再影响本插件。

---

## 12. ACP 整套移除：回到「cmux + 自动命令 resume」（**已完成**）

**怎么触发的**：在 215 上点一条 DSH 会话，回来的是

```
resume failed for session "session-613d9857-d16c-4e40-b444-bc9b7ec2dec7": RemoteError: Unknown agent preset: codex (gateway/internal)
```

这句不是本插件的错误，是**那台机器上的 `dsh` 不认 `codex` 这个 agent preset**。而 ACP 这条路要跑通，需要**每一台机器 × 每一个 agent** 同时成立：机器上有 JS 运行时（`npx`）、agent 的 ACP 包装包能取到并认证、远端 `dsh` 的 preset 与协议版本对得上。任何一环缺失，人看到的都是上面那种内部错误。

**决定**（你的原话）：「好像acp这套机制还是太难做了，适配也很难，全部移除吧，就用cmux + 自动命令resume这套吧」。

**换成了什么**：读存储 → **用 cmux 打开**（这个项目已有 workspace 就聚焦/加 tab，远端新建的按 `<别名>@<项目>` 命名）→ **自动敲那条 resume 命令**；cmux 拒绝时**先问**，绝不偷偷开第二个终端。这条路只依赖**会话记录本身**，不依赖对面机器能跑什么。

菜单栏那半不是删掉，而是把「快捷回复气泡」换成**会话详情弹窗**：标题、代理、项目、目录、PID、运行时长、CPU/内存、模型、最近活动、`resumeCommand`、等待输入（`等确认`）、「正在打开…」、「打开失败：<原因>」，动作只有两个——「在 cmux 中打开」（op `session-open`）与「跳到 <label>」（op `session-focus`），没有按钮时把那句话写在原处。

**删掉的**：

| 位置 | 删掉的东西 |
| --- | --- |
| 文件 | `acp.js`、`chat.js`、`view.js`、`ops/chat.js`、`tools/acp-probe.mjs` |
| adapter | 5 家的 `acp` / `canAcp` 声明与契约校验 |
| 探针/机器 | `KNOWN_RUNTIMES`、`probe.runtimes`、每台机器的 `bin` 解释器目录（探测的 PATH 前缀、每条命令的前缀、`acpRemoteCommand`/`sshAcpSpawner`、面板输入框） |
| 宿主 | `shared.js` 的 `runtimeCheck`、`acpVerdict`、`chat-*` 四个 op、`stopAllChats` |
| 客户端 | composer dock、权限对话框、`.sh-acp-*` 样式、chat 相关词典 key |
| 菜单栏 | Swift 里的 `Chat*` 类型、气泡视图、菜单里的「对话/已结束的对话」块 |
| 测试 | `test/{acp,chat,chat-op,chat-remote,fake-acp,view}.mjs` |

**留下的行为（不能回归）**：远端 `clientOwned` 行没有终端方式，`blocked: {clientOwned, remote}` 只送事实、话由客户端说；「打开」优先 cmux、拒绝时先问；恰好一种方式时不再问「选哪个」，一种都没有时点击就地解释、**不发 op**；菜单栏命令只有 `refresh`/`environment`/`session-focus`/`session-open`，`chat-*` 一律按未知拒绝；op 回 `{ok:false}` 也算失败，并且要带上原因。

**测试**：移除后 14 个套件全绿。有数字的几个：`imports` 825→**692**、`environments` 124→**120**、`ssh` 33→**30**、`remote` 169→**162**、`render` 的两份词典 214→**198** key。`menubar` 的 Swift 段改成新契约：`--dump` 读回 `SESSION`/`SESSION2`/`OPEN`/`JUMP`/`BLOCKED`/`ENV`，`--dump-window` 读回 `TITLE`/`STATUS`/`DETAIL`/`OPEN`/`JUMP`/`NOTE`/`POPOVER`，弹窗渲染 **360x275**（只有一行动作时的高度）。

**辅助事实（别重复调研）**：插件**不能**成为顶层 DSH 会话的驱动者——loop 独占 `AgentFactory`（`setFactory` 已注册就抛）、`Agent` 只有 `{id}`、`agent/request` 只换 `LlmConfig` 供不了模型响应、输入框走 `sessionController.prompt`、只有 `subagents.registerProvider` 收得到 prompt。所以「在主输入框打字 → 这条会话回答」从来不是插件能做到的；这也是 ACP 这条路**即使跑通也不会像原生**的原因之一。

**参考**：完整实现留在 git 历史里，移除前的最后一个提交是 `feat: cmux 先定位已有工作区、拒绝时问人，并且能就地停掉一个会话`。判断经过与实测细节也写在插件 README 的「已移除：ACP」一节。

## 13. 阅读器里「还是没有」：应用交给模型的东西必须自己成一轮（**代码与自动化验收已完成**，重启后看一眼）

**怎么触发的**：你贴了一张阅读器的截图——那条 Codex 会话里，你的提问、Codex 的两次回答都在，唯独**「你选了什么」这件事本身看不见**，然后一句「还是没有啊」。

**先说结论（上一轮档案里已经查到的事实）**：那条 rollout 里 payload 是**逐字节在的**——第 112/113 行是一对合成调用 `untrusted_input`（`call_id: visualization_state_780ea4c1…`）与它的输出 `{"path":"…/conversation-ui-demo.html","state":{"project":"coffee","committed":true}}`。看不到的原因**不在记录，在插件**：`buildCodex` 只认 `response_item` + `payload.type === "message"`，这一对是 `function_call`/`function_call_output`，被整条过滤掉了；于是面板里就成了「模型凭空知道你选了什么」。

**三个方向，只有两个进会话**（这是这次顺带确认的边界，别再重复调研）：

| 方向 | 在记录里 | 形态 |
| --- | --- | --- |
| 组件/应用 → 模型 | ✅ 逐字节 | 合成 `function_call` + 输出 payload：`{path, state}`（组件状态）或 `{kind, source, text, structuredContent}`（MCP app 消息）；`metadata.user_input_order` 也在 |
| 工具 → 模型 | ✅ | `custom_tool_call` / `custom_tool_call_output`，`call_id` 对得上 |
| 宿主 ↔ 组件 RPC、组件 DOM、`privateContent` | ❌ 永远不是会话条目 | 只有**效果**进会话；投递本身是 best-effort（每次 `setWidgetState` 覆盖上一份、每个 (widget, field) 只留最近 100 份、总额 131072 字节），**丢掉的东西连痕迹都没有** |

**改了什么**：

| 位置 | 改动 |
| --- | --- |
| `shared.js` | 新增 `appContextHeading(source, at)` → `## App context · <source> · <时间>`（第三种 turn 的标题由这一处拼） |
| `sources/codex.js` | 认 `untrusted_input` 的调用→输出配对（`call_id` 记住、输出处消费，payload 被截断在 4000 字符内、一行 JSON）；`custom_tool_call` 出一行 `> tool: \`exec\``（与 Claude transcript 同一形状）；`reasoning` 与注入内容照旧不进正文 |
| `index.js` | `messagesFrom` 认第三种标题，产出 `{role:"context", source, at, text}`；单独一份时间戳只当时间、不当来源；`__test.messagesFrom` 导出给测试 |
| `client.js` | 阅读器有第三种说话人：标签「应用上下文 · 组件状态 / 应用消息」、自己的圆点色；**不会**被标成「你」，也不会算进 agent 的中间过程；词典 +3 key（两份共 200） |
| 测试 | 新增 `test/codex.mjs`（22 条：位置、内容、工具只留一行、reasoning/注入不泄、孤立输出与坏 JSON 不炸）；`test/render.mjs` 加了 context fixture 与「不许标成你 / payload 可读 / 两个代码块各归其位」；`test/smoke.mjs` 的独立推导同步学会第三种标题，并用 `__test.messagesFrom` 把规则逐条写在**文本**上（真实会话里可能一条都没有） |

**真实会话上验过**：拿那条 rollout 直接跑 `build()` —— 4207 字符、23 行工具调用、1 条应用上下文，位置正好落在两次回答之间：

```
## Assistant · 2026-10-08 21:28
（visualize 指令那一行）

## App context · visualization · 2026-10-08 21:29

```json
{"path":"/Users/zakl/.codex/visualizations/…/conversation-ui-demo.html","state":{"project":"coffee","committed":true}}
```
```

**还没做的**：重启 DSH + 刷新页面（宿主半边与 client.js 都动了），点开那条会话的「阅读这条会话」，确认那一轮在；顺带看 Codex 的 transcript 现在也有了 23 行 `> tool: \`exec\``（以前一行都没有）。

**测试**：15 个套件全绿（`cmux` / `codex` / `delete` / `environments` / `focus` / `imports` / `kill` / `menubar` / `pins` / `preview` / `reload` / `remote` / `render` / `smoke` / `ssh`）。有数字的：`imports` 692→**700**，`remote` 162，`ssh` 30，`render` 词典 **200** key。

---

---

## 仓库基建记录（非待办）

- 目录结构为 `plugins/<插件名>/`，每个插件自成一个包目录；**移动插件目录必须同时重新安装**，原因与步骤见根 [README](README.md)。
- Git 默认分支 `main`，SSH remote `git@github.com:ZAKLLL/dsh_plugins.git`
- 沿用 zakl_jvs 约定：`core.hooksPath=.githooks`（`commit-msg` 格式校验）、`commit.template=.gitmessage`、`.gitattributes` 强制 LF
- 开源协议 MIT（`LICENSE`、插件 `package.json` 的 `license` 字段）
- 仓库为 public；提交身份 `ZAKLLL <41239425+ZAKLLL@users.noreply.github.com>`
- **敏感信息审计结论：干净**。无凭证/密钥、无绝对路径、无邮箱、无内网地址；`.ref/`、`.research/`、`.dsh-session-hub/`、`plugins/*/node_modules/` 均已忽略。**后续提交请保持这一状态**（不要提交 token、真实会话转录、本机绝对路径）
