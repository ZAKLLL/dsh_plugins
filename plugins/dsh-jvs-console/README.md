# dsh-jvs-console · JVS 控制台

把 Zakl Agent 仓库（`~/zakl_jvs`）最常用的那几件事搬到 DSH 右侧边栏，不用再切终端：

- **状态一眼看**：`jvs status --json` 的分支、未提交改动、记忆/笔记/脚本/算法数量、最近记忆时间、系统与磁盘。
- **代理隧道直接开关**：`xy_proxy` 登记的所有隧道（`xy_pgt` / `xy_pgt_pre` / `xy_pgt_test` / `xy_redis`）各有绿点实时状态、本地端口与目标，可**启动 / 停止 / 重启**，也能一键复制连接 URL，或对全部隧道批量操作。
- **jvs 命令一键跑**：按 状态 / 记忆 / SSH / 其他 分组做成命令胶囊；最近点过的命令会记住（浏览器本地）。
- **小工具**
  - **快捷函数**：解析 `zaklshell` 注册的函数/别名及其注释描述（含 `#   用法:` 行），可搜索。**点一下弹窗执行** —— 填参数、回车、结果显示在弹窗里；`查看定义` 按钮保留原行为（等价 `zakl_shell show <名>`）。会启动交互式 Claude 会话的（`avpclaude` / `dclaude` / `jvs`）和内部函数（`_` 开头）标为不可执行，点击退回看定义。端口清理就走这里的 `kill_port`。
  - **文件**：今日记忆、记忆总览、`config/projects.json`、`AGENTS.md`、脚本控制台，一键在右侧栏打开（未创建的会置灰）。
  - **技能**：列出 `.agents/skills` 下每个技能，以及它在 `~/.claude/skills`、`~/.dsh/skills`、`~/.codex/skills` 的**软链接健康度**；点技能名看 `SKILL.md`，一个按钮重跑仓库自己的 `sync_skills_symlinks`。会指出四类异常：**真实目录遮蔽软链接**、指向别处、悬空、源不存在，并单列外部技能（不属于本仓库的）。

    目标清单**不在这里硬编码**：宿主执行 `bash -c '. lib/stats.sh; skills_sync_destinations'` 问仓库。这份列表曾被抄成三份（`lib/stats.sh`、`lib/doctor.sh`、本插件），抄漏的那份正是 Codex —— 现在只有 `lib/stats.sh` 一处定义，另两处都去问它。
- **6 秒自动刷新**隧道状态、60 秒刷新一次概览；可随时关闭自动刷新。

> 待办、Cron 两组，以及底部的自由命令输入框都已按要求移除；宿主侧白名单也移除了 `todo` / `cron`，两条命令现在会被直接拒绝（对应地，`~/zakl_jvs` 仓库里的 cron / todo 子系统也已整体删除）。

---

## 它做什么、不做什么

| 能力 | 说明 |
| --- | --- |
| 读取 | `jvs status --json`、`config/zsh/zaklshell`、`lsof` 端口探测 |
| 执行 | `jvs <allow-listed 子命令>`、`xy_proxy start/stop/restart [隧道名…]`、`zakl_shell show <名>`、`zaklshell` 里已登记的函数（含 `kill_port`） |
| 不执行 | `jvs agent` / `jvs -n`、`avpclaude` / `dclaude`（会把进程换成终端会话，在 HTTP 路由背后只会挂住，已在宿主侧拒绝）；`kill_port` 指向本 Harness 进程时也拒绝 |
| 不写入 | 插件自身不改仓库文件；只有你点的 `jvs` 子命令才会按原样改动仓库，等同终端里手敲 |

命令执行一律走 `execFile`（参数数组，不经 shell），因此输入里的 `;`、`|`、`$()` 只会被当成普通参数，不构成注入面；`xy_proxy` 这类 zsh 函数通过 `zsh -c 'source zaklshell; …'` 调用，隧道名与动作都在宿主侧按登记表校验后才拼进脚本。

---

## 结构

```
dsh-jvs-console/
├── index.js           # 宿主半边：解析隧道/函数/技能清单、跑 jvs/xy_proxy/lsof、暴露 /api/jvs-console
├── client.js          # 浏览器半边：右侧边栏 tab（状态 / 隧道 / 文件 / 端口 / 函数 / 技能 / 命令 / 输出）
├── cordis.patch.yml   # bundle patch：插入 jvs-console 这一行
├── icon.svg           # 插件管理页图标
├── locale/{en,zh}.json# 插件元信息（标题/描述）
└── test/harness.mjs   # 宿主半边的自测：假 ctx + 假路由，覆盖全部 op
```

宿主路由 `/api/jvs-console` 的 op：`overview`、`tunnels`、`tunnel`、`run`、`catalog`、`functions`、`function-show`、`function-run`、`files`、`skills`、`skill-show`、`skill-sync`。

函数的执行弹窗注册在 `shell.overlay`（不是侧栏内部）—— 右栏太窄且会裁剪自己的溢出，参数框加输出放进去会挤成一团。函数名在宿主侧按 `zaklshell` 解析结果校验，参数逐个 shell-quote，所以能进脚本的只有「已登记的函数名 + 字面参数」。

**`kill_port` 有一道额外的保险**：它输入即执行、没有预览，且 `lsof -ti tcp:<port>` 匹配任意连接状态。宿主会在执行前检查目标端口是不是**当前 Harness 进程自己**占着，是就直接拒绝 —— 否则 `kill_port 19387` 这一类笔误会把正在运行的面板连同会话一起打掉。这道保险原先在「端口清理」卡片里（卡片已按要求移除），现在挪到了 `function-run`。

技能的链接判定刻意与 [`lib/stats.sh`](~/zakl_jvs/lib/stats.sh) 里的 `sync_skills_symlinks()` 对齐：只认目标落在 `.agents/skills` 下的链接，别的（用户自建、外部仓库）一律算「外部技能」，绝不动。`skill-sync` 不是另写一份逻辑，而是 `source lib/stats.sh; sync_skills_symlinks`，所以面板和 `jvs status` 不可能跑偏。

命令目录与文件条目的文案用 Client 的 `LocalizedText`（`{ zh, en }`）下发，由 `ctx.locale.resolveText` 解析，避免宿主侧维护两套平行表。

---

## 安装与验证

安装到 DSH 的 `desktop` profile（`link:` 指向本目录，改代码即生效）：

```bash
dsh plugin --profile desktop add plugins/dsh-jvs-console
```

> ⚠️ **客户端改动会实时生效，宿主改动不会**，这一点很容易误判。`client.js` 由 client HMR 推给页面，改完界面立刻变；而 `index.js` 的模块代码没有热重载（`dsh-hmr` 的 `root: []` 表示模块根不参与监听），宿主会一直跑**第一次 import 的那份代码**。
>
> 所以「界面已经是新版、但某个按钮报 `unknown op: xxx`」不是插件坏了，是**宿主的代数旧了**。判断依据就是报错里那句 `— host answers: …` 列出的 op 列表。**刷新页面没用，必须完全退出并重新打开 DSH**，宿主才会加载当前的 `index.js`。右键边栏的「+」→ 选择 **JVS 控制台** 即可打开。

宿主半边可以脱离 DSH 单独验证：

```bash
node plugins/dsh-jvs-console/test/harness.mjs
```

它会打印命令目录、隧道清单、`jvs status` 概览、一次 `jvs status --env` 输出、文件清单、解析出的快捷函数、一次 `function-show`，以及被拒绝的 `jvs agent` / 未知道具 / 非法端口的返回。
