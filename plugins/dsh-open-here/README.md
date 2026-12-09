# dsh-open-here · 把目录打开成 DSH 工作区

`code .` 的 DSH 版：在任意终端目录敲 `dso`，正在运行的 DSH 桌面版就切到那个目录的工作区。

```bash
dso            # 当前目录
dso ~/rea      # 指定目录
```

工作区名就是目录名；已经是工作区的路径只切换、不重复登记，新路径会新建一个并复用/开一个空会话。

---

## 为什么不是一个 shell 函数就够了

DSH 桌面版今天没有「从命令行打开目录」的入口：`dsh` CLI 只认 profile（`web` / `tui` / `headless`，没有任何 workspace/cwd 参数），桌面版只注册了 `dsh://open`（仅聚焦窗口），GUI 前端也没有 URL 路由。

真正能切工作区的两个服务都在**浏览器**里：

| 服务 | 方法 | 作用 |
| --- | --- | --- |
| `workspaces` | `list.getSnapshot().items` / `create({ path })` | 按路径查表、没有就登记 |
| `uiWorkspace` | `openWorkspace(id)` | 把它推到屏幕上（复用空会话，没有就开一个） |

配方照抄 `dsh-session-hub` 的「在 DSH 打开」，不是新发明的。

宿主侧够不着这两个服务；而 `/api` 路由又全部被启动 token + 签名 cookie 挡着（实测从终端 `curl POST /api/jvs-console` → `401 unauthorized`），所以 shell 也调不到宿主。两头都不通，只剩一条路：**shell 留纸条，浏览器去取**。

```
dso <目录>
  └─ 写 ~/.dsh/open-here/requests/<ts>.req（内容就是绝对路径）
  └─ open -a "DeepSeek Harness"      # 没开就拉起，开着就聚焦

Host 半边（index.js）  ── fs.watch 收件箱，命中就唤醒挂起的长轮询
Browser 半边（client.js）── 取到路径 → 查表/登记 → openWorkspace → report
```

## 两个由实测决定的设计

- **长轮询，不用定时器。** 第一版每 800ms 轮询一次，实测这个渲染进程**即使窗口在最前，定时器也被节流到约 1 次/分钟**，`dso` 能晾一分钟。挂起的 `fetch` 不是定时器——宿主一拿到请求就回，实测端到端 **0.6 秒**。
- **循环和监听器属于模块，不属于某一代。** 一个没有任何 UI 贡献的行，在组合重新组装后不会被再次物化，所以放在 `ctx.effect` 里的东西会随那一代一起死。服务面（faces）由新的一代刷新，换代时**不清空**。

## 排查

`~/.dsh/open-here/state.json`：

| 字段 | 含义 |
| --- | --- |
| `polls` / `lastPollAt` | 浏览器半边最近一次取件时间；不涨＝它没在轮询 |
| `lastRequest` | 最近被取走的请求（路径 + 写入时间） |
| `lastReport` | 客户端的处理结果：`reused` / `created` / `error`（带 workspaceId 或错误） |
| `errors` | 宿主侧丢弃请求的原因（相对路径、已删除、超过 10 分钟等） |

## 安装

```jsonc
// ~/.dsh/profiles/desktop/package.json
"dependencies": { "dsh-open-here": "link:/Users/zakl/projects/dsh_plugins/plugins/dsh-open-here" },
"dsh": { "profile": { "bundles": [ /* … */ "dsh-open-here" ] } }
```

profile 已开 HMR（`root: [".", /Users/zakl/projects/dsh_plugins/plugins]`），改完无需重启；浏览器半边跟着热更，必要时刷新一次页面。
