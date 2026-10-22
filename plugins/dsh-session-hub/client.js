/**
 * dsh-session-hub — Client half.
 *
 * Three contributions, one story:
 *
 *   sidebar.footer.action        the entry beside Settings
 *   shell.overlay                the full-screen Session Hub panel
 *   conversation.composer.dock   a session-scoped bridge that hands the panel the
 *                                live composer's `inputActions`, so "continue"
 *                                can put the transcript into the current draft
 *
 * Data comes from the Host half over the shared `/api` Fetch route.
 *
 * @module dsh-session-hub/client
 */

window.__ModuleLoader__.load({
  id: "dsh-session-hub",
  factory(require) {
    const React = require("react");
    const h = React.createElement;

    const NS = "session-hub";
    const ROUTE = "/api/session-hub";
    const STYLE_ID = "dsh-session-hub/client.css";
    /** The right-Sidebar tab type's identity; also the key its body and chip use. */
    const TAB_ID = "dsh-session-hub";
    /** Rows a group shows before "show more". */
    const PAGE_SIZE = 10;

    /* ---------------------------------------------------------------- *
     * Dictionaries
     * ---------------------------------------------------------------- */

    const DICT_EN = {
      entry: "Agents Session Manager",
      title: "Agents Session Manager",
      tab: "Agents Session Manager",
      modeList: "List",
      lastActive: "Last activity",
      guide: "Every coding-agent session on this machine, draggable into the composer.",
      subtitle: "Every coding-agent session on this machine, across every project.",
      close: "Close",
      refresh: "Refresh",
      refreshing: "Scanning…",
      search: "Search titles, projects, session ids…",
      groupProject: "By project",
      groupAgent: "By agent",
      groupFlat: "Ungrouped",
      all: "All",
      empty: "No sessions match.",
      emptyHint: "Sessions appear here once an agent has written one to disk.",
      continue: "Continue here",
      continuing: "Preparing…",
      openOriginal: "Open in {agent}",
      openInDsh: "Open in DSH",
      resumeIn: "Resume in {terminal}",
      opened: "Resumed in {terminal}",
      cmuxFailedTitle: "cmux could not open it",
      cmuxFailedBody: "cmux answered:",
      useNative: "Open in Terminal.app",
      typeInTab: "Type it into this window's terminal",
      copied: "Resume command copied",
      manual: "Run this in a terminal",
      running: "running",
      onlyRunning: "Running only",
      menubar: "Status bar",
      menubarHint:
        "Show the running sessions in the macOS menu bar. Off by default — turning it on starts a small helper process, and the choice is remembered.",
      menubarStarting: "Starting…",
      menubarFailed: "The status bar could not start: {message}",
      menubarNotice: "Running the previous helper build: {message}",
      noComposer: "Open a conversation first — the draft lives in the composer.",
      dragHint: "Drag a card into the composer to hand its history to the agent.",
      inserted: "Session reference added to the draft — press Enter to send.",
      insertRefused: "The composer would not take the reference. Copy it from here:",
      failed: "Failed: {message}",
      count: "{n} sessions",
      countOf: "{n} of {total}",
      partial: "partially read",
      messages: "{n} messages",
      messagesPlus: "{n}+ messages",
      updated: "updated {when}",
      showHint: "Drag into the composer, or use Continue here.",
      collapse: "Collapse this group",
      expand: "Expand this group",
      showMore: "Show more",
      showLess: "Show less",
      remove: "Delete session",
      deleting: "Deleting…",
      deleteTitle: "Delete this session?",
      deleteBody: "This removes the session from {agent}'s own store. It cannot be undone.",
      deleteRunning: "That agent is still running. Deleting a live session's log can break it.",
      deleteForce: "Delete anyway",
      deleteRemote: "This session lives on {label}. Whether its agent is still running cannot be checked from here.",
      deleteRemoteForce: "I understand — delete on {label} anyway",
      cancel: "Cancel",
      deleted: "Deleted from {agent}",
      expandTree: "Show {n} subagent sessions",
      collapseTree: "Hide subagent sessions",
      subagents: "{n} subagents",
      removeGroup: "Delete every session in this project",
      deleteGroupTitle: "Delete every session in this project?",
      deleteGroupBody: "Removes {n} sessions from each agent's own store. It cannot be undone.",
      deleteGroupRunning: "{n} of them are running and will be skipped.",
      alsoRunning: "Also delete the {n} running sessions",
      deleteGroupAction: "Delete {n} sessions",
      deletedMany: "Deleted {n} sessions, skipped {m}",
      pin: "Pin to the top",
      unpin: "Unpin",
      pinProject: "Pin this project to the top",
      unpinProject: "Unpin this project",
      live: "Live",
      liveRunning: "{n} running",
      liveIn: "in",
      liveOut: "out",
      liveNothing: "nothing reported yet",
      liveNoOutput: "no output yet",
      liveHookSource: "reported through a hook",
      liveStoreSource: "read from its own session store",
      liveIdle: "No agent is running right now",
      killSession: "Stop this agent",
      killTitle: "Stop this agent?",
      killBody: "Sends SIGTERM to {agent}'s process ({pid}). The agent gets to flush its own session store; a process may also ignore the signal.",
      killRemote: "That process runs on {label} — the signal goes there over ssh.",
      killAction: "Stop it",
      killing: "Stopping…",
      killed: "Sent SIGTERM to {agent}",
      reference: "Reference this session in the draft",
      focusIn: "Jump to the {terminal} window it is already running in",
      openInVscode: "Open this project in VS Code",
      detailModel: "Model",
      openWaysTitle: "Open this session",
      wayApp: "Open in {label}",
      wayTerminal: "Resume in a terminal",
      wayFocus: "Jump to {label}",
      wayFocusAny: "Jump to its window",
      modeListHint: "Every session found on this machine, grouped",
      modeLiveHint: "What the agents are doing right now",
      filterAllHint: "Do not filter by agent",
      filterAgentHint: "Only sessions from {label}",
      groupHint: "How sessions are grouped",
      onlyRunningHint: "Only agents that are running right now",
      moreHint: "Show {n} more",
      lessHint: "Collapse back to the first page",
      stepsCount: "{n} intermediate steps",
      compacted: "Context compacted here",
      showSummary: "Show what it was replaced with",
      hideSummary: "Hide the summary",
      collapsedTokens: "{n} tokens folded away",
      showSteps: "Show the working-out",
      hideSteps: "Hide the working-out",
      openedEditor: "Opened in {editor}",
      readSession: "Read this conversation",
      loading: "Loading…",
      you: "You",
      appContext: "App context",
      appContextWidget: "widget state",
      appContextApp: "app message",
      noTurns: "This session recorded no turns",
      truncatedNote: "Showing the newest turns of {n}",
      focused: "Switched to its {terminal} window",
      jumpNone: "Nowhere to jump: {message}",
      referenceNone: "This session has no store that can be referenced",
      liveHint: "Select a tile for detail",
      detailDir: "Directory",
      detailOpen: "Opening it",
      detailUptime: "Up for",
      detailCpu: "CPU",
      detailMem: "Memory",
      detailPid: "Process",
      detailTokens: "Tokens",
      detailWaiting: "Waiting",
      waitApproval: "Needs approval",
      waitTool: "Tool running",
      noWaiting: "Nothing blocked",
      noTokens: "none \u2014 this agent records no token usage",
      tokIn: "in",
      tokOut: "out",
      tokCache: "cache",
      tokTotal: "total",
      close: "Close",
      newSession: "Start a session in this project",
      spawnTitle: "Start a new session",
      spawnBody: "Pick the agent to run in {project}.",
      started: "Started {agent} in that project",
      startedDsh: "Opened a new DSH session there",
      noWorkspace: "DSH workspace registry or navigation is unavailable",
      liveCollapse: "Collapse the live preview",
      liveExpand: "Expand the live preview",
      configMode: "Config",
      environment: "Environment",
      environmentHint: "Which machine's sessions are shown.",
      envUnreachable: "{label} is unreachable",
      envBack: "Switch back to this machine",
      envConnecting: "Connecting to {label}…",
      envWaiting: "handing over to ssh…",
      envRetry: "Retry the connection",
      envProblems: "Some configured environments were rejected: {message}",
      envUnreachableMark: "unreachable",
      configTitle: "Agent configuration files",
      configHint: "Read and edit each agent's own config on the active environment.",
      configSelect: "Pick a file to read or edit.",
      configMissing: "not created yet",
      configSensitive: "holds keys",
      configReveal: "Reveal",
      configHide: "Hide",
      configSave: "Save",
      configSaving: "Saving…",
      configRevert: "Revert",
      configSaved: "Saved {name}",
      configBackup: "The previous version was kept at {path}",
      configUnsaved: "Unsaved changes",
      configReadOnly: "This file is {bytes} — too large to edit here",
      openNone: "Cannot open this session here: {message}",
      blockedOwned: "{agent} sessions are opened by {agent} on that machine — there is no terminal here to resume one in",
      blockedNothing: "There is nothing here that can open this session",
      typedInTerminal: "Typing it into this window's terminal",
      terminalFallback: "Could not type it into the terminal: {message}",
      hostsMode: "Machines",
      hostsTitle: "Machines",
      hostsHint: "Machines this panel can switch to for sessions and config files.",
      hostsAdd: "Add a machine",
      hostsAlias: "ssh alias, e.g. pro14uu",
      hostsLabel: "Display name (optional)",
      hostsHome: "Remote home (optional)",
      hostsDshHome: "Remote DSH home (optional)",
      hostsSave: "Save",
      hostsForget: "Forget",
      hostsEdit: "Edit",
      hostsTest: "Test",
      hostsUse: "Use",
      hostsInUse: "in use",
      hostsReachable: "reachable",
      hostsUnreachable: "unreachable",
      hostsSourceSsh: "from ~/.ssh/config",
      hostsSourceSaved: "added here",
      hostsSourcePublished: "published by another plugin",
      hostsSourceConfig: "from the plugin config",
      hostsSshPath: "Aliases come from {path}; nothing here edits that file.",
      hostsSaved: "Saved {alias}",
      hostsForgotten: "Forgot {alias}",
      hostsEmpty: "No machines yet. Add one above, or put an alias in ~/.ssh/config.",
    };

    const DICT_ZH = {
      entry: "Agents 会话管理",
      title: "Agents 会话管理",
      tab: "Agents 会话管理",
      modeList: "列表",
      lastActive: "最近交互",
      guide: "本机全部 coding agent 的会话，可拖进输入框交给我。",
      subtitle: "本机全部 coding agent 的会话，跨所有项目汇总在这里。",
      close: "关闭",
      refresh: "重新扫描",
      refreshing: "扫描中…",
      search: "搜索标题、项目、会话 id…",
      groupProject: "按项目",
      groupAgent: "按 agent",
      groupFlat: "不分组",
      all: "全部",
      empty: "没有匹配的会话。",
      emptyHint: "某个 agent 落盘会话后，这里就会出现。",
      continue: "在此续接",
      continuing: "准备中…",
      openOriginal: "用 {agent} 打开",
      openInDsh: "在 DSH 打开",
      resumeIn: "在 {terminal} 继续",
      opened: "已在 {terminal} 唤起",
      cmuxFailedTitle: "cmux 打不开这条会话",
      cmuxFailedBody: "cmux 的回答：",
      useNative: "用 Terminal.app 打开",
      typeInTab: "输进本窗口的终端",
      copied: "续接命令已复制",
      manual: "请在终端执行",
      running: "运行中",
      onlyRunning: "只看运行中",
      menubar: "状态栏",
      menubarHint: "在 macOS 菜单栏显示正在运行的会话。默认关闭；打开后会起一个小的助手进程，并且会记住这次选择。",
      menubarStarting: "启动中…",
      menubarFailed: "状态栏没能启动：{message}",
      menubarNotice: "正在运行上一版助手：{message}",
      noComposer: "请先打开一个对话——草稿住在输入框里。",
      dragHint: "把卡片拖进输入框，即可把会话原始文件引用交给当前 agent。",
      inserted: "会话引用已放进输入框，回车即可发送。",
      insertRefused: "输入框没有接受这条引用，可以直接从这里复制：",
      failed: "失败：{message}",
      count: "{n} 个会话",
      countOf: "{n} / {total}",
      partial: "仅读取了前缀",
      messages: "{n} 条消息",
      messagesPlus: "{n}+ 条消息",
      updated: "更新于 {when}",
      showHint: "拖进输入框，或点「在此续接」。",
      collapse: "收起该分组",
      expand: "展开该分组",
      showMore: "查看更多",
      showLess: "收起",
      remove: "删除会话",
      deleting: "删除中…",
      deleteTitle: "删除这个会话？",
      deleteBody: "这会从 {agent} 自己的存储里删除该会话，无法撤销。",
      deleteRunning: "该 agent 仍在运行。删除运行中会话的日志可能让它出错。",
      deleteForce: "仍然删除",
      deleteRemote: "这条会话在 {label} 上。它那边的 agent 是否还在运行，从这里查不到。",
      deleteRemoteForce: "我知道——仍然在 {label} 上删除",
      cancel: "取消",
      deleted: "已从 {agent} 删除",
      expandTree: "展开 {n} 个子代理会话",
      collapseTree: "收起子代理会话",
      subagents: "{n} 个子代理",
      removeGroup: "删除该项目下的全部会话",
      deleteGroupTitle: "删除这个项目下的全部会话？",
      deleteGroupBody: "会从各 agent 自己的存储中删除 {n} 个会话，无法撤销。",
      deleteGroupRunning: "其中 {n} 个正在运行，默认跳过。",
      alsoRunning: "同时删除这 {n} 个运行中的会话",
      deleteGroupAction: "删除 {n} 个会话",
      deletedMany: "已删除 {n} 个，跳过 {m} 个",
      pin: "置顶",
      unpin: "取消置顶",
      pinProject: "置顶该项目",
      unpinProject: "取消置顶该项目",
      live: "实时",
      liveRunning: "{n} 个运行中",
      liveIn: "输入",
      liveOut: "输出",
      liveNothing: "暂无内容",
      liveNoOutput: "还没有输出",
      liveHookSource: "由 hook 上报",
      liveStoreSource: "从它自己的会话记录读取",
      liveIdle: "目前没有 agent 在运行",
      killSession: "结束这个 agent",
      killTitle: "结束这个 agent？",
      killBody: "会给 {agent} 的进程（{pid}）发 SIGTERM。agent 有机会把自己的会话记录落盘；进程也可能忽略这个信号。",
      killRemote: "这个进程跑在 {label} 上——信号会通过 ssh 发到那边。",
      killAction: "结束它",
      killing: "正在结束…",
      killed: "已向 {agent} 发出 SIGTERM",
      reference: "把这条会话引用进草稿",
      focusIn: "跳到它正在运行的 {terminal} 窗口",
      openInVscode: "用 VS Code 打开这个项目",
      detailModel: "模型",
      openWaysTitle: "打开方式",
      wayApp: "用 {label} 打开",
      wayTerminal: "在终端里继续",
      wayFocus: "跳到 {label}",
      wayFocusAny: "跳到它的窗口",
      modeListHint: "这台机器上找到的全部会话，按组列出",
      modeLiveHint: "各个 agent 此刻在做什么",
      filterAllHint: "不按 agent 筛选",
      filterAgentHint: "只看 {label} 的会话",
      groupHint: "会话的分组方式",
      onlyRunningHint: "只看此刻正在运行的 agent",
      moreHint: "再显示 {n} 条",
      lessHint: "收起到第一页",
      stepsCount: "{n} 条中间过程",
      compacted: "上下文在此被压缩",
      showSummary: "查看压缩后替换成了什么",
      hideSummary: "收起摘要",
      collapsedTokens: "折叠了 {n} tokens",
      showSteps: "展开中间过程",
      hideSteps: "收起中间过程",
      openedEditor: "已在 {editor} 中打开",
      readSession: "阅读这条会话",
      loading: "加载中…",
      you: "你",
      appContext: "应用上下文",
      appContextWidget: "组件状态",
      appContextApp: "应用消息",
      noTurns: "这条会话没有记录任何发言",
      truncatedNote: "只显示最新的若干轮（共 {n} 轮）",
      focused: "已切换到它的 {terminal} 窗口",
      jumpNone: "跳不过去：{message}",
      referenceNone: "这条会话没有可作为引用目标的存储",
      liveHint: "点方块看详情",
      detailDir: "目录",
      detailOpen: "打开方式",
      detailUptime: "运行时长",
      detailCpu: "CPU",
      detailMem: "内存",
      detailPid: "进程",
      detailTokens: "Token 用量",
      detailWaiting: "等待中",
      waitApproval: "等确认",
      waitTool: "工具进行中",
      noWaiting: "没有阻塞",
      noTokens: "无 —— 该 agent 不记录 token 用量",
      tokIn: "输入",
      tokOut: "输出",
      tokCache: "缓存",
      tokTotal: "合计",
      close: "关闭",
      newSession: "在该项目新建会话",
      spawnTitle: "新建会话",
      spawnBody: "选择要在 {project} 里运行的 agent。",
      started: "已在该项目启动 {agent}",
      startedDsh: "已在那里打开一个新的 DSH 会话",
      noWorkspace: "DSH 工作区注册表或导航不可用",
      liveCollapse: "收起实时预览",
      liveExpand: "展开实时预览",
      configMode: "配置",
      environment: "环境",
      environmentHint: "当前显示哪台机器的会话。",
      envUnreachable: "{label} 连不上",
      envBack: "切回本机",
      envConnecting: "正在连接 {label}…",
      envWaiting: "交给 ssh…",
      envRetry: "重试连接",
      envProblems: "有环境配置被拒绝：{message}",
      envUnreachableMark: "连不上",
      configTitle: "Agent 配置文件",
      configHint: "在当前环境下直接读写各 agent 自己的配置文件。",
      configSelect: "选择一个文件进行查看或编辑。",
      configMissing: "尚未创建",
      configSensitive: "含密钥",
      configReveal: "显示",
      configHide: "隐藏",
      configSave: "保存",
      configSaving: "保存中…",
      configRevert: "还原",
      configSaved: "已保存 {name}",
      configBackup: "旧版本已备份到 {path}",
      configUnsaved: "有未保存的修改",
      configReadOnly: "该文件 {bytes}，太大，不在这里编辑",
      openNone: "无法在这里打开这条会话：{message}",
      blockedOwned: "{agent} 会话由那台机器上的 {agent} 自己打开，终端里没法续接",
      blockedNothing: "这里没有能打开这条会话的方式",
      typedInTerminal: "已输入到这个窗口的终端里",
      terminalFallback: "没能在终端里输入：{message}",
      hostsMode: "机器",
      hostsTitle: "远端机器",
      hostsHint: "面板可以切换过去看会话、改配置的机器。",
      hostsAdd: "添加机器",
      hostsAlias: "ssh 别名，例如 pro14uu",
      hostsLabel: "显示名（可选）",
      hostsHome: "远端 home（可选）",
      hostsDshHome: "远端 DSH home（可选）",
      hostsSave: "保存",
      hostsForget: "忘记",
      hostsEdit: "编辑",
      hostsTest: "测试",
      hostsUse: "用作环境",
      hostsInUse: "使用中",
      hostsReachable: "可连接",
      hostsUnreachable: "连不上",
      hostsSourceSsh: "来自 ~/.ssh/config",
      hostsSourceSaved: "在这里添加",
      hostsSourcePublished: "由其他插件发布",
      hostsSourceConfig: "来自插件配置",
      hostsSshPath: "别名来自 {path}；这里不会改那个文件。",
      hostsSaved: "已保存 {alias}",
      hostsForgotten: "已忘记 {alias}",
      hostsEmpty: "还没有机器。可以在上面添加，或往 ~/.ssh/config 里写一个别名。",
    };

    /* ---------------------------------------------------------------- *
     * Styles — theme tokens only, so light/dark follow the host
     * ---------------------------------------------------------------- */

    const CSS = `
.sh-entry{box-sizing:border-box;width:calc(100% + 4px);height:42px;color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;border:0;border-radius:12px;align-items:center;gap:8px;margin:0 -2px;padding:0 10px 0 8px;font-family:inherit;font-size:14px;line-height:22px;display:flex;overflow:hidden}
.sh-entry:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sh-entry-rail{border-radius:50%;flex:none;justify-content:center;gap:0;width:36px;height:36px;margin:0;padding:0}
.sh-entry-label{text-align:left;white-space:nowrap;text-overflow:ellipsis;flex:auto;min-width:0;overflow:hidden}
.sh-badge{font-variant-numeric:tabular-nums;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);border-radius:999px;flex:none;padding:0 6px;font-size:10px;line-height:16px}
.sh-backdrop{z-index:200;background:var(--dsw-alias-bg-mask-1,#00000073);justify-content:center;align-items:center;display:flex;position:fixed;inset:0}
.sh-card{box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);width:min(1180px,100vw - 32px);height:calc(100% - 80px);box-shadow:var(--dsw-shadow-lv3,0 12px 32px #0006);color:var(--dsw-alias-label-primary);border-radius:12px;flex-direction:column;padding:16px 18px 14px;font-size:13px;display:flex;overflow:hidden}
.sh-head{flex-wrap:wrap;flex:none;align-items:center;gap:10px;margin-bottom:12px;display:flex}
.sh-title{white-space:nowrap;font-size:15px;font-weight:600}
.sh-sub{color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0;font-size:12px}
.sh-btn{font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);cursor:pointer;border-radius:8px;flex:none;align-items:center;gap:5px;padding:4px 10px;font-size:12px;display:inline-flex}
.sh-btn:hover:enabled{border-color:var(--dsw-alias-label-secondary)}
.sh-btn:disabled{opacity:.45;cursor:default}
.sh-icon{width:26px;height:26px;justify-content:center;padding:0}
.sh-close{width:28px;height:28px;justify-content:center;padding:0;margin-left:auto}
.sh-tools{flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px;display:flex}
.sh-search{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);min-width:140px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;outline:none;flex:1 1 230px;padding:5px 10px;font-size:12px}
.sh-search:focus{border-color:var(--dsw-alias-label-secondary)}
.sh-search::placeholder{color:var(--dsw-alias-label-secondary)}
.sh-chips{flex-wrap:wrap;gap:6px;display:flex}
.sh-chip{border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;white-space:nowrap;background:0 0;border-radius:999px;align-items:baseline;gap:5px;padding:2px 10px;font-size:11px;line-height:1.5;display:inline-flex}
.sh-chip:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-secondary)}
.sh-chip-on,.sh-chip-on:hover{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:#0000}
.sh-chip-n{font-variant-numeric:tabular-nums;opacity:.65;font-size:10px}
.sh-scroll{scrollbar-gutter:stable;flex:auto;min-height:0;padding-right:8px;overflow-y:auto}
.sh-slot{flex-direction:column}
.sh-rowlist>*+*{margin-top:2px}
/* The header row has to be a flex line of its own: without it the head button,
   being block-level, takes the full width and pushes its controls onto a second
   line instead of sitting beside the project name. */
.sh-group{align-items:center;padding:0 4px 0 0;display:flex}
.sh-group-head{box-sizing:border-box;border-radius:var(--dsw-radius-md,8px);height:34px;cursor:pointer;user-select:none;color:var(--dsw-alias-label-primary);align-items:center;gap:6px;padding:0 8px;display:flex;flex:1 1 auto;min-width:0;background:0 0;border:0;font:inherit;text-align:left}
.sh-group-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sh-group-actions{flex:none;align-items:center;gap:2px;display:none;margin-left:4px}
.sh-group:hover .sh-group-actions{display:inline-flex}
.sh-group-name{text-overflow:ellipsis;white-space:nowrap;min-width:0;font-size:14px;line-height:20px;font-weight:600;flex:1;overflow:hidden}
.sh-group-count{color:var(--dsw-alias-label-tertiary);flex:none;font-size:10px;line-height:16px;font-variant-numeric:tabular-nums}
.sh-group-time{color:var(--dsw-alias-label-secondary);flex:none;font-variant-numeric:tabular-nums;font-size:11px;line-height:16px;margin-right:2px}
.sh-group-arrow{transition:transform .15s var(--ds-ease-in-out,ease);color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary));flex:none;display:inline-flex}
.sh-group-arrow-open{transform:rotate(90deg)}
.sh-group-folder{color:var(--dsw-alias-label-tertiary);flex:none;display:inline-flex}
.sh-row{box-sizing:border-box;border-radius:var(--dsw-radius-md,8px);padding:0 4px 0 8px;cursor:grab;user-select:none;color:var(--dsw-alias-label-primary);align-items:center;gap:6px;display:flex;height:32px}
.sh-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sh-row-slot{width:16px;height:20px;flex:none;justify-content:center;align-items:center;display:inline-flex}
.sh-caret-cell{width:14px;height:20px;flex:none;justify-content:center;align-items:center;display:inline-flex}
.sh-caret-btn{border:0;background:0 0;cursor:pointer;width:14px;height:20px;color:var(--dsw-alias-label-tertiary);justify-content:center;align-items:center;padding:0;display:inline-flex}
.sh-caret-btn:hover{color:var(--dsw-alias-label-primary)}
.sh-pin-cell{width:16px;height:20px;flex:none;justify-content:center;align-items:center;display:inline-flex}
.sh-pin-btn{border:0;background:0 0;cursor:pointer;width:16px;height:20px;color:var(--dsw-alias-label-tertiary);opacity:0;justify-content:center;align-items:center;padding:0;display:inline-flex}
.sh-row:hover .sh-pin-btn{opacity:1}
.sh-pin-btn:hover{color:var(--dsw-alias-label-primary)}
.sh-pin-on,.sh-pin-on:hover{opacity:1;color:var(--dsw-alias-state-business-primary)}
.sh-pin-mark{color:var(--dsw-alias-state-business-primary);flex:none;display:inline-flex;margin-left:-2px}
.sh-sub-count{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);border-radius:999px;flex:none;padding:0 5px;font-size:9px;line-height:14px;font-variant-numeric:tabular-nums}
.sh-agent-dot{border-radius:50%;width:7px;height:7px;flex:none}
.sh-agent-dot-dsh{background:var(--color-blue-500);color:var(--color-blue-500)}
.sh-agent-dot-claude{background:#d97757;color:#d97757}
.sh-agent-dot-codex{background:var(--color-green-500);color:var(--color-green-500)}
.sh-agent-dot-gemini{background:#7b6cff;color:#7b6cff}
.sh-agent-dot-pi{background:#e879a6;color:#e879a6}
.sh-agent-dot-opencode{background:#06b6d4;color:#06b6d4}
.sh-dot-running{animation:sh-pulse 2.2s ease-out infinite}
@keyframes sh-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,currentColor 55%,transparent)}70%{box-shadow:0 0 0 5px transparent}100%{box-shadow:0 0 0 0 transparent}}
.sh-row-title{text-overflow:ellipsis;white-space:nowrap;min-width:0;font-size:14px;line-height:20px;flex:1;overflow:hidden}
.sh-row-model{color:var(--dsw-alias-label-secondary);flex:none;font-size:10px;max-width:112px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sh-agent-tag{border-radius:var(--dsw-radius-xs);color:var(--dsw-alias-label-primary-inverted);flex:none;font-size:9px;font-weight:600;line-height:15px;padding:0 4px;letter-spacing:.02em}
.sh-row-time{color:var(--dsw-alias-label-tertiary);flex:none;font-variant-numeric:tabular-nums;font-size:10px;line-height:16px}
.sh-row-actions{flex:none;align-items:center;gap:2px;display:none}
.sh-row:hover .sh-row-actions{display:inline-flex}
.sh-row:hover .sh-row-time{display:none}
.sh-icon-btn{border-radius:var(--dsw-radius-xs,4px);cursor:pointer;width:22px;height:22px;color:var(--dsw-alias-label-tertiary);background:0 0;border:0;flex:none;justify-content:center;align-items:center;padding:0;display:inline-flex}
.sh-icon-btn:hover:enabled{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.sh-icon-btn:disabled{opacity:.4;cursor:default}
.sh-icon-btn-danger:hover:enabled{color:var(--dsw-alias-state-error-primary)}
.sh-more{border-radius:var(--dsw-radius-md,8px);width:100%;height:28px;margin-top:2px;cursor:pointer;text-align:left;color:var(--dsw-alias-label-tertiary);background:0 0;border:0;align-items:center;gap:6px;padding:0 8px 0 28px;font:inherit;font-size:12px;display:flex}
.sh-more:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.sh-dialog{box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);width:min(520px,100vw - 48px);box-shadow:var(--dsw-shadow-lv3,0 12px 32px #0006);color:var(--dsw-alias-label-primary);border-radius:12px;flex-direction:column;gap:12px;padding:18px 20px 16px;font-size:13px;display:flex}
.sh-dialog-title{font-size:15px;font-weight:600}
.sh-dialog-session{align-items:center;gap:8px;min-width:0;display:flex}
.sh-dialog-meta{color:var(--dsw-alias-label-secondary);font-size:12px}
.sh-dialog-path{font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);color:var(--dsw-alias-label-tertiary);word-break:break-all;background:var(--dsw-alias-bg-layer-2);border-radius:6px;padding:6px 8px;font-size:11px;line-height:16px}
.sh-dialog-warn{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.sh-dialog-danger{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}
.sh-dialog-check{color:var(--dsw-alias-label-primary);cursor:pointer;align-items:center;gap:7px;font-size:12px;line-height:18px;display:flex}
.sh-dialog-check input{accent-color:var(--dsw-alias-state-error-primary);margin:0}
.sh-spawn-list{flex-direction:column;gap:5px;display:flex}
.sh-spawn-btn{justify-content:flex-start;gap:8px;padding:8px 11px;font-size:13px}
.sh-dialog-actions{justify-content:flex-end;gap:8px;display:flex}
.sh-danger{color:var(--dsw-alias-state-error-primary)}
.sh-danger-strong,.sh-danger-strong:hover:enabled{background:var(--dsw-alias-state-error-primary);border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}
.sh-danger-strong:hover:enabled{opacity:.88}
.sh-spacer{flex:auto}
.sh-empty{color:var(--dsw-alias-label-secondary);text-align:center;padding:44px 12px;font-size:12px;line-height:1.7}
.sh-foot{color:var(--dsw-alias-label-secondary);border-top:1px solid var(--dsw-alias-border-l2);flex:none;align-items:center;gap:10px;margin-top:10px;padding-top:9px;font-size:11px;display:flex}
.sh-toggle{cursor:pointer;user-select:none;color:var(--dsw-alias-label-tertiary);flex:none;align-items:center;gap:5px;display:inline-flex;white-space:nowrap}
.sh-toggle:hover{color:var(--dsw-alias-label-primary)}
.sh-toggle input{accent-color:var(--dsw-alias-button-primary-fill);cursor:pointer;margin:0;width:12px;height:12px}
.sh-toggle input:disabled{cursor:default}
.sh-toggle-on,.sh-toggle-on:hover{color:var(--dsw-alias-label-primary)}
.sh-toast{background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-2));border:1px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-shadow-lv3,0 8px 24px #0004);color:var(--dsw-alias-label-primary);border-radius:999px;flex:none;padding:4px 12px;font-size:11px}
.sh-toast-error{color:var(--dsw-alias-state-error-primary,inherit)}
.sh-tab-title{align-items:center;gap:6px;min-width:0;display:flex}
.sh-tab-title-label{white-space:nowrap;text-overflow:ellipsis;min-width:0;overflow:hidden}
.sh-sidebar{box-sizing:border-box;color:var(--dsw-alias-label-primary);flex-direction:column;height:100%;min-height:0;padding:10px 12px;font-size:13px;display:flex;overflow:hidden}
.sh-sidebar .sh-head{margin-bottom:9px}
.sh-sidebar .sh-scroll{padding-right:4px}
.sh-sidebar .sh-rowlist{padding-bottom:10px}
.sh-sidebar .sh-foot{flex-wrap:wrap;gap:6px}
.sh-modes{gap:6px;margin-bottom:10px;flex:none;display:flex}
.sh-lp-dot{background:var(--color-green-500);border-radius:50%;flex:none;width:7px;height:7px;animation:sh-pulse 2.2s ease-out infinite;color:var(--color-green-500)}
.sh-lp-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,10px);flex-direction:column;gap:5px;padding:8px 10px;display:flex}
.sh-lp-card+.sh-lp-card{margin-top:8px}
.sh-lp-card-head{align-items:center;gap:6px;min-width:0;display:flex}
.sh-lp-actions{flex:none;align-items:center;gap:2px;display:inline-flex}
.sh-lp-agent{color:var(--dsw-alias-label-primary);white-space:nowrap;flex:none}
.sh-lp-proj{color:var(--dsw-alias-label-tertiary);white-space:nowrap;flex:none}
.sh-lp-line{display:flex;gap:7px;min-width:0}
.sh-lp-k{color:var(--dsw-alias-label-tertiary);text-transform:uppercase;letter-spacing:.05em;flex:none;min-width:24px;font-size:10px;padding-top:2px}
.sh-lp-v{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;min-width:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:6;overflow:hidden;white-space:pre-wrap}
.sh-lp-kind{color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary));font-size:10px}
.sh-lp-title{color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;font-weight:600;overflow-wrap:anywhere}
.sh-lp-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.sh-live-detail{margin-top:8px}
.sh-tiles{gap:8px;display:grid;grid-template-columns:repeat(auto-fill,minmax(152px,1fr))}
.sh-tile{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);cursor:pointer;color:inherit;font:inherit;text-align:left;flex-direction:column;gap:4px;padding:9px 10px;min-height:100px;display:flex;overflow:hidden}
.sh-tile:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sh-tile:focus-visible{outline:2px solid var(--color-blue-500);outline-offset:1px}
.sh-tile-on{border-color:var(--color-blue-500)}
.sh-tile-wait{border-color:var(--dsw-alias-state-error-primary)}
.sh-tile-agent{color:var(--dsw-alias-label-primary);font-size:11px;line-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sh-tile-head{align-items:center;gap:5px;min-width:0;display:flex}
.sh-tile-title{color:var(--dsw-alias-label-primary);font-size:12px;line-height:16px;min-width:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;white-space:normal}
.sh-tile-proj{color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.sh-tile-res{color:var(--dsw-alias-label-secondary);align-items:center;gap:4px;min-width:0;font-size:10px;line-height:13px;font-variant-numeric:tabular-nums;display:flex;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sh-tile-res-sep{color:var(--dsw-alias-label-tertiary);flex:none}
.sh-tile-foot{margin-top:auto;align-items:center;gap:5px;display:flex;min-width:0}
.sh-tile .sh-icon-btn{width:18px;height:18px}
.sh-row-title-open{cursor:pointer}
.sh-row-title-open:hover{text-decoration:underline}
.sh-row-title-open:focus-visible{outline:2px solid var(--color-blue-500);outline-offset:1px;border-radius:var(--dsw-radius-xs)}
.sh-read{max-width:min(720px,92vw);width:100%;max-height:84vh;flex-direction:column;padding:0;display:flex;overflow:hidden}
.sh-read-head{align-items:center;gap:8px;padding:12px 16px;display:flex;min-width:0;flex:none;border-bottom:1px solid var(--dsw-alias-border-l2)}
.sh-read-title{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.sh-read-model{color:var(--dsw-alias-label-tertiary);flex:none;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:34%}
.sh-read-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;flex-direction:column;gap:14px;padding:14px 16px 18px;display:flex}
.sh-read-note{color:var(--dsw-alias-label-tertiary);font-size:11px;text-align:center}
.sh-turn-group{flex-direction:column;gap:8px;display:flex;min-width:0}
.sh-compacted{border-left:2px solid var(--dsw-alias-state-business-primary,var(--color-blue-500));padding-left:9px}
.sh-compacted-label{color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:600}
.sh-compacted-count{color:var(--dsw-alias-label-tertiary);flex:none;font-size:10px;font-variant-numeric:tabular-nums}
.sh-turn-compacted .sh-turn-body{border-left:0;padding-left:0}
.sh-turn-compacted .sh-turn-text{color:var(--dsw-alias-label-tertiary)}
.sh-card-ways{width:min(420px,100vw - 32px)}
/* A floating picker: no dimming, no full-height card, just a panel near the
   control that was clicked. Fixed positioning because it lives in the overlay. */
.sh-backdrop-clear{background:0 0}
.sh-pop{position:fixed;width:min(364px,100vw - 24px);height:auto;max-height:calc(100vh - 24px);overflow:auto;padding:12px 13px 11px;gap:0}
.sh-pop-title{font-size:13.5px}
.sh-pop .sh-head{gap:8px;margin-bottom:9px;flex-wrap:nowrap}
.sh-pop .sh-way{padding:8px 10px;font-size:12.5px}
.sh-ways{flex-direction:column;gap:6px;display:flex}
.sh-way{font:inherit;color:var(--dsw-alias-label-primary);background:0 0;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;cursor:pointer;align-items:center;gap:8px;padding:9px 11px;font-size:12.5px;display:flex;text-align:left}
.sh-way:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.sh-way:disabled{opacity:.5;cursor:default}
.sh-way-label{flex:1;min-width:0}
.sh-way-id{color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px}
.sh-ways-note{margin-top:2px;line-height:1.5}
.sh-steps-toggle{border:0;background:0 0;color:var(--dsw-alias-label-tertiary);cursor:pointer;font:inherit;align-items:center;gap:5px;padding:2px 0;display:flex;font-size:11px;text-align:left}
.sh-steps-toggle:hover{color:var(--dsw-alias-label-secondary)}
.sh-steps-toggle:focus-visible{outline:2px solid var(--color-blue-500);outline-offset:2px;border-radius:var(--dsw-radius-xs)}
.sh-turn{flex-direction:column;gap:5px;display:flex;min-width:0}
.sh-turn-head{align-items:center;gap:6px;display:flex}
.sh-turn-dot{border-radius:50%;flex:none;width:6px;height:6px}
.sh-turn-dot-user{background:var(--color-blue-500)}
.sh-turn-dot-assistant{background:var(--color-green-500)}
.sh-turn-dot-context{background:var(--dsw-alias-state-business-primary,var(--color-blue-500))}
.sh-turn-who{color:var(--dsw-alias-label-tertiary);font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.06em}
.sh-turn-at{color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary));flex:none;font-variant-numeric:tabular-nums;font-size:10px}
.sh-turn-body{flex-direction:column;gap:5px;min-width:0;display:flex;padding-left:12px}
.sh-turn-text{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.5px;line-height:19px}
.sh-turn-text>.sh-md-p:first-child{margin-top:0}
.sh-turn-text>.sh-md-p:last-child{margin-bottom:0}
.sh-md-p{margin:6px 0;white-space:pre-wrap}
.sh-md-h{color:var(--dsw-alias-label-primary);font-weight:600;margin:10px 0 4px}
.sh-md-h1{font-size:15px}
.sh-md-h2{font-size:14px}
.sh-md-h3{font-size:13px}
.sh-md-h4,.sh-md-h5,.sh-md-h6{color:var(--dsw-alias-label-secondary);font-size:12.5px}
.sh-md-code{background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-xs);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;padding:1px 4px}
.sh-md-pre{background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-xs);margin:7px 0;overflow:hidden}
.sh-md-lang{color:var(--dsw-alias-label-secondary);display:block;font-size:10px;padding:3px 8px}
.sh-md-pre>pre{margin:0;overflow-x:auto;padding:7px 9px;white-space:pre}
.sh-md-pre code{background:0 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;padding:0}
.sh-md-list{margin:5px 0;padding-left:18px}
.sh-md-list>li{margin:2px 0}
.sh-md-quote{border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);margin:6px 0;padding-left:9px;white-space:pre-wrap}
.sh-md-hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:9px 0}
.sh-md-table-wrap{margin:7px 0;overflow-x:auto}
.sh-md-table{border-collapse:collapse;font-size:11.5px;width:100%}
.sh-md-table th,.sh-md-table td{border:1px solid var(--dsw-alias-border-l1);padding:3px 7px;text-align:left;vertical-align:top}
.sh-md-table th{background:var(--dsw-alias-bg-layer-2);font-weight:600}
.sh-md-link{color:var(--dsw-alias-brand-primary);text-decoration:underline}
.sh-turn-user .sh-turn-body{border-left:2px solid var(--color-blue-500);padding-left:11px}
.sh-turn-user .sh-turn-text{color:var(--dsw-alias-label-primary)}
.sh-turn-assistant .sh-turn-body{border-left:2px solid var(--dsw-alias-border-l2);padding-left:11px}
.sh-turn-assistant .sh-turn-text{color:var(--dsw-alias-label-secondary)}
.sh-turn-tool{align-self:flex-start;max-width:100%;background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-xs);color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;line-height:16px;padding:1px 7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sh-tile-time{color:var(--dsw-alias-label-secondary);flex:none;font-variant-numeric:tabular-nums;font-size:10px;line-height:14px}
.sh-tile-badge{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-xs);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:9px;line-height:13px;padding:0 4px}
.sh-tile-badge-wait{color:var(--dsw-alias-state-error-primary)}
/* The at-sign for the reference action: text, not an icon, so it cannot be
   mistaken for another verb. */
.sh-at{font-size:13px;font-weight:600;line-height:1}
/* The environment switcher. Only rendered when a remote is configured; it sits
   directly under the head so the answer to "which machine is this" is never
   below the fold. */
.sh-env{flex:none;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;display:flex}
.sh-env-label{color:var(--dsw-alias-label-tertiary);flex:none;font-size:10.5px;line-height:16px;text-transform:uppercase;letter-spacing:.06em}
.sh-env .sh-chips{flex-wrap:wrap}
.sh-env-progress{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;flex-basis:100%;flex-direction:column;gap:4px;padding:7px 10px;display:flex}
.sh-env-progress-head{color:var(--dsw-alias-label-primary);align-items:center;gap:7px;font-size:11.5px;font-weight:600;display:flex}
.sh-env-spinner{border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);border-radius:50%;width:11px;height:11px;flex:none;animation:sh-spin .8s linear infinite}
@keyframes sh-spin{to{transform:rotate(360deg)}}
.sh-env-log{flex-direction:column;gap:1px;max-height:120px;overflow-y:auto;display:flex}
.sh-env-log-line{color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;line-height:1.5;word-break:break-all}
.sh-env-log-error{color:var(--dsw-alias-state-error-primary)}
.sh-env-log-ok{color:var(--dsw-alias-state-success-primary)}
.sh-env-log-at{color:var(--dsw-alias-label-tertiary);margin-right:6px}
.sh-env-warn{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;color:var(--dsw-alias-label-primary);flex-basis:100%;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;font-size:11.5px;display:flex}
.sh-env-warn-text{color:var(--dsw-alias-state-error-primary);font-weight:600;flex:none}
.sh-env-warn-detail{color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;min-width:0;flex:1 1 200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sh-env-problems{color:var(--dsw-alias-label-tertiary);flex-basis:100%;font-size:10.5px;line-height:1.5}
/* The config editor. A wider frame than the library panel: it holds a file. */
.sh-card-config{width:min(880px,100vw - 32px);height:min(760px,calc(100% - 80px))}
.sh-config{flex:auto;flex-direction:column;gap:8px;min-height:0;display:flex}
.sh-config-head{align-items:center;gap:8px;flex-wrap:wrap;display:flex}
.sh-config-name{color:var(--dsw-alias-label-primary);font-size:12.5px;font-weight:600}
.sh-config-agent,.sh-config-hint,.sh-config-size,.sh-config-absent,.sh-config-note{color:var(--dsw-alias-label-tertiary);font-size:11px}
.sh-config-hint{line-height:1.6}
.sh-config-path{color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;word-break:break-all}
.sh-config-error{color:var(--dsw-alias-state-error-primary);font-size:11.5px;line-height:1.6}
.sh-config-group{margin-bottom:10px}
.sh-config-agent-name{color:var(--dsw-alias-label-secondary);margin-bottom:4px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em}
.sh-config-file{font:inherit;color:var(--dsw-alias-label-primary);background:0 0;border:1px solid transparent;border-radius:8px;cursor:pointer;align-items:center;gap:8px;width:100%;padding:6px 9px;font-size:12px;display:flex;text-align:left}
.sh-config-file:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.sh-config-file-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sh-config-editor{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-radius:8px;outline:none;flex:auto;width:100%;min-height:280px;padding:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.6;resize:none;tab-size:2}
.sh-config-editor:focus{border-color:var(--dsw-alias-label-secondary)}
.sh-badge{border:1px solid var(--dsw-alias-border-l2);border-radius:999px;color:var(--dsw-alias-label-tertiary);flex:none;padding:1px 7px;font-size:10px;line-height:15px}
.sh-badge-warn{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.sh-btn-on{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.sh-card-config .sh-scroll{flex-direction:column;display:flex}
/* The machine manager. A row is a machine; each says where it came from, because
   "forget" on an alias a file owns would look broken otherwise. */
.sh-hosts{flex:auto;flex-direction:column;gap:8px;min-height:0;display:flex}
.sh-hosts-add{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;align-items:center;gap:8px;flex-wrap:wrap;padding:8px;display:flex}
.sh-hosts-fields{align-items:center;gap:6px;flex-wrap:wrap;display:flex}
.sh-hosts-fields .sh-search{flex:1 1 130px;min-width:110px}
.sh-hosts-add .sh-search{flex:1 1 150px;min-width:110px}
.sh-hosts-row{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;flex-wrap:wrap;align-items:center;gap:8px;padding:7px 9px;display:flex}
.sh-hosts-main{flex:1 1 240px;min-width:0}
.sh-hosts-line{align-items:center;gap:6px;flex-wrap:wrap;display:flex}
.sh-hosts-alias{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:var(--dsw-alias-label-secondary)}
.sh-hosts-on{color:var(--dsw-alias-label-primary);font-weight:600}
.sh-hosts-badge-on{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.sh-hosts-actions{align-items:center;gap:5px;flex-wrap:wrap;display:flex}
`;

    function installStyles() {
      if (typeof document === "undefined") return;
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(STYLE_ID)}]`) !== null) return;
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-session-hub";
      tag.dataset.pluginCss = STYLE_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }

    /* ---------------------------------------------------------------- *
     * Tiny external stores
     * ---------------------------------------------------------------- */

    function createStore(initial) {
      let snapshot = initial;
      const listeners = new Set();
      return {
        get: () => snapshot,
        set(next) {
          if (Object.is(next, snapshot)) return;
          snapshot = next;
          for (const listener of listeners) listener();
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    }

    /** Panel visibility. */
    const panel = createStore({ open: false, toast: null });
    /** The live composer of the session being viewed, published by the dock bridge. */
    const composer = createStore({ sessionId: null, inputActions: null });
    /** The session awaiting delete confirmation, shared by both entry points. */
    const confirming = createStore(null);
    /** The session whose turns are being read, shared by both entry points. */
    const reading = createStore(null);
    /** The project a new session is being started in, shared by both entry points. */
    const spawning = createStore(null);
    /** The row whose ways are being chosen, or null. */
    const ways = createStore(null);
    /**
     * A cmux call that refused, waiting for the person's answer.
     *
     * `{ action: "open"|"spawn", key, agent, cwd, command, reason, environment,
     * label, at }` — cmux is the transport this panel prefers, and when it says
     * no, opening Terminal.app anyway is a second window nobody asked for. The
     * answer here is what decides; nothing opens by itself.
     */
    const fallback = createStore(null);
    /** The running session awaiting a stop confirmation, or null. */
    const killing = createStore(null);
    /** Bumped after a destructive change so every mounted body reloads. */
    const revision = createStore(0);
    /**
     * Which machine the panel is pointed at, shared by every seat.
     *
     * It lives on the Host, not in `localStorage`, so the choice follows the
     * person between tabs and browsers rather than the tab. This store is only
     * the client's copy of it; the Host is the one that owns the answer.
     */
    const environment = createStore(null);
    /**
     * Whether the agent-config editor is open.
     *
     * Its own overlay rather than a mode inside the panel, because editing a file
     * wants width, and because it is reachable from the sidebar tab as well as
     * from the full-screen panel.
     */
    const configOpen = createStore(false);
    /**
     * Whether the machine manager is open.
     *
     * Its own overlay, and reachable with no remote configured at all: a switcher
     * that only appears once a machine exists could never be used to add the
     * first one.
     */
    const hostsOpen = createStore(false);

    let toastTimer = null;
    function say(message, error) {
      panel.set({ ...panel.get(), toast: { message, error: error === true } });
      if (toastTimer !== null) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => panel.set({ ...panel.get(), toast: null }), 4600);
    }

    /**
     * Report what became of a draft insertion.
     *
     * The old code said "inserted" whenever the API call returned, which is not
     * the same thing: the composer can refuse a caret insertion and the fallback
     * can replace an empty draft with nothing visible. A refusal is worth
     * showing — and worth showing the text itself, since then the person can
     * copy the reference instead of having no way forward.
     *
     * @param outcome - `"caret"`, `"replaced"`, or `"refused"` (see `insertIntoDraft`).
     * @param text - what was being inserted, for the refusal notice.
     */
    function reportInsertion(outcome, text, t, announce) {
      if (outcome !== "refused") {
        announce(t("inserted"));
        return;
      }
      console.warn("[dsh-session-hub] the composer refused the reference:", text);
      announce(`${t("insertRefused")}\n${text}`, true);
    }

    /** A stable no-op, so slot props never change identity between renders. */
    function noop() {}

    /* ---------------------------------------------------------------- *
     * Host transport
     * ---------------------------------------------------------------- */

    /** One request, with a refusal turned into a tagged error. */
    async function request(op, payload) {
      const response = await fetch(ROUTE, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, ...payload }),
      });
      // The body is read even for a failure status, and on purpose: the route
      // answers a server-side throw as `{ok:false, error}` with a 500, so the
      // actionable half arrives *in* that body. Throwing on the status alone is
      // what turned a Host-side throw into a toast that only said "HTTP 500".
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(body?.error ?? `session-hub ${op}: HTTP ${response.status}`);
      }
      if (body?.ok !== true) {
        // A Host that does not know this operation is a stale generation, so the
        // message names the operations it does know.
        const supported = Array.isArray(body?.supported) ? ` — host answers: ${body.supported.join(", ")}` : "";
        const error = new Error(`${body?.error ?? `session-hub ${op} failed`}${supported}`);
        // Why the Host said no, when it said more than a sentence. Only one code
        // changes what the caller should do (`connecting`), so only that one is
        // carried; everything else is an ordinary failure.
        if (typeof body?.code === "string") error.code = body.code;
        throw error;
      }
      return body;
    }

    /**
     * Wait until the machine that is being dialled has answered.
     *
     * Bounded on purpose: a machine that never answers is still a failure, and
     * the probe has its own ssh timeouts long before this matters.
     */
    async function waitForEnvironment() {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const status = await request("environment", { action: "status" }).catch(() => null);
        if (status === null || status.active?.checking !== true) return;
      }
    }

    /**
     * One op, with the one retry that keeps a switch from looking like a failure.
     *
     * A store operation that lands while a machine is being dialled is refused
     * **on purpose** — this machine's store must never be shown under another
     * machine's name — with the Host's marker `resolving pro14…`. But a reader
     * that fired in that window showed it as a red 「失败：resolving pro14…」
     * directly under a banner still saying 「正在连接 pro14…」: two messages, one
     * of them wrong, for a machine that was answering normally. So an operation
     * refused for *that* reason waits for the answer the panel is already
     * waiting for and asks once more. Measured on `pro14`: the wait is the
     * machine's own ssh time (28s there), and the retry then succeeds.
     *
     * Asking again is safe for a write as much as for a read: a refused
     * operation never ran (`environmentGuard` answers before the handler), so
     * this is not a retry of something that may already have happened.
     */
    async function hub(op, payload, options = {}) {
      try {
        return await request(op, payload);
      } catch (error) {
        if (error?.code !== "connecting" || options.waited === true) throw error;
        await waitForEnvironment();
        return hub(op, payload, { waited: true });
      }
    }

    /**
     * The active environment, and the ones it can be switched to.
     *
     * `problems` is merged rather than replaced: a probe answers without the
     * config diagnostics, and dropping them would make a rejected host disappear
     * from the warning the moment someone retried a connection.
     */
    async function loadEnvironment(force) {
      const result = await hub("environment", force === true ? { action: "probe" } : { action: "list" });
      const next = { ...(environment.get() ?? {}), ...result };
      environment.set(next);
      return next;
    }

    /**
     * Move every seat to another machine.
     *
     * The revision bump is the load-bearing part: every list, preview and reader
     * on screen was the previous environment's data, and re-rendering them from
     * the old snapshot under the new machine's name is exactly the misattribution
     * the switcher exists to prevent.
     */
    async function switchEnvironment(id) {
      const result = await hub("environment", { action: "set", id });
      environment.set({ ...(environment.get() ?? {}), ...result });
      revision.set(revision.get() + 1);
      return result;
    }

    /**
     * Is the panel pointed at a machine that has not answered yet?
     *
     * The third state, between "here" and "broken": the click lands at once and
     * the answer takes as long as that machine's ssh takes. Nothing that reads a
     * store may run in that window, and nothing may call it a failure either —
     * which is what turned the Host's internal marker `resolving pro14…` into a
     * red 「失败：resolving pro14…」 under a banner saying 「正在连接 pro14…」.
     */
    function isConnecting() {
      return environment.get()?.active?.checking === true;
    }

    /** The banner's own sentence, for anywhere else that has to say it. */
    function connectingCopy(t) {
      const snapshot = environment.get() ?? {};
      const active = snapshot.active ?? null;
      const label =
        (snapshot.environments ?? []).find((entry) => entry.id === active?.id)?.label ?? active?.label ?? active?.id;
      return t("envConnecting", { label });
    }

    /* ---------------------------------------------------------------- *
     * Formatting
     * ---------------------------------------------------------------- */

    function formatBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return "—";
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
      return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    }

    function formatWhen(ms, now) {
      if (!Number.isFinite(ms) || ms <= 0) return "—";
      const delta = Math.max(0, now - ms);
      const minute = 60000;
      if (delta < minute) return "now";
      if (delta < 60 * minute) return `${Math.floor(delta / minute)}m`;
      if (delta < 24 * 60 * minute) return `${Math.floor(delta / (60 * minute))}h`;
      if (delta < 30 * 24 * 60 * minute) return `${Math.floor(delta / (24 * 60 * minute))}d`;
      return new Date(ms).toISOString().slice(0, 10);
    }

    /**
     * Why a row has nothing that can open it, in the panel's own words.
     *
     * The Host sends facts, not a sentence: that an application-owned session on
     * another machine has no window here to open it in. The wording is here
     * because this is where the language lives — the Host has no locale.
     */
    function blockedMessage(card, t) {
      const blocked = card?.blocked;
      if (blocked === null || blocked === undefined) return null;
      const parts = [];
      if (blocked.clientOwned === true && blocked.remote === true) {
        parts.push(t("blockedOwned", { agent: card.agentLabel }));
      }
      return parts.length === 0 ? t("blockedNothing") : parts.join("；");
    }

    /**
     * What the open action will do, for its tooltip.
     *
     * A session cmux is already running gets focused rather than resumed, so the
     * tooltip has to say which of the two it is — otherwise one icon means two
     * very different things.
     */
    function sessionOpenTitle(t, session) {
      // A row with nothing that can open it says so on the button itself: the
      // click still explains, but this is what teaches without one. And the DSH
      // shortcut is a *local* one — remotely that session belongs to the other
      // machine's DSH, so "open in DSH" there is the same lie in miniature.
      const blocked = blockedMessage(session, t);
      if (blocked !== null) return blocked;
      if (session.agent === "dsh") {
        // Which DSH it is decides what the button means, and the ways say it
        // without asking anything: the terminal way is the *local* hand-off to
        // the DSH window. A DSH row without one is on another machine, and
        // `blockedMessage` has already spoken for it — this is the belt to that
        // brace, for a Host that reported no ways at all.
        const ids = (Array.isArray(session.ways) ? session.ways : []).map((way) => way.id);
        if (ids.includes("terminal")) return t("openInDsh");
        return t("blockedNothing");
      }
      if (typeof session.surfaceId === "string" && session.surfaceId !== "") return t("focusIn", { terminal: "cmux" });
      return [t("resumeIn", { terminal: "cmux" }), session.resumeCommand].filter(Boolean).join(" — ");
    }

    /**
     * Group a flat message list into turns.
     *
     * A turn is one user request plus everything the agent did about it. Only the
     * last agent message is the answer; the ones before it are the working-out —
     * narration between tool calls, which is what makes a long session unreadable
     * when every message is laid out flat.
     */
    function groupTurns(messages) {
      const turns = [];
      let current = null;
      for (const message of messages) {
        // Anything that is not the agent's own output opens a turn: a request,
        // or a compaction marker — which is a boundary in its own right.
        const opens = message.role !== "assistant";
        if (opens || current === null) {
          current = { lead: opens ? message : null, steps: [] };
          turns.push(current);
          if (!opens) current.steps.push(message);
          continue;
        }
        current.steps.push(message);
      }
      return turns;
    }

    /** A link we are willing to make clickable. */
    const MD_SCHEME = /^(https?:\/\/|mailto:)/i;

    /**
     * Inline markdown, as React nodes.
     *
     * Deliberately nodes rather than an HTML string: a transcript holds whatever
     * the session quoted, and building elements means none of it can ever become
     * markup. Same reason a link with any other scheme is shown as plain text.
     */
    function mdInline(text, keyBase) {
      const nodes = [];
      const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~]+~~)|(\*[^*]+\*)|(_[^_]+_)|(\[[^\]]+\]\([^)\s]+\))/g;
      let last = 0;
      let index = 0;
      let match = pattern.exec(text);
      while (match !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index));
        const token = match[0];
        const key = `${keyBase}-${index++}`;
        if (token.startsWith("`")) {
          nodes.push(h("code", { key, className: "sh-md-code" }, token.slice(1, -1)));
        } else if (token.startsWith("**")) {
          nodes.push(h("strong", { key }, token.slice(2, -2)));
        } else if (token.startsWith("~~")) {
          nodes.push(h("del", { key }, token.slice(2, -2)));
        } else if (token.startsWith("*") || token.startsWith("_")) {
          nodes.push(h("em", { key }, token.slice(1, -1)));
        } else {
          const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
          if (link === null) nodes.push(token);
          else if (!MD_SCHEME.test(link[2])) nodes.push(link[1]);
          else {
            nodes.push(
              h("a", { key, className: "sh-md-link", href: link[2], target: "_blank", rel: "noreferrer" }, link[1]),
            );
          }
        }
        last = match.index + token.length;
        match = pattern.exec(text);
      }
      if (last < text.length) nodes.push(text.slice(last));
      return nodes;
    }

    /**
     * Block markdown, as React nodes.
     *
     * Covers what agents actually write: fenced code, headings, lists, quotes,
     * tables, rules, paragraphs. Anything it does not recognise stays as text,
     * so a construct it does not know is merely unstyled rather than lost.
     */
    function mdBlocks(text) {
      const lines = String(text ?? "").split("\n");
      const out = [];
      let i = 0;
      let key = 0;
      const next = () => `md${key++}`;
      while (i < lines.length) {
        const line = lines[i];

        const fence = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/.exec(line);
        if (fence !== null) {
          const body = [];
          i += 1;
          while (i < lines.length && !/^\s*(```|~~~)\s*$/.test(lines[i])) {
            body.push(lines[i]);
            i += 1;
          }
          if (i < lines.length) i += 1;
          const id = next();
          out.push(
            h(
              "div",
              { key: id, className: "sh-md-pre" },
              fence[2] !== "" && h("span", { className: "sh-md-lang" }, fence[2]),
              h("pre", {}, h("code", {}, body.join("\n"))),
            ),
          );
          continue;
        }

        const heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading !== null) {
          const id = next();
          out.push(h("div", { key: id, className: `sh-md-h sh-md-h${heading[1].length}` }, mdInline(heading[2], id)));
          i += 1;
          continue;
        }

        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
          out.push(h("hr", { key: next(), className: "sh-md-hr" }));
          i += 1;
          continue;
        }

        // A table needs its separator row to be a table at all.
        if (line.includes("|") && /^\s*\|?[\s:|-]*\|[\s:|-]*$/.test(lines[i + 1] ?? "") && /-/.test(lines[i + 1] ?? "")) {
          const cells = (row) =>
            row.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((cell) => cell.trim());
          const head = cells(line);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
            rows.push(cells(lines[i]));
            i += 1;
          }
          const id = next();
          out.push(
            h(
              "div",
              { key: id, className: "sh-md-table-wrap" },
              h(
                "table",
                { className: "sh-md-table" },
                h("thead", {}, h("tr", {}, head.map((cell, c) => h("th", { key: c }, mdInline(cell, `${id}-h${c}`))))),
                h(
                  "tbody",
                  {},
                  rows.map((row, r) =>
                    h("tr", { key: r }, row.map((cell, c) => h("td", { key: c }, mdInline(cell, `${id}-r${r}c${c}`)))),
                  ),
                ),
              ),
            ),
          );
          continue;
        }

        const bullet = /^\s*([-*+])\s+(.*)$/.exec(line);
        const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
        if (bullet !== null || numbered !== null) {
          const ordered = numbered !== null;
          const items = [];
          while (i < lines.length) {
            const one = ordered ? /^\s*\d+[.)]\s+(.*)$/.exec(lines[i]) : /^\s*[-*+]\s+(.*)$/.exec(lines[i]);
            if (one === null) break;
            const id = next();
            items.push(h("li", { key: id }, mdInline(one[1], id)));
            i += 1;
          }
          out.push(h(ordered ? "ol" : "ul", { key: next(), className: "sh-md-list" }, items));
          continue;
        }

        if (/^\s*>\s?/.test(line)) {
          const quoted = [];
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
            quoted.push(lines[i].replace(/^\s*>\s?/, ""));
            i += 1;
          }
          const id = next();
          out.push(h("div", { key: id, className: "sh-md-quote" }, mdInline(quoted.join("\n"), id)));
          continue;
        }

        if (line.trim() === "") {
          i += 1;
          continue;
        }

        const paragraph = [];
        while (i < lines.length && lines[i].trim() !== "" && !/^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```|~~~)/.test(lines[i])) {
          paragraph.push(lines[i]);
          i += 1;
        }
        const id = next();
        out.push(h("p", { key: id, className: "sh-md-p" }, mdInline(paragraph.join("\n"), id)));
      }
      return out;
    }

    /**
     * Break one turn into what was said and what was run.
     *
     * The transcripts carry five times as many `> tool: …` lines as turns — 216
     * against 43 in one session here — and interleaved with the prose they turn
     * the reader into a wall of call names. Pulling them out is the difference
     * between reading a conversation and reading a log.
     */
    function turnParts(text) {
      const blocks = [];
      let prose = null;
      for (const line of String(text ?? "").split("\n")) {
        const call = /^>\s*tool:\s*(.*)$/.exec(line);
        if (call !== null) {
          if (prose !== null) {
            blocks.push({ kind: "text", text: prose.join("\n").trim() });
            prose = null;
          }
          blocks.push({ kind: "tool", text: call[1].replace(/^`|`$/g, "") });
          continue;
        }
        if (prose === null) prose = [];
        prose.push(line);
      }
      if (prose !== null) blocks.push({ kind: "text", text: prose.join("\n").trim() });
      return blocks.filter((block) => block.kind === "tool" || block.text !== "");
    }

    /** A running time, kept coarse: 3s / 4m / 2h 10m / 1d 3h. */
    function formatDuration(ms) {
      if (!Number.isFinite(ms) || ms < 0) return "\u2014";
      const seconds = Math.floor(ms / 1000);
      if (seconds < 60) return `${seconds}s`;
      const minutes = Math.floor(seconds / 60);
      if (minutes < 60) return `${minutes}m`;
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
      const days = Math.floor(hours / 24);
      return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
    }

    /** Token counts compactly: 812 / 4.7k / 1.2M. */
    function formatTokens(value) {
      if (!Number.isFinite(value) || value <= 0) return "0";
      if (value < 1000) return String(value);
      if (value < 1000000) return `${(value / 1000).toFixed(value < 10000 ? 1 : 0)}k`;
      return `${(value / 1000000).toFixed(1)}M`;
    }

    /** CPU percentage, one decimal — the process table's own resolution. */
    function formatCpu(percent) {
      return Number.isFinite(percent) ? `${percent.toFixed(1)}%` : "\u2014";
    }

    /**
     * Resident memory, kept coarse. The process table reports kilobytes on both
     * platforms, so the only real decision is where to stop counting bytes.
     */
    function formatMemory(kb) {
      if (!Number.isFinite(kb) || kb <= 0) return "\u2014";
      if (kb < 1024) return `${Math.round(kb)} KB`;
      if (kb < 1024 * 1024) return `${Math.round(kb / 1024)} MB`;
      return `${(kb / (1024 * 1024)).toFixed(1)} GB`;
    }

    function slugify(text, max = 40) {
      const flat = String(text ?? "")
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-+|-+$/g, "");
      return (flat.slice(0, max) || "session").toLowerCase();
    }

    /** The containing directory — what a DSH delete actually removes. */
    function parentOf(path) {
      const cut = String(path).lastIndexOf("/");
      return cut > 0 ? String(path).slice(0, cut) : String(path);
    }

    /* ---------------------------------------------------------------- *
     * Components
     * ---------------------------------------------------------------- */

    function HubIcon(props) {
      const size = props?.size ?? 16;
      return h(
        "svg",
        {
          viewBox: "0 0 24 24",
          width: size,
          height: size,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.7,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": true,
          style: { flex: "none", display: "block" },
        },
        h("rect", { x: 2.5, y: 4, width: 19, height: 13, rx: 2.5 }),
        h("path", { d: "M2.5 8.5h19" }),
        h("path", { d: "M6 11.5h5M6 13.8h8" }),
        h("path", { d: "M11 17v3.5l2.6-1.6" }),
      );
    }

    /** The sidebar entry that opens the panel. */
    function makeEntry(t) {
      return function Entry(props) {
        const wide = props?.wide === true;
        return h(
          "button",
          {
            type: "button",
            className: wide ? "sh-entry" : "sh-entry sh-entry-rail",
            title: t("entry"),
            "aria-label": t("entry"),
            onClick: () => panel.set({ ...panel.get(), open: !panel.get().open }),
          },
          h(HubIcon, { size: wide ? 16 : 18 }),
          wide && h("span", { className: "sh-entry-label" }, t("entry")),
        );
      };
    }

    /** One session card: draggable, with the two continuation verbs. */
    /** Small inline glyphs — this plugin draws its own controls, per the host's rules. */
    function ChevronIcon() {
      return h("svg", { viewBox: "0 0 16 16", width: 12, height: 12, fill: "currentColor", "aria-hidden": true },
        h("path", { d: "M6 3.5 10.5 8 6 12.5z" }));
    }

    function FolderIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 15, height: 15, fill: "none", stroke: "currentColor",
        strokeWidth: 1.4, strokeLinejoin: "round", "aria-hidden": true,
      }, h("path", { d: "M1.9 4.3c0-.72.58-1.3 1.3-1.3h2.63l1.4 1.62h5.57c.72 0 1.3.58 1.3 1.3v5.78c0 .72-.58 1.3-1.3 1.3H3.2c-.72 0-1.3-.58-1.3-1.3z" }));
    }

    function ContinueIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor",
        strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
      },
        h("path", { d: "M8 2.6v7.1" }),
        h("path", { d: "M4.8 6.7 8 9.9l3.2-3.2" }),
        h("path", { d: "M2.9 13.3h10.2" }));
    }

    /**
     * The agent, as a short tag in the row head.
     *
     * Its name used to sit as plain text beside the hover actions, where it read
     * as a stray label among the icons. The tag borrows the agent's own colour —
     * deliberately only the `sh-agent-dot-<agent>` class, which sets nothing but
     * `background` and `color`, so the palette stays in one place.
     *
     * The text is the agent id itself: it is already short and recognisable, so a
     * second abbreviation table on top of it would be one more thing to keep in
     * step with the adapters for no gain.
     */
    function AgentTag({ card, t }) {
      return h(
        "span",
        {
          className: `sh-agent-tag sh-agent-dot-${card.agent}`,
          title: card.agentLabel,
        },
        card.agent,
      );
    }

    /** Angle brackets: the universal "open in an editor". */
    function CodeIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor",
        strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
      },
        h("path", { d: "M5.7 4.2 2.5 8l3.2 3.8" }),
        h("path", { d: "M10.3 4.2 13.5 8l-3.2 3.8" }));
    }

    /**
     * A terminal window.
     *
     * This used to draw an arrow leaving an open box — which IS the share icon,
     * and read as one. The verb is "hand this session to the agent that owns
     * it", so the glyph is the thing that runs it: a window with a prompt in it.
     */
    function OpenIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor",
        strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
      },
        h("rect", { x: 1.9, y: 3.1, width: 12.2, height: 9.8, rx: 1.6 }),
        h("path", { d: "M4.9 6.6l1.7 1.7-1.7 1.7" }),
        h("path", { d: "M8.6 10h2.7" }));
    }

    function RefreshIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor",
        strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
      },
        h("path", { d: "M13.2 8a5.2 5.2 0 1 1-1.6-3.75" }),
        h("path", { d: "M13.4 2.4v3.3h-3.3" }));
    }

    function TrashIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor",
        strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
      },
        h("path", { d: "M2.9 4.4h10.2" }),
        h("path", { d: "M6.4 4.4V3.2c0-.44.36-.8.8-.8h1.6c.44 0 .8.36.8.8v1.2" }),
        h("path", { d: "M4.2 4.4l.6 8.1c.03.44.4.79.85.79h4.7c.45 0 .82-.35.85-.79l.6-8.1" }),
        h("path", { d: "M6.7 7v4M9.3 7v4" }));
    }

    function PlusIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor",
        strokeWidth: 1.6, strokeLinecap: "round", "aria-hidden": true,
      },
        h("path", { d: "M8 3.4v9.2" }),
        h("path", { d: "M3.4 8h9.2" }));
    }

    function CloseIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 13, height: 13, fill: "none", stroke: "currentColor",
        strokeWidth: 1.6, strokeLinecap: "round", "aria-hidden": true,
      },
        h("path", { d: "M4.2 4.2l7.6 7.6" }),
        h("path", { d: "M11.8 4.2l-7.6 7.6" }));
    }

    /**
     * A stop square.
     *
     * Round on purpose: `SIGTERM` is a request, not a kill, and a scissors or a
     * cross would promise an outcome the signal does not guarantee.
     */
    function StopIcon() {
      return h("svg", {
        viewBox: "0 0 16 16", width: 13, height: 13, fill: "none", stroke: "currentColor",
        strokeWidth: 1.5, "aria-hidden": true,
      },
        h("rect", { x: 3.6, y: 3.6, width: 8.8, height: 8.8, rx: 2.2 }));
    }

    /** The agents a project can start a session with, in a stable order. */
    const SPAWNABLE = [
      { id: "dsh", label: "DSH" },
      { id: "claude", label: "Claude Code" },
      { id: "codex", label: "Codex" },
      { id: "gemini", label: "Gemini CLI" },
      { id: "pi", label: "pi" },
      { id: "opencode", label: "opencode" },
    ];

    /**
     * A push-pin.
     *
     * The first version was a circle with a diagonal line — which is a magnifier,
     * and read as a search control. This is the Material `push_pin` silhouette,
     * outlined when unpinned and filled when pinned.
     */
    function PinIcon({ filled }) {
      return h(
        "svg",
        {
          viewBox: "0 0 24 24",
          width: 13,
          height: 13,
          fill: filled ? "currentColor" : "none",
          stroke: "currentColor",
          strokeWidth: filled ? 0 : 1.7,
          strokeLinejoin: "round",
          strokeLinecap: "round",
          "aria-hidden": true,
        },
        h("path", {
          d: "M16,9V4l1,0c0.55,0,1-0.45,1-1v0c0-0.55-0.45-1-1-1H7C6.45,2,6,2.45,6,3v0c0,0.55,0.45,1,1,1l1,0v5c0,1.66-1.34,3-3,3v2h5.97v7l1,1l1-1v-7H19v-2C17.34,12,16,10.66,16,9z",
        }),
      );
    }

    /**
     * One session row, laid out like the shipped workspace list: a 16px leading
     * slot carrying the agent colour and the live pulse, one ellipsized title,
     * and a right-aligned time that gives way to the hover actions.
     */

    /**
     * The text a session hands to the composer: the store path as an `@`
     * reference, plus the Host's prompt around it.
     *
     * One resolver for both verbs, because the `@` button and a drag are
     * supposed to produce the same thing — the person asked for exactly that,
     * and two copies of the fallback is how they drift. Module scope because the
     * drag hook needs it, and the hook is shared by the list and the live view.
     *
     * @param card - the session being handed over.
     * @param cached - the prefetched prompt, when a hover already fetched it.
     * @returns the prompt, the bare `@<path>` reference, or `""` when the card
     *   carries no path at all.
     */
    function handoffText(card, cached) {
      if (typeof cached === "string" && cached !== "") return cached;
      const path = typeof card?.file === "string" ? card.file : "";
      return path === "" ? "" : `@${path}`;
    }

    /**
     * Dragging a session out of the panel and into the composer.
     *
     * The payload is the session's **original store artifact** written as a
     * reference — `@<path>` plus the prompt that says what to do with it — so
     * the agent reads the conversation where its own agent wrote it. It is not
     * a transcript blob: a dropped `File` has no path (the browser never hands
     * one to a synthetic file), so the drop could only ever show a file name and
     * the agent had to parse an export instead of the real store.
     *
     * The Host resolves which artifact that is, because only the adapter knows
     * a dialect's answer — a `.jsonl`, a rollout, DSH's own frame directory.
     */
    function useSessionDrag({ card, transcriptCache, onDragState }) {
      /**
       * Fetch (and cache) that payload so `dragstart` can carry it.
       *
       * `dragstart` cannot await, so the fetch has to have finished before the
       * drag begins. Hover is the earliest signal; a press is the last one that
       * still leaves any time, and a focus is what a keyboard drag gets. Losing
       * the fetch is not fatal — `dragstart` still writes the path itself — so a
       * failed prefetch deletes the entry and the next hover retries.
       */
      const prefetch = React.useCallback(() => {
        if (transcriptCache.has(card.key)) return;
        transcriptCache.set(card.key, null);
        hub("handoff", { key: card.key })
          .then((result) => {
            if (typeof result?.prompt === "string" && result.prompt !== "") transcriptCache.set(card.key, result.prompt);
            else transcriptCache.delete(card.key);
          })
          .catch(() => transcriptCache.delete(card.key));
      }, [card.key, transcriptCache]);

      const onDragStart = React.useCallback(
        (event) => {
          // Clear the overlay's pointer events so the drop lands on the composer
          // underneath. Applied imperatively: re-rendering the drag source
          // mid-drag cancels the drag in some browsers.
          onDragState(true);

          const cached = transcriptCache.get(card.key);
          // The same resolver the `@` button uses, so the two verbs cannot drift:
          // prefetched prompt when the hover landed, otherwise the card's own
          // path as a bare reference. Never the old "history still loading"
          // placeholder — that handed the agent nothing to read.
          const text = handoffText(card, cached);

          try {
            event.dataTransfer.effectAllowed = "copy";
            // `text/plain` is the only representation this composer inserts
            // literally, and it is what every text-only drop target reads — so
            // the path is what travels here.
            event.dataTransfer.setData("text/plain", text);
            // Deliberately no `File` item: one would be added to the draft as an
            // attachment chip showing only its name, which is the behaviour this
            // replaces.
          } catch {
            /* A drop target outside this app still reads whatever it can. */
          }
        },
        [card, transcriptCache, onDragState],
      );

      const onDragEnd = React.useCallback(() => onDragState(false), [onDragState]);
      return { prefetch, onDragStart, onDragEnd };
    }

    function SessionRow({ card, t, onContinue, onReference, onOpen, onDelete, onToggleTree, onTogglePin, transcriptCache, onDragState, now, running, cmuxAvailable, showAgent, depth = 0, descendants = 0, open = false, pinned = false }) {
      const [busy, setBusy] = React.useState(false);
      const { prefetch, onDragStart, onDragEnd } = useSessionDrag({ card, transcriptCache, onDragState });

      const run = (operation) => async (event) => {
        setBusy(true);
        try {
          await operation(event);
        } finally {
          setBusy(false);
        }
      };

      // Which DSH it is comes from the row's own ways, the same way
      // `sessionOpenTitle` reads it: the terminal way is the *local* hand-off to
      // the DSH window.
      const wayIds = (Array.isArray(card.ways) ? card.ways : []).map((way) => way.id);
      const openTitle = blockedMessage(card, t) ?? (card.agent === "dsh"
        ? wayIds.includes("terminal")
          ? t("openInDsh")
          : t("blockedNothing")
        : [
            t("resumeIn", { terminal: cmuxAvailable ? "cmux" : "Terminal" }),
            card.resumeCommand,
          ].filter(Boolean).join(" — "));

      return h(
        "div",
        {
          className: "sh-row",
          draggable: true,
          onDragStart,
          onDragEnd,
          onPointerEnter: prefetch,
            onPointerDown: prefetch,
            onFocus: prefetch,
          // Subagents indent under the session that started them.
          style: depth > 0 ? { paddingLeft: `${4 + depth * 14}px` } : undefined,
          title: [`${card.agentLabel}`, card.cwd, card.partial ? t("partial") : null].filter(Boolean).join(" · "),
        },
        // A fixed disclosure cell keeps every title aligned, whether or not the
        // row has children.
        h(
          "span",
          { className: "sh-caret-cell" },
          descendants > 0 &&
            h(
              "button",
              {
                type: "button",
                className: "sh-caret-btn",
                onClick: () => onToggleTree(card.key),
                title: open ? t("collapseTree") : t("expandTree", { n: descendants }),
                "aria-expanded": open,
                "aria-label": open ? t("collapseTree") : t("expandTree", { n: descendants }),
              },
              h("span", { className: `sh-group-arrow${open ? " sh-group-arrow-open" : ""}`, "aria-hidden": true }, h(ChevronIcon)),
            ),
        ),
        h(
          "span",
          { className: "sh-row-slot" },
          h("span", {
            className: `sh-agent-dot sh-agent-dot-${card.agent}${running ? " sh-dot-running" : ""}`,
            title: running ? `${card.agentLabel} · ${t("running")}` : card.agentLabel,
            "aria-label": running ? `${card.agentLabel} ${t("running")}` : card.agentLabel,
            role: "img",
          }),
        ),
        showAgent && h(AgentTag, { card, t }),
        h(
          "span",
          {
            className: "sh-row-title sh-row-title-open",
            role: "button",
            tabIndex: 0,
            title: t("readSession"),
            onClick: () => reading.set({ key: card.key, title: card.title }),
            onKeyDown: (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              reading.set({ key: card.key, title: card.title });
            },
          },
          card.title,
        ),
        // Which model answered last. It sits with the row's other read-only
        // facts rather than in the action cluster, so it never competes with the
        // buttons for the eye.
        typeof card.model === "string" &&
          card.model !== "" &&
          h("span", { className: "sh-row-model", title: card.model }, card.model),
        // The pin cell is its own toggle: visible when pinned, or on hover when
        // not. That keeps a fourth icon out of the hover action row.
        h(
          "span",
          { className: "sh-pin-cell" },
          h(
            "button",
            {
              type: "button",
              className: `sh-pin-btn${pinned ? " sh-pin-on" : ""}`,
              onClick: () => onTogglePin(card),
              title: pinned ? t("unpin") : t("pin"),
              "aria-label": pinned ? t("unpin") : t("pin"),
              "aria-pressed": pinned,
            },
            h(PinIcon, { filled: pinned }),
          ),
        ),
        descendants > 0 && h("span", { className: "sh-sub-count", title: t("subagents", { n: descendants }) }, String(descendants)),
        h(
          "span",
          {
            className: "sh-row-time",
            title: card.updatedAt === null ? "" : new Date(card.updatedAt).toLocaleString(),
          },
          formatWhen(card.updatedAt, now),
        ),
        h(
          "span",
          { className: "sh-row-actions" },
          h(
            "button",
            {
              type: "button",
              className: "sh-icon-btn",
              disabled: busy,
              title: t("reference"),
              "aria-label": t("reference"),
              onClick: run(() => onReference(card)),
            },
            h("span", { className: "sh-at", "aria-hidden": true }, "@"),
          ),
          h(
            "button",
            { type: "button", className: "sh-icon-btn", disabled: busy, title: t("continue"), "aria-label": t("continue"), onClick: run(() => onContinue(card)) },
            h(ContinueIcon),
          ),
          h(
            "button",
            { type: "button", className: "sh-icon-btn", disabled: busy, title: openTitle, "aria-label": openTitle, onClick: run((event) => onOpen(card, event)) },
            h(OpenIcon),
          ),
          h(
            "button",
            {
              type: "button",
              className: "sh-icon-btn sh-icon-btn-danger",
              disabled: busy,
              title: t("remove"),
              "aria-label": t("remove"),
              onClick: () => onDelete(card),
            },
            h(TrashIcon),
          ),
        ),
      );
    }

    /** The full-screen panel. */
    function makeHub(ctx, t, faces) {
      const transcriptCache = new Map();
      const LivePanel = makeLivePanel(t);

      /**
       * Resolve the hand-off text through the Host, so the adapter names the
       * artifact. Falls back to the card's own path, which is the same path for
       * every agent whose store is a single file.
       */
      async function handoffThrough(card, cached = null) {
        try {
          const result = await hub("handoff", { key: card.key });
          return handoffText(card, result?.prompt ?? cached);
        } catch (caught) {
          console.warn("[dsh-session-hub] handoff failed, using the card path", caught);
          return handoffText(card, cached);
        }
      }

      /**
       * Write text into the composer's draft.
       *
       * `insertText` is caret-anchored and guarded: the public face takes the
       * span from `captureInsertion`, and the shell refuses it when the draft's
       * revision moved or the input machine is mid-adjudication. That refusal
       * used to be invisible — the whole-draft fallback ran, and when the draft
       * happened to be empty the person saw nothing at all. So: retry once with
       * a fresh span (the cheap case is a revision that moved between the two
       * calls), then fall back to replacing the draft outright, because losing
       * the text entirely is the one unacceptable outcome. The answer says which
       * one happened so the caller can tell "inserted at the caret" from
       * "replaced the draft", and can say so when neither worked.
       *
       * @returns `"caret"`, `"replaced"`, or `"refused"`.
       */
      function insertIntoDraft(actions, text) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const span = actions.captureInsertion();
            // A refusal is `false`; a runtime that answers asynchronously gives a
            // thenable. Both are truthy-checked the same way, so neither shape
            // can masquerade as success the way `=== true` did on a promise.
            const applied = actions.insertText(text, span);
            if (applied === true) return "caret";
            if (applied !== false && applied !== undefined && applied !== null && typeof applied.then === "function") {
              // Cannot await here without making every caller async; the promise
              // form is treated as accepted and the caller re-reads the draft.
              return "caret";
            }
          } catch (caught) {
            console.warn("[dsh-session-hub] insertText failed", caught);
          }
        }
        try {
          actions.setDraft(text);
          return "replaced";
        } catch (caught) {
          console.warn("[dsh-session-hub] setDraft failed", caught);
          return "refused";
        }
      }

      async function continueSession(card, composerFace, close) {
        const actions = composerFace?.inputActions ?? null;
        const liveSessionId = composerFace?.sessionId ?? null;
        if (actions === null || actions === undefined) {
          say(t("noComposer"), true);
          return;
        }
        try {
          const result = await hub("continue", { key: card.key, currentSessionId: liveSessionId });
          reportInsertion(insertIntoDraft(actions, result.prompt ?? ""), result.prompt ?? "", t, say);
          close();
        } catch (caught) {
          say(t("failed", { message: String(caught?.message ?? caught) }), true);
        }
      }

      /**
       * Write a reference to this session into the draft.
       *
       * The same payload a drag carries: the artifact path as an `@` reference
       * plus the prompt that says to read the original store and continue. A
       * native DSH session mention used to go in here instead, and it arrived as
       * plain text (`@[label](dsh-session:…)`) because a plugin gets
       * `insertText` and not the chip API — so the agent saw a label and no
       * path. Citing the store works for every agent, including DSH.
       */
      async function referenceSession(card, composerFace, close) {
        const actions = composerFace?.inputActions ?? null;
        if (actions === null || actions === undefined) {
          say(t("noComposer"), true);
          return;
        }
        try {
          const text = await handoffThrough(card);
          if (text === "") {
            say(t("referenceNone"), true);
            return;
          }
          reportInsertion(insertIntoDraft(actions, text), text, t, say);
          close();
        } catch (caught) {
          say(t("failed", { message: String(caught?.message ?? caught) }), true);
        }
      }

      /**
       * Reopen a session in its own agent: DSH sessions open in the DSH UI,
       * everything else is resumed in a cmux workspace (Terminal.app when cmux
       * is unavailable).
       */
      /* ---------------------------------------------------------------- *
       * This window's own terminal tab
       * ---------------------------------------------------------------- */

      /** How long the tab may take to appear, and to start accepting input. */
      const TERMINAL_OPEN_MS = 4000;
      const TERMINAL_WRITE_MS = 6000;

      /** The terminal tabs already open, so the new one can be told apart. */
      function terminalTabIds(sidebar) {
        try {
          const tabs = sidebar.openTabs?.getSnapshot?.();
          if (!Array.isArray(tabs)) return new Set();
          return new Set(tabs.filter((tab) => tab?.kind === "terminal").map((tab) => tab.id ?? tab.key));
        } catch {
          return new Set();
        }
      }

      /**
       * The terminal tab that was not open before, or null while it is coming.
       *
       * "Newest terminal tab" alone would be wrong the moment another terminal is
       * restored or opened for a different Session at the same moment, so a tab
       * belonging to the Session we asked for wins; newest is only the tie-break.
       */
      function newTerminalTab(sidebar, before, sessionId) {
        try {
          const tabs = sidebar.openTabs?.getSnapshot?.();
          if (!Array.isArray(tabs)) return null;
          const fresh = tabs.filter((tab) => tab?.kind === "terminal" && !before.has(tab.id ?? tab.key));
          if (fresh.length === 0) return null;
          const mine = fresh.filter((tab) => tab.sessionId === undefined || tab.sessionId === sessionId);
          return (mine.length > 0 ? mine : fresh).pop() ?? null;
        } catch {
          return null;
        }
      }

      async function pollUntil(predicate, timeoutMs, stepMs = 150) {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          let value = null;
          try {
            value = predicate();
          } catch {
            value = null;
          }
          if (value) return value;
          if (Date.now() >= deadline) return value;
          await new Promise((resolve) => setTimeout(resolve, stepMs));
        }
      }

      /**
       * Type a command into this window's built-in terminal, reusing its tab.
       *
       * Reached the same way the built-in shortcut does:
       *
       *   target = sidebarRight.commandTarget(null)   // no DOM element needed
       *   sidebarRight.openTabFromTarget("terminal", target)
       *
       * `commandTarget(null)` falls back to the on-screen Session's active dock
       * pane, which is why a button can call it at all. `webTerminals.view()`
       * then returns the SAME per-(session, tab) view the tab itself renders, and
       * `write()` types into it — so the command lands in a real shell rather
       * than the clipboard.
       *
       * The timing is the whole difficulty and it is not optional: `view.write()`
       * is a SILENT no-op until the view is mounted, attached and writable,
       * because input with no attachment has nowhere to go. So this waits, and
       * gives up honestly rather than pretending.
       *
       * @returns {Promise<string|null>} null on success, else why it could not.
       */
      async function typeInTerminalTab(command) {
        const sidebar = faces.sidebarRight();
        const terminals = faces.webTerminals();
        if (sidebar === null || typeof sidebar.commandTarget !== "function" || typeof sidebar.openTabFromTarget !== "function") {
          return "the Sidebar tab API is not available in this build";
        }
        if (terminals === null || typeof terminals.view !== "function") {
          return "the terminal service is not available in this build";
        }

        const before = terminalTabIds(sidebar);
        const target = sidebar.commandTarget(null);
        if (target === null || target === undefined) return "no on-screen Session to open a terminal for";
        sidebar.openTabFromTarget("terminal", target);

        const tab = await pollUntil(() => newTerminalTab(sidebar, before, target.sessionId), TERMINAL_OPEN_MS);
        if (tab === null || tab === undefined) return "the terminal tab did not appear";

        const sessionId = tab.sessionId ?? target.sessionId;
        const tabId = tab.id ?? tab.key;
        // The terminal UI derives these from the occurrence it is showing;
        // reading the same two values is what makes `view()` hand back the
        // instance that is actually on screen rather than a second one.
        const occurrence = sidebar.tabDomain?.occurrence?.(sessionId, { id: tabId });
        const snapshot = occurrence?.navigation?.getSnapshot?.();
        const params = snapshot?.params;
        const contentId = tab.contentId ?? snapshot?.address;
        const view = terminals.view(
          sessionId,
          tabId,
          contentId,
          params !== undefined && params !== null && "terminalId" in params ? params.terminalId : undefined,
          params !== undefined && params !== null && "shellPath" in params ? params.shellPath : undefined,
        );

        const writable = await pollUntil(
          () => view?.attachmentId !== undefined && view?.state?.getSnapshot?.().writable === true,
          TERMINAL_WRITE_MS,
        );
        if (writable !== true) return "the terminal opened but did not accept input in time";
        view.write(`${command}\n`);
        return null;
      }

      /**
       * Open a command that a remote machine needs run: terminal tab first.
       *
       * Falls back to letting the Host open a window of its own (cmux, or
       * Terminal.app), and only then to the clipboard — so a build whose Sidebar
       * terminal cannot be driven still opens something, and the person is told
       * which rung of that ladder they landed on.
       */
      async function runRemoteCommand(command, { onLaunch, onCopy }) {
        const failure = await typeInTerminalTab(command);
        if (failure === null) {
          say(t("typedInTerminal"));
          return;
        }
        try {
          const launched = await onLaunch();
          if (launched?.kind === "cmux" || launched?.kind === "terminal") {
            say(t("opened", { terminal: launched.terminal ?? "terminal" }));
            return;
          }
        } catch {
          /* Nothing opened a window either; the clipboard is the last resort. */
        }
        await onCopy(failure);
      }

      /**
       * Whether the panel is pointed at another machine.
       *
       * Read at the moment of the action rather than passed down, because the
       * environment can change while a dialog is open — and a stale "local"
       * would open a remote session in this machine's DSH.
       */
      function onRemoteEnvironment() {
        return (environment.get()?.active?.kind ?? "local") === "remote";
      }

      /**
       * Where the ways picker should appear, from the click that asked for it.
       *
       * Measured off the button rather than the pointer so the list lands under
       * the control that opened it — the pointer may have travelled, and a menu
       * that lands in the middle of the window is the modal this replaced. Null
       * when there is no event at all (a keyboard path, or a test): the picker
       * then centres itself, which is still a floating panel, not a dimmed one.
       */
      function anchorOf(event) {
        const rect = event?.currentTarget?.getBoundingClientRect?.();
        if (rect !== undefined && rect !== null && Number.isFinite(rect.left) && Number.isFinite(rect.bottom)) {
          return { x: rect.left, y: rect.bottom + 6 };
        }
        const x = event?.clientX;
        const y = event?.clientY;
        return Number.isFinite(x) && Number.isFinite(y) ? { x: x + 2, y: y + 2 } : null;
      }

      async function openSession(card, close, via = null, at = null) {
        // Nothing can open this row, and the answer is known *before* the round
        // trip: saying it here means the click explains itself instead of coming
        // back with an internal sentence from the Host.
        if (Array.isArray(card.ways) && card.ways.length === 0) {
          say(blockedMessage(card, t) ?? t("openNone", { message: card.agentLabel }), true);
          return;
        }

        // One way needs no question — and it is *that* way, not whatever the Host
        // would do by default: a row that can only be talked to must not come
        // back saying it cannot be resumed in a terminal.
        if (via === null && Array.isArray(card.ways) && card.ways.length === 1) {
          via = card.ways[0].id;
        }

        // More than one way to open it means the person should pick, and the ways
        // come from the adapter's declarations — this is not a hardcoded menu.
        // One way needs no question; asking would just be a click in the way.
        if (via === null && Array.isArray(card.ways) && card.ways.length > 1) {
          ways.set({ card, at });
          close?.();
          return;
        }

        // The DSH shortcut is a *local* one: it hands the session to this
        // machine's workspace registry. A DSH session on another machine belongs
        // to that machine's DSH, so it goes to the Host, which says so.
        if (card.agent === "dsh" && !onRemoteEnvironment()) {
          const uiWorkspace = faces.uiWorkspace();
          if (uiWorkspace === null) {
            say(t("failed", { message: "uiWorkspace unavailable" }), true);
            return;
          }
          uiWorkspace.openSession(card.sessionId);
          close();
          return;
        }
        try {
          const result = await hub("open", via === null ? { key: card.key } : { key: card.key, via });
          if (result.kind === "terminal-command") {
            await runRemoteCommand(result.command, {
              // The Host opens a window of its own when the tab cannot be driven.
              // Both flags go: this generation reads `native`, and a Host that has
              // not been restarted yet only knows `launch` — a client bundle
              // updates on refresh, the Host half does not.
              onLaunch: () => hub("open", { key: card.key, launch: true, native: true }),
              onCopy: async (reason) => {
                try {
                  await navigator.clipboard.writeText(result.command);
                  say(`${t("copied")} — ${result.command}`);
                } catch {
                  say(t("terminalFallback", { message: reason }), true);
                }
              },
            });
          } else if (result.kind === "desktop") {
            say(t("openedEditor", { editor: result.terminal ?? "the app" }));
          } else if (result.kind === "focus") {
            // An app jump has no terminal to name, so it names itself.
            say(t("focused", { terminal: result.label ?? result.terminal ?? "cmux" }));
          } else if (result.kind === "focus-unavailable") {
            say(t("jumpNone", { message: result.reason ?? "" }), true);
          } else if (result.kind === "cmux-failed") {
            // cmux was the transport and it refused. Ask before opening anything
            // else: a second terminal beside the one that was asked for is the
            // outcome this prompt exists to prevent.
            fallback.set({
              action: "open",
              key: card.key,
              via,
              command: result.command ?? null,
              cwd: result.cwd ?? null,
              reason: result.reason ?? "",
              environment: typeof result.environment === "string" ? result.environment : null,
              label: `${card.agentLabel} · ${card.title}`,
              at,
            });
            close?.();
          } else if (result.kind === "cmux" || result.kind === "terminal") {
            say(t("opened", { terminal: result.terminal ?? "terminal" }));
          } else {
            // Nothing could be opened. Prefer the Host's own explanation over a
            // bare "copied —", which is what an empty command used to produce.
            const command = result.command ?? card.resumeCommand ?? "";
            if (command === "") {
              say(t("openNone", { message: result.reason ?? card.agentLabel }), true);
              return;
            }
            try {
              await navigator.clipboard.writeText(command);
              say(`${t("copied")} — ${command}`);
            } catch {
              say(`${t("manual")}: ${command}`);
            }
          }
        } catch (caught) {
          say(t("failed", { message: String(caught?.message ?? caught) }), true);
        }
      }

      function useEscape(open, close) {
        React.useEffect(() => {
          if (!open) return undefined;
          const onKey = (event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            }
          };
          window.addEventListener("keydown", onKey, true);
          return () => window.removeEventListener("keydown", onKey, true);
        }, [open, close]);
      }

      /**
       * The shared body.
       *
       * The frame-wide overlay and the right Sidebar's tab render the same list;
       * they differ only in their chrome, and in how they reach the composer that
       * "Continue here" writes into — the Sidebar tab is session-scoped and holds
       * `inputActions` directly, while the overlay reads the dock bridge's store.
       */
      /**
       * Which machine the panel is showing, and the way to another one.
       *
       * Renders nothing until there is somewhere else to go: a switcher with one
       * option is furniture, and a machine with no remotes configured should not
       * grow a toolbar for it. An unreachable environment gets a banner with the
       * reason and a way back — never an empty list, because "cannot connect" and
       * "has no sessions" must not look the same.
       */
      function EnvironmentBar() {
        const state = React.useSyncExternalStore(environment.subscribe, environment.get, environment.get);
        const [busy, setBusy] = React.useState(false);
        const [switching, setSwitching] = React.useState(null);

        React.useEffect(() => {
          loadEnvironment(false).catch(() => {});
        }, []);

        const hasRemote = (state?.environments ?? []).some((entry) => entry.kind === "remote");
        if (state === null || !hasRemote) return null;

        const active = state.active ?? null;
        const envLabel = (snapshot, id) =>
          (snapshot.environments ?? []).find((entry) => entry.id === id)?.label ?? id;
        // A machine being dialled is not a machine that failed to answer. Without
        // this the panel claims "unreachable" for the whole probe, with the
        // progress spinner right beside it saying the opposite.
        const checking = active !== null && active.checking === true;
        const unreachable = active !== null && active.reachable !== true && !checking;
        // Whoever started the probe: the person, or the menu bar going through the
        // same op. Both are "connecting", and neither is a failure.
        const connecting = switching ?? (checking ? { id: active.id, steps: [] } : null);

        const go = async (id) => {
          if (busy || id === active?.id) return;
          setBusy(true);
          setSwitching({ id, steps: [] });

          // Reaching another machine is several seconds of ssh, so the panel
          // prints what it is doing rather than going quiet. Polling a second
          // request is what makes that possible: the switch is still in flight
          // while these land, and the Host is answering both.
          let watching = true;
          const watch = (async () => {
            while (watching) {
              await new Promise((resolve) => setTimeout(resolve, 300));
              if (!watching) break;
              try {
                const status = await hub("environment", { action: "status" });
                setSwitching({ id, steps: status?.progress?.steps ?? [] });
                // The answer rides along with the progress, and the banner is read
                // from this very snapshot. Keeping only the steps is what left
                // "unreachable" standing after the machine had already answered.
                if (status?.active !== undefined) {
                  environment.set({
                    ...(environment.get() ?? {}),
                    active: status.active,
                    environments: status.environments ?? (environment.get() ?? {}).environments,
                  });
                }
                if (status?.progress !== null && status?.progress?.finishedAt !== null) break;
              } catch {
                break;
              }
            }
          })();

          try {
            await switchEnvironment(id);
          } catch (caught) {
            say(String(caught?.message ?? caught), true);
          } finally {
            watching = false;
            await watch;
            // "The probe is over" is not the same as "the store is readable":
            // every read was refused while it ran, and the readers on screen are
            // still showing that refusal. The revision is what makes them ask
            // again — without it a successful connection leaves a panel full of
            // failures behind it.
            revision.set(revision.get() + 1);
            await loadEnvironment(false).catch(() => {});
            setBusy(false);
            setSwitching(null);
          }
        };

        return h(
          "div",
          { className: "sh-env" },
          h("span", { className: "sh-env-label" }, t("environment")),
          h(
            "div",
            { className: "sh-chips" },
            state.environments.map((entry) =>
              h(
                "button",
                {
                  key: entry.id,
                  type: "button",
                  disabled: busy,
                  className: `sh-chip${entry.id === active?.id ? " sh-chip-on" : ""}`,
                  title: entry.alias === null ? t("environmentHint") : `${entry.label} · ${entry.alias}`,
                  onClick: () => go(entry.id),
                },
                entry.kind === "remote" ? `⇄ ${entry.label}` : entry.label,
              ),
            ),
            h(
              "button",
              {
                type: "button",
                className: "sh-chip",
                title: t("hostsHint"),
                onClick: () => hostsOpen.set(true),
              },
              `⚙ ${t("hostsMode")}`,
            ),
          ),
          connecting !== null &&
            h(
              "div",
              { className: "sh-env-progress" },
              h(
                "span",
                { className: "sh-env-progress-head" },
                h("span", { className: "sh-env-spinner", "aria-hidden": true }),
                t("envConnecting", { label: envLabel(state, connecting.id) }),
              ),
              h(
                "div",
                { className: "sh-env-log" },
                (connecting.steps.length === 0 ? [{ level: "info", text: t("envWaiting") }] : connecting.steps).map(
                  (step, index) =>
                    h(
                      "div",
                      { key: index, className: `sh-env-log-line sh-env-log-${step.level ?? "info"}` },
                      typeof step.at === "number" && h("span", { className: "sh-env-log-at" }, new Date(step.at).toLocaleTimeString()),
                      step.text,
                    ),
                ),
              ),
            ),
          unreachable &&
            h(
              "div",
              { className: "sh-env-warn" },
              h("span", { className: "sh-env-warn-text" }, t("envUnreachable", { label: active.label })),
              typeof active.error === "string" && active.error !== "" && h("code", { className: "sh-env-warn-detail" }, active.error),
              h("button", { type: "button", className: "sh-btn", disabled: busy, onClick: () => go("local") }, t("envBack")),
              h(
                "button",
                {
                  type: "button",
                  className: "sh-btn",
                  disabled: busy,
                  onClick: async () => {
                    setBusy(true);
                    try {
                      await loadEnvironment(true);
                    } catch (caught) {
                      say(String(caught?.message ?? caught), true);
                    } finally {
                      setBusy(false);
                    }
                  },
                },
                t("envRetry"),
              ),
            ),
          (state.problems ?? []).length > 0 &&
            h("div", { className: "sh-env-problems" }, t("envProblems", { message: state.problems.join("; ") })),
        );
      }

      /**
       * The agents' own configuration files, on the active environment.
       *
       * The Host fences every path to what the adapter declared, so this can only
       * ever read and write those — the client never names an arbitrary file. A
       * file marked sensitive stays masked until it is explicitly revealed: a
       * credentials file should not be on screen merely because the panel opened.
       *
       * The editor replaces the list rather than sitting beside it, because one
       * of the two seats this renders in is a narrow column.
       */
      function ConfigPanel() {
        const state = React.useSyncExternalStore(environment.subscribe, environment.get, environment.get);
        const [groups, setGroups] = React.useState(null);
        const [error, setError] = React.useState(null);
        const [selected, setSelected] = React.useState(null);
        const [body, setBody] = React.useState("");
        const [original, setOriginal] = React.useState("");
        const [revealed, setRevealed] = React.useState(false);
        const [busy, setBusy] = React.useState(false);
        const [backup, setBackup] = React.useState(null);
        const environmentId = state?.active?.id ?? null;

        const load = React.useCallback(async () => {
          setError(null);
          try {
            const result = await hub("config", { action: "list" });
            setGroups(result.agents ?? []);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
            setGroups([]);
          }
        }, []);

        // Reload on an environment switch: every path on screen was the previous
        // machine's, and showing them under the new machine's name would be a lie.
        React.useEffect(() => {
          setSelected(null);
          setBackup(null);
          load();
        }, [load, environmentId]);

        const openFile = React.useCallback(async (group, file) => {
          setBusy(true);
          setError(null);
          setBackup(null);
          try {
            const result = await hub("config", { action: "read", agent: group.agent, path: file.path });
            setSelected({ ...file, agent: group.agent, agentLabel: group.agentLabel, language: result.language, sensitive: result.sensitive === true });
            setBody(result.text ?? "");
            setOriginal(result.text ?? "");
            setRevealed(result.sensitive !== true);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        }, []);

        const save = React.useCallback(async () => {
          if (selected === null) return;
          setBusy(true);
          setError(null);
          try {
            const result = await hub("config", { action: "write", agent: selected.agent, path: selected.path, text: body });
            setOriginal(body);
            setBackup(typeof result.backup === "string" ? result.backup : null);
            say(t("configSaved", { name: selected.label }), false);
            await load();
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        }, [selected, body, load]);

        if (selected !== null) {
          const dirty = body !== original;
          const hidden = selected.sensitive === true && !revealed;
          return h(
            "div",
            { className: "sh-config" },
            h(
              "div",
              { className: "sh-config-head" },
              h(
                "button",
                { type: "button", className: "sh-btn", onClick: () => setSelected(null) },
                `‹ ${t("configMode")}`,
              ),
              h("span", { className: "sh-config-name" }, selected.label),
              h("span", { className: "sh-config-agent" }, selected.agentLabel),
              selected.sensitive === true && h("span", { className: "sh-badge sh-badge-warn" }, t("configSensitive")),
              dirty && h("span", { className: "sh-badge" }, t("configUnsaved")),
              h("span", { className: "sh-spacer" }),
              dirty &&
                h("button", { type: "button", className: "sh-btn", disabled: busy, onClick: () => setBody(original) }, t("configRevert")),
              selected.sensitive === true &&
                h(
                  "button",
                  { type: "button", className: "sh-btn", onClick: () => setRevealed((current) => !current) },
                  revealed ? t("configHide") : t("configReveal"),
                ),
              h("button", { type: "button", className: "sh-btn", disabled: busy || !dirty, onClick: save }, busy ? t("configSaving") : t("configSave")),
            ),
            h("div", { className: "sh-config-path" }, selected.path),
            error !== null && h("div", { className: "sh-config-error" }, t("failed", { message: error })),
            backup !== null && h("div", { className: "sh-config-note" }, t("configBackup", { path: backup })),
            hidden
              ? h(
                  "div",
                  { className: "sh-empty" },
                  h("button", { type: "button", className: "sh-btn", onClick: () => setRevealed(true) }, t("configReveal")),
                )
              : h("textarea", {
                  className: "sh-config-editor",
                  value: body,
                  spellCheck: false,
                  onChange: (event) => setBody(event.target.value),
                }),
          );
        }

        return h(
          "div",
          { className: "sh-config" },
          h("div", { className: "sh-config-head" }, h("span", { className: "sh-config-name" }, t("configTitle"))),
          h("div", { className: "sh-config-hint" }, t("configHint")),
          error !== null && h("div", { className: "sh-config-error" }, t("failed", { message: error })),
          groups === null
            ? h("div", { className: "sh-empty" }, t("loading"))
            : groups.length === 0
              ? h("div", { className: "sh-empty" }, t("configSelect"))
              : groups.map((group) =>
                  h(
                    "div",
                    { key: group.agent, className: "sh-config-group" },
                    h("div", { className: "sh-config-agent-name" }, group.agentLabel),
                    group.files.map((file) =>
                      h(
                        "button",
                        {
                          key: file.path,
                          type: "button",
                          disabled: busy,
                          className: "sh-config-file",
                          onClick: () => openFile(group, file),
                        },
                        h("span", { className: "sh-config-file-name" }, file.label),
                        file.sensitive === true && h("span", { className: "sh-badge sh-badge-warn" }, t("configSensitive")),
                        h("span", { className: "sh-spacer" }),
                        file.exists === true
                          ? h("span", { className: "sh-config-size" }, formatBytes(file.bytes))
                          : h("span", { className: "sh-config-absent" }, t("configMissing")),
                      ),
                    ),
                  ),
                ),
        );
      }

      /**
       * The config editor in its own frame.
       *
       * The same `ConfigPanel` the sidebar could show, given the width a real
       * file wants — and one implementation, so the two seats cannot drift in
       * what a save is allowed to do.
       */
      function ConfigDialog() {
        const open = React.useSyncExternalStore(configOpen.subscribe, configOpen.get, configOpen.get);
        const close = React.useCallback(() => configOpen.set(false), []);
        useEscape(open, close);
        if (open !== true) return null;
        return h(
          "div",
          { className: "sh-backdrop", onClick: close },
          h(
            "div",
            {
              className: "sh-card sh-card-config",
              role: "dialog",
              "aria-modal": "true",
              "aria-label": t("configTitle"),
              onClick: (event) => event.stopPropagation(),
            },
            h(
              "div",
              { className: "sh-head" },
              h(HubIcon, { size: 18 }),
              h("span", { className: "sh-title" }, t("configTitle")),
              h("span", { className: "sh-sub" }, t("configHint")),
              h("button", { type: "button", className: "sh-btn sh-close", onClick: close, title: t("close"), "aria-label": t("close") }, "✕"),
            ),
            h(EnvironmentBar),
            h("div", { className: "sh-scroll" }, h(ConfigPanel)),
          ),
        );
      }

      /**
       * The machines this panel can switch to, and the way to change that list.
       *
       * Four sources feed the switcher — this plugin's config, what was added
       * here, what another plugin publishes, and `~/.ssh/config` — so each row
       * says where it came from. Without that, "forget" would look broken on an alias
       * that a file owns.
       *
       * The list is deliberately reachable while an environment is unreachable:
       * it is how you get out of one.
       */
      function HostsPanel() {
        const [data, setData] = React.useState(null);
        const [error, setError] = React.useState(null);
        const [busy, setBusy] = React.useState(false);
        /** alias → probe verdict, for the machines actually tested. */
        const [probes, setProbes] = React.useState(() => new Map());
        /** The row whose inline editor is open, and its draft. */
        const [editing, setEditing] = React.useState(null);
        const [draft, setDraft] = React.useState({ label: "", home: "", dshHome: "" });
        const [adding, setAdding] = React.useState(false);
        const [newHost, setNewHost] = React.useState({ alias: "", label: "", home: "", dshHome: "" });

        const apply = React.useCallback((result) => {
          if (result?.hosts !== undefined) setData(result);
          // The switcher and the list of sessions both depend on the catalogue,
          // so a change here has to travel.
          if (result?.environments !== undefined) {
            environment.set({ ...(environment.get() ?? {}), active: result.active, environments: result.environments });
            revision.set(revision.get() + 1);
          }
        }, []);

        const load = React.useCallback(async () => {
          setError(null);
          try {
            setData(await hub("hosts", { action: "list" }));
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          }
        }, []);

        React.useEffect(() => {
          load();
        }, [load]);

        /** One verb for toggle / edit / add — they all write the same record. */
        const save = React.useCallback(
          async (host) => {
            setBusy(true);
            setError(null);
            try {
              apply(
                await hub("hosts", {
                  action: "save",
                  alias: host.alias,
                  label: host.label ?? "",
                  home: host.home ?? "",
                  dshHome: host.dshHome ?? "",
                  enabled: host.enabled !== false,
                }),
              );
              say(t("hostsSaved", { alias: host.alias }), false);
              setEditing(null);
            } catch (caught) {
              setError(String(caught?.message ?? caught));
            } finally {
              setBusy(false);
            }
          },
          [apply],
        );

        const forget = React.useCallback(
          async (alias) => {
            setBusy(true);
            setError(null);
            try {
              apply(await hub("hosts", { action: "remove", alias }));
              say(t("hostsForgotten", { alias }), false);
            } catch (caught) {
              setError(String(caught?.message ?? caught));
            } finally {
              setBusy(false);
            }
          },
          [apply],
        );

        const test = React.useCallback(async (alias) => {
          setBusy(true);
          try {
            const result = await hub("hosts", { action: "probe", alias });
            setProbes((current) => new Map(current).set(alias, result.probe));
          } catch (caught) {
            setProbes((current) =>
              new Map(current).set(alias, { reachable: false, error: String(caught?.message ?? caught) }),
            );
          } finally {
            setBusy(false);
          }
        }, []);

        const sourceLabel = (source) => {
          if (source === "ssh") return t("hostsSourceSsh");
          if (source === "saved") return t("hostsSourceSaved");
          if (source === "published") return t("hostsSourcePublished");
          return t("hostsSourceConfig");
        };

        const fields = (value, onChange) =>
          h(
            "div",
            { className: "sh-hosts-fields" },
            h("input", {
              className: "sh-search",
              value: value.label,
              placeholder: t("hostsLabel"),
              onChange: (event) => onChange({ ...value, label: event.target.value }),
            }),
            h("input", {
              className: "sh-search",
              value: value.home,
              placeholder: t("hostsHome"),
              onChange: (event) => onChange({ ...value, home: event.target.value }),
            }),
            h("input", {
              className: "sh-search",
              value: value.dshHome,
              placeholder: t("hostsDshHome"),
              onChange: (event) => onChange({ ...value, dshHome: event.target.value }),
            }),
          );

        const list = data?.hosts ?? null;

        return h(
          "div",
          { className: "sh-hosts" },
          h(
            "div",
            { className: "sh-config-head" },
            h("span", { className: "sh-config-name" }, t("hostsTitle")),
            h("span", { className: "sh-spacer" }),
            h(
              "button",
              {
                type: "button",
                className: `sh-btn${adding ? " sh-btn-on" : ""}`,
                disabled: busy,
                onClick: () => {
                  setAdding((current) => !current);
                  setEditing(null);
                },
              },
              t("hostsAdd"),
            ),
          ),
          h("div", { className: "sh-config-hint" }, t("hostsHint")),
          h("div", { className: "sh-config-agent" }, t("hostsSshPath", { path: data?.sshConfigPath ?? "" })),
          error !== null && h("div", { className: "sh-config-error" }, t("failed", { message: error })),

          adding &&
            h(
              "div",
              { className: "sh-hosts-add" },
              h("input", {
                className: "sh-search",
                value: newHost.alias,
                placeholder: t("hostsAlias"),
                onChange: (event) => setNewHost({ ...newHost, alias: event.target.value }),
              }),
              fields(newHost, setNewHost),
              h(
                "button",
                {
                  type: "button",
                  className: "sh-btn",
                  disabled: busy || newHost.alias.trim() === "",
                  onClick: async () => {
                    await save({ ...newHost, enabled: true });
                    setNewHost({ alias: "", label: "", home: "", dshHome: "" });
                    setAdding(false);
                  },
                },
                t("hostsSave"),
              ),
            ),

          list === null
            ? h("div", { className: "sh-empty" }, t("loading"))
            : list.length === 0
              ? h("div", { className: "sh-empty" }, t("hostsEmpty"))
              : list.map((host) => {
                  const probe = probes.get(host.alias) ?? null;
                  const isEditing = editing === host.alias;
                  return h(
                    "div",
                    { key: host.alias, className: "sh-hosts-row" },
                    h(
                      "div",
                      { className: "sh-hosts-main" },
                      h(
                        "div",
                        { className: "sh-hosts-line" },
                        h("span", { className: `sh-hosts-alias${host.isEnvironment ? " sh-hosts-on" : ""}` }, host.alias),
                        h("span", { className: "sh-badge" }, sourceLabel(host.source)),
                        host.isEnvironment && h("span", { className: "sh-badge sh-hosts-badge-on" }, t("hostsInUse")),
                        probe !== null &&
                          h(
                            "span",
                            { className: `sh-badge${probe.reachable ? "" : " sh-badge-warn"}` },
                            probe.reachable ? t("hostsReachable") : t("hostsUnreachable"),
                          ),
                      ),
                      h(
                        "div",
                        { className: "sh-config-agent" },
                        [
                          host.label !== host.alias ? host.label : null,
                          host.user === null ? null : `${host.user}@`,
                          host.hostName ?? null,
                          host.port === null ? null : `:${host.port}`,
                          probe?.error ?? null,
                        ]
                          .filter(Boolean)
                          .join(" "),
                      ),
                    ),
                    h(
                      "div",
                      { className: "sh-hosts-actions" },
                      h(
                        "button",
                        {
                          type: "button",
                          className: `sh-chip${host.isEnvironment ? " sh-chip-on" : ""}`,
                          disabled: busy,
                          onClick: () => save({ ...host, enabled: !host.isEnvironment }),
                        },
                        t("hostsUse"),
                      ),
                      h("button", { type: "button", className: "sh-chip", disabled: busy, onClick: () => test(host.alias) }, t("hostsTest")),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "sh-chip",
                          disabled: busy,
                          onClick: () => {
                            setEditing(isEditing ? null : host.alias);
                            setAdding(false);
                            setDraft({
                              label: host.label ?? "",
                              home: host.home ?? "",
                              dshHome: host.dshHome ?? "",
                            });
                          },
                        },
                        t("hostsEdit"),
                      ),
                      host.source === "saved" &&
                        h("button", { type: "button", className: "sh-chip", disabled: busy, onClick: () => forget(host.alias) }, t("hostsForget")),
                    ),
                    isEditing &&
                      h(
                        "div",
                        { className: "sh-hosts-add" },
                        fields(draft, setDraft),
                        h(
                          "button",
                          {
                            type: "button",
                            className: "sh-btn",
                            disabled: busy,
                            onClick: () => save({ alias: host.alias, ...draft, enabled: true }),
                          },
                          t("hostsSave"),
                        ),
                      ),
                  );
                }),
        );
      }

      /** The machine manager in its own frame. */
      function HostsDialog() {
        const open = React.useSyncExternalStore(hostsOpen.subscribe, hostsOpen.get, hostsOpen.get);
        const close = React.useCallback(() => hostsOpen.set(false), []);
        useEscape(open, close);
        if (open !== true) return null;
        return h(
          "div",
          { className: "sh-backdrop", onClick: close },
          h(
            "div",
            {
              className: "sh-card sh-card-config",
              role: "dialog",
              "aria-modal": "true",
              "aria-label": t("hostsTitle"),
              onClick: (event) => event.stopPropagation(),
            },
            h(
              "div",
              { className: "sh-head" },
              h(HubIcon, { size: 18 }),
              h("span", { className: "sh-title" }, t("hostsTitle")),
              h("span", { className: "sh-sub" }, t("hostsHint")),
              h("button", { type: "button", className: "sh-btn sh-close", onClick: close, title: t("close"), "aria-label": t("close") }, "✕"),
            ),
            h(EnvironmentBar),
            h("div", { className: "sh-scroll" }, h(HostsPanel)),
          ),
        );
      }

      /**
       * The macOS status bar switch.
       *
       * Default is off, and the only place to change it is here — the panel is
       * where somebody is already looking at every session, so it is where
       * "show this outside the window" belongs. The Host owns the answer (the
       * helper is its child process and outlives the page), so this component
       * only renders what the host reports and asks it to change.
       *
       * A switch can take a moment: the first enable compiles the Swift helper.
       * Rather than block the request, the Host answers `starting` and this
       * polls until it settles — and if it fails, says why and turns itself off
       * instead of leaving a checked box that shows nothing.
       */
      function MenubarToggle({ t, say }) {
        const [state, setState] = React.useState(null);
        const [busy, setBusy] = React.useState(false);
        const pollTimer = React.useRef(null);
        const reported = React.useRef(null);

        const load = React.useCallback(async () => {
          try {
            setState(await request("menubar", { action: "status" }));
          } catch {
            // A stale Host that does not know this op: there is no switch to
            // offer, and a dead control is worse than none.
            setState({ supported: false });
          }
        }, []);

        React.useEffect(() => {
          load();
        }, [load]);

        // Poll only while something is actually happening.
        React.useEffect(() => {
          if (state?.starting !== true) return undefined;
          pollTimer.current = setTimeout(async () => {
            try {
              const next = await request("menubar", { action: "status" });
              setState(next);
              if (next.starting !== true && next.enabled !== true && next.problem && reported.current !== next.problem) {
                reported.current = next.problem;
                say(t("menubarFailed", { message: next.problem }), true);
              }
            } catch {
              /* Transient; the next tick asks again. */
            }
          }, 1000);
          return () => clearTimeout(pollTimer.current);
        }, [state, t, say]);

        if (state === null || state.supported !== true) return null;

        const on = state.enabled === true;
        const toggle = async () => {
          setBusy(true);
          try {
            const next = await request("menubar", { action: on ? "disable" : "enable" });
            setState(next);
            if (next.problem && next.enabled !== true) {
              reported.current = next.problem;
              say(t("menubarFailed", { message: next.problem }), true);
            }
          } catch (error) {
            say(t("failed", { message: String(error?.message ?? error) }), true);
          } finally {
            setBusy(false);
          }
        };

        const label =
          state.starting === true ? `${t("menubar")} · ${t("menubarStarting")}` : t("menubar");
        const title = state.problem
          ? t("menubarFailed", { message: state.problem })
          : state.notice
            ? t("menubarNotice", { message: state.notice })
            : t("menubarHint");

        return h(
          "label",
          { className: `sh-toggle${on ? " sh-toggle-on" : ""}`, title },
          h("input", {
            type: "checkbox",
            checked: on,
            disabled: busy,
            "aria-label": t("menubar"),
            onChange: toggle,
          }),
          h("span", null, label),
        );
      }

      function HubBody({ variant, composerFace, setDragging, close }) {
        const panelState = React.useSyncExternalStore(panel.subscribe, panel.get, panel.get);
        const [sessions, setSessions] = React.useState([]);
        const [agents, setAgents] = React.useState([]);
        const [loading, setLoading] = React.useState(false);
        const [error, setError] = React.useState(null);
        const [query, setQuery] = React.useState("");
        const [agentFilter, setAgentFilter] = React.useState(null);
        const [group, setGroup] = React.useState("project");
        const [onlyRunning, setOnlyRunning] = React.useState(false);
        const [collapsed, setCollapsed] = React.useState(() => new Set());
        const [runningKeys, setRunningKeys] = React.useState(() => new Set());
        const [cmuxAvailable, setCmuxAvailable] = React.useState(false);
        const [now, setNow] = React.useState(() => Date.now());
        /** groupId → how many rows that group is showing; absent means the first page. */
        const [shown, setShown] = React.useState(() => new Map());
        /** Session keys whose subagent subtree is open. */
        const [expandedTree, setExpandedTree] = React.useState(() => new Set());
        /** The plugin's own pin sets, owned by the Host so they survive the browser. */
        const [pins, setPins] = React.useState(() => ({ projects: [], sessions: [] }));
        const rev = React.useSyncExternalStore(revision.subscribe, revision.get, revision.get);

        const load = React.useCallback(async (refresh) => {
          setLoading(true);
          setError(null);
          try {
            const result = await hub("list", { refresh: refresh === true });
            const rows = result.sessions ?? [];
            setSessions(rows);
            setAgents(result.agents ?? []);
            setCmuxAvailable(result.cmux === true);
            setPins({ projects: result.pins?.projects ?? [], sessions: result.pins?.sessions ?? [] });
            setRunningKeys(new Set(rows.filter((session) => session.running === true).map((session) => session.key)));
            setNow(Date.now());
          } catch (caught) {
            // `hub` already waits out a machine that is being dialled, so this is
            // the case where it still had not answered. The banner above is saying
            // exactly that, and a red box repeating the Host's marker under it
            // would contradict it.
            setError(caught?.code === "connecting" ? null : String(caught?.message ?? caught));
          } finally {
            setLoading(false);
          }
        }, []);

        React.useEffect(() => {
          load(false);
        }, [load, rev]);

        /**
         * Live state is polled, never rescanned: `status` re-reads only the DSH
         * agent registry and cmux's hook records over the cards already parsed,
         * so a short interval stays cheap.
         */
        React.useEffect(() => {
          let cancelled = false;
          let inFlight = false;
          const tick = async () => {
            if (inFlight) return;
            inFlight = true;
            try {
              const result = await hub("status");
              if (cancelled) return;
              const entries = Object.entries(result.running ?? {});
              setRunningKeys(new Set(entries.filter(([, up]) => up === true).map(([key]) => key)));
              setNow(Date.now());
            } catch {
              /* A failed poll keeps the last known state. */
            } finally {
              inFlight = false;
            }
          };
          const timer = setInterval(tick, 3000);
          tick();
          return () => {
            cancelled = true;
            clearInterval(timer);
          };
        }, []);

        const onContinue = React.useCallback(
          (card) => continueSession(card, composerFace, close),
          [composerFace, close],
        );

        // The event travels with the row so the ways picker can float under the
        // button that was clicked, instead of dimming the whole window.
        const onOpen = React.useCallback((card, event) => openSession(card, close, null, anchorOf(event)), [close]);
        const onReference = React.useCallback((card) => referenceSession(card, composerFace, close), [composerFace, close]);

        const counts = React.useMemo(() => {
          const map = new Map();
          for (const session of sessions) map.set(session.agent, (map.get(session.agent) ?? 0) + 1);
          return map;
        }, [sessions]);

        const visible = React.useMemo(() => {
          const needle = query.trim().toLowerCase();
          return sessions.filter((session) => {
            if (agentFilter !== null && session.agent !== agentFilter) return false;
            if (onlyRunning && !runningKeys.has(session.key)) return false;
            if (needle === "") return true;
            return (
              String(session.title).toLowerCase().includes(needle) ||
              String(session.project ?? "").toLowerCase().includes(needle) ||
              String(session.cwd ?? "").toLowerCase().includes(needle) ||
              String(session.sessionId ?? "").toLowerCase().includes(needle)
            );
          });
        }, [sessions, query, agentFilter, onlyRunning, runningKeys]);

        /**
         * Bucket the visible sessions, then nest each bucket into a family tree.
         *
         * A subagent is a session in its own right, but listing it beside the
         * sessions a person started buries them. Nesting happens *within* a
         * bucket: a parent that fell into another project (or was filtered out)
         * cannot hide its child, so that child stays a root.
         */
        const pinnedSessions = React.useMemo(() => new Set(pins.sessions), [pins.sessions]);
        const pinnedProjects = React.useMemo(() => new Set(pins.projects), [pins.projects]);

        const groups = React.useMemo(() => {
          const bucketOf = (session) => {
            if (group === "flat") return { key: null, label: null, path: null };
            if (group === "agent") return { key: session.agent, label: session.agentLabel, path: null };
            // Keyed by the full workspace path, never by the display name: this
            // machine holds three different checkouts all called `new-chat`, and
            // a group that merged them would delete across three projects.
            return { key: session.cwd ?? "", label: session.project ?? "—", path: session.cwd ?? null };
          };

          const map = new Map();
          for (const session of visible) {
            const bucket = bucketOf(session);
            if (!map.has(bucket.key)) map.set(bucket.key, { ...bucket, items: [] });
            map.get(bucket.key).items.push(session);
          }

          for (const entry of map.values()) {
            // The project's own last-interaction time: the newest session in it,
            // so a collapsed project still says when it was last touched.
            entry.latestAt = entry.items.reduce(
              (newest, session) => Math.max(newest, Number.isFinite(session.updatedAt) ? session.updatedAt : 0),
              0,
            );

            const inBucket = new Set(entry.items.map((session) => session.key));
            const children = new Map();
            const roots = [];
            for (const session of entry.items) {
              const parent = session.parentKey;
              if (parent !== null && parent !== undefined && parent !== session.key && inBucket.has(parent)) {
                if (!children.has(parent)) children.set(parent, []);
                children.get(parent).push(session);
              } else {
                roots.push(session);
              }
            }

            const countBelow = (key) =>
              (children.get(key) ?? []).reduce((total, child) => total + 1 + countBelow(child.key), 0);
            const descendants = new Map();
            for (const root of roots) descendants.set(root.key, countBelow(root.key));

            // Pins float to the top of their own group. `sort` is stable, so the
            // newest-first order survives inside each partition.
            const byPin = (a, b) => (pinnedSessions.has(b.key) ? 1 : 0) - (pinnedSessions.has(a.key) ? 1 : 0);
            roots.sort(byPin);
            for (const list of children.values()) list.sort(byPin);

            entry.roots = roots;
            entry.children = children;
            entry.descendants = descendants;
          }

          // A pinned project outranks an unpinned one regardless of size.
          return [...map.values()].sort((a, b) => {
            const byPinnedProject = (pinnedProjects.has(b.key) ? 1 : 0) - (pinnedProjects.has(a.key) ? 1 : 0);
            return byPinnedProject !== 0 ? byPinnedProject : b.roots.length - a.roots.length;
          });
        }, [visible, group, pinnedSessions, pinnedProjects]);

        /**
         * Open on the first group only.
         *
         * A corpus of hundreds of sessions across dozens of projects is noise if
         * every project unfolds at once, so everything below the topmost group
         * starts collapsed. Applied once per grouping mode — never on every
         * recompute, which would fight a person who just opened something.
         */
        const defaultedFor = React.useRef(null);
        React.useEffect(() => {
          if (groups.length === 0 || defaultedFor.current === group) return;
          defaultedFor.current = group;
          setCollapsed(new Set(groups.slice(1).map((bucket) => bucket.key ?? "__flat")));
        }, [groups, group]);

        const runningCount = React.useMemo(
          () => sessions.reduce((total, session) => total + (runningKeys.has(session.key) ? 1 : 0), 0),
          [sessions, runningKeys],
        );

        const toggleGroup = React.useCallback((id) => {
          setCollapsed((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          });
        }, []);

        /** Deleting is never one click: the row opens a confirmation dialog. */
        const onDelete = React.useCallback((card) => confirming.set({ kind: "session", card }), []);

        /**
         * A whole project, across every agent.
         *
         * The dialog carries the exact keys on screen, so the batch is what the
         * person saw. With an agent filter or a search active, "the group" means
         * the filtered group — deleting more than what is displayed would be a
         * surprise the dialog could not describe.
         */
        const onDeleteGroup = React.useCallback(
          (bucket) => {
            confirming.set({
              kind: "group",
              label: bucket.label,
              path: bucket.path ?? null,
              keys: bucket.items.map((session) => session.key),
              total: bucket.items.length,
              running: bucket.items.filter((session) => runningKeys.has(session.key)).length,
              agents: [...new Set(bucket.items.map((session) => session.agentLabel))],
            });
          },
          [runningKeys],
        );

        /** Hand this project's directory to VS Code. */
        const onOpenVscode = React.useCallback(
          async (bucket) => {
            if (bucket.path === null || bucket.path === undefined) return;
            try {
              const result = await hub("vscode", { cwd: bucket.path });
              if (result.ok !== true) throw new Error(result.error ?? "vscode failed");
              say(t("openedEditor", { editor: "VS Code" }));
            } catch (caught) {
              say(t("failed", { message: String(caught?.message ?? caught) }), true);
            }
          },
          [],
        );

        /** Only a project group has a directory to start a session in. */
        const onSpawnSession = React.useCallback((bucket) => {
          if (bucket.path === null || bucket.path === undefined) return;
          spawning.set({ cwd: bucket.path, label: bucket.label });
        }, []);

        const toggleTree = React.useCallback((key) => {
          setExpandedTree((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
          });
        }, []);

        /** Pins round-trip through the Host, which owns the file they live in. */
        const togglePin = React.useCallback(
          async (kind, id, pinned) => {
            try {
              const result = await hub("pin", { kind, id, pinned: !pinned });
              if (result.ok !== true) throw new Error(result.error ?? "pin failed");
              setPins({ projects: result.projects ?? [], sessions: result.sessions ?? [] });
            } catch (caught) {
              say(t("failed", { message: String(caught?.message ?? caught) }), true);
            }
          },
          [t],
        );

        const onTogglePin = React.useCallback(
          (card) => togglePin("session", card.key, pinnedSessions.has(card.key)),
          [togglePin, pinnedSessions],
        );

        const onToggleProjectPin = React.useCallback(
          (bucket) => togglePin("project", bucket.key, pinnedProjects.has(bucket.key)),
          [togglePin, pinnedProjects],
        );

        return h(
          React.Fragment,
          null,
          variant === "overlay" &&
            h(
              "div",
              { className: "sh-head" },
              h(HubIcon, { size: 18 }),
              h("span", { className: "sh-title" }, t("title")),
              h("span", { className: "sh-sub" }, t("subtitle")),
              h(
                "button",
                { type: "button", className: "sh-btn", disabled: loading, onClick: () => load(true) },
                loading ? t("refreshing") : t("refresh"),
              ),
              h("button", { type: "button", className: "sh-btn sh-close", onClick: close, title: t("close"), "aria-label": t("close") }, "✕"),
            ),
          h(EnvironmentBar),
          h(
              "div",
              { className: "sh-tools" },
              h("input", {
                className: "sh-search",
                type: "search",
                value: query,
                placeholder: t("search"),
                onChange: (event) => setQuery(event.target.value),
              }),
              h(
                "div",
                { className: "sh-chips" },
                h(
                  "button",
                  {
                    type: "button",
                    className: `sh-chip${agentFilter === null ? " sh-chip-on" : ""}`,
                    title: t("filterAllHint"),
                    onClick: () => setAgentFilter(null),
                  },
                  t("all"),
                  h("span", { className: "sh-chip-n" }, String(sessions.length)),
                ),
                agents.map((agent) =>
                  h(
                    "button",
                    {
                      key: agent.id,
                      type: "button",
                      className: `sh-chip${agentFilter === agent.id ? " sh-chip-on" : ""}`,
                      // It toggles, so the tooltip says so — otherwise clicking
                      // again and watching the filter clear looks like a bug.
                      title: t("filterAgentHint", { label: agent.label ?? agent.id }),
                      onClick: () => setAgentFilter(agentFilter === agent.id ? null : agent.id),
                    },
                    agent.label,
                    h("span", { className: "sh-chip-n" }, String(counts.get(agent.id) ?? 0)),
                  ),
                ),
              ),
              h(
                "div",
                { className: "sh-chips" },
                ...[
                  ["project", t("groupProject")],
                  ["agent", t("groupAgent")],
                  ["flat", t("groupFlat")],
                ].map(([value, label]) =>
                  h(
                    "button",
                    {
                      key: value,
                      type: "button",
                      className: `sh-chip${group === value ? " sh-chip-on" : ""}`,
                      title: t("groupHint"),
                      onClick: () => setGroup(value),
                    },
                    label,
                  ),
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: `sh-chip${onlyRunning ? " sh-chip-on" : ""}`,
                    title: t("onlyRunningHint"),
                    onClick: () => setOnlyRunning((current) => !current),
                  },
                  t("onlyRunning"),
                  runningCount > 0 && h("span", { className: "sh-chip-n" }, String(runningCount)),
                ),
                h(
                  "button",
                  { type: "button", className: "sh-chip", title: t("configHint"), onClick: () => configOpen.set(true) },
                  t("configMode"),
                ),
                h(
                  "button",
                  { type: "button", className: "sh-chip", title: t("hostsHint"), onClick: () => hostsOpen.set(true) },
                  t("hostsMode"),
                ),
                variant === "sidebar" &&
                  h(
                    "button",
                    {
                      type: "button",
                      className: "sh-icon-btn",
                      disabled: loading,
                      onClick: () => load(true),
                      title: loading ? t("refreshing") : t("refresh"),
                      "aria-label": t("refresh"),
                    },
                    h(RefreshIcon),
                  ),
              ),
            ),
            h(
              "div",
              { className: "sh-scroll" },
              error !== null
                ? h("div", { className: "sh-empty" }, t("failed", { message: error }))
                : visible.length === 0 && (loading || isConnecting())
                  ? h("div", { className: "sh-empty" }, isConnecting() ? connectingCopy(t) : t("refreshing"))
                : visible.length === 0
                  ? h("div", { className: "sh-empty" }, [t("empty"), t("emptyHint")].join(" "))
                  : groups.map((bucket) => {
                      const id = bucket.key ?? "__flat";
                      const isCollapsed = collapsed.has(id);
                      const live = bucket.items.reduce((total, card) => total + (runningKeys.has(card.key) ? 1 : 0), 0);
                      // A group opens on its newest page of *top-level* sessions;
                      // subagent sessions come into view by opening their parent.
                      const limit = Math.min(shown.get(id) ?? PAGE_SIZE, bucket.roots.length);
                      const hidden = bucket.roots.length - limit;

                      const renderRow = (card, depth) =>
                        h(
                          React.Fragment,
                          { key: card.key },
                          h(SessionRow, {
                            card,
                            t,
                            onContinue,
                            onReference,
                            onOpen,
                            onDelete,
                            onToggleTree: toggleTree,
                            onTogglePin,
                            transcriptCache,
                            onDragState: setDragging,
                            now,
                            running: runningKeys.has(card.key),
                            cmuxAvailable,
                            showAgent: group !== "agent",
                            depth,
                            descendants: bucket.descendants.get(card.key) ?? 0,
                            open: expandedTree.has(card.key),
                            pinned: pinnedSessions.has(card.key),
                          }),
                          expandedTree.has(card.key) &&
                            (bucket.children.get(card.key) ?? []).map((child) => renderRow(child, depth + 1)),
                        );

                      return h(
                        React.Fragment,
                        { key: id },
                        bucket.label !== null &&
                          h(
                            "div",
                            { className: "sh-group" },
                            h(
                              "button",
                              {
                                type: "button",
                                className: "sh-group-head",
                                onClick: () => toggleGroup(id),
                                title: bucket.path ?? (isCollapsed ? t("expand") : t("collapse")),
                                "aria-expanded": !isCollapsed,
                              },
                              h(
                                "span",
                                { className: `sh-group-arrow${isCollapsed ? "" : " sh-group-arrow-open"}`, "aria-hidden": true },
                                h(ChevronIcon),
                              ),
                              h("span", { className: "sh-group-folder", "aria-hidden": true }, h(FolderIcon)),
                              h("span", { className: "sh-group-name" }, bucket.label),
                              pinnedProjects.has(id) &&
                                h("span", { className: "sh-pin-mark", "aria-hidden": true }, h(PinIcon, { filled: true })),
                              bucket.latestAt > 0 &&
                                h(
                                  "span",
                                  {
                                    className: "sh-group-time",
                                    title: `${t("lastActive")}: ${new Date(bucket.latestAt).toLocaleString()}`,
                                  },
                                  formatWhen(bucket.latestAt, now),
                                ),
                              live > 0 && h("span", { className: "sh-group-count" }, `${live} ●`),
                              h("span", { className: "sh-group-count" }, String(bucket.items.length)),
                            ),
                            // A sibling of the header button, never a child: a button
                            // inside a button is invalid and swallows the click.
                            h(
                              "span",
                              { className: "sh-group-actions" },
                              bucket.path !== null &&
                                bucket.path !== undefined &&
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    className: "sh-icon-btn",
                                    title: t("openInVscode"),
                                    "aria-label": t("openInVscode"),
                                    onClick: () => onOpenVscode(bucket),
                                  },
                                  h(CodeIcon),
                                ),
                              bucket.path !== null &&
                                bucket.path !== undefined &&
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    className: "sh-icon-btn",
                                    title: t("newSession"),
                                    "aria-label": t("newSession"),
                                    onClick: () => onSpawnSession(bucket),
                                  },
                                  h(PlusIcon),
                                ),
                              h(
                                "button",
                                {
                                  type: "button",
                                  className: `sh-icon-btn${pinnedProjects.has(id) ? " sh-pin-on" : ""}`,
                                  title: pinnedProjects.has(id) ? t("unpinProject") : t("pinProject"),
                                  "aria-label": pinnedProjects.has(id) ? t("unpinProject") : t("pinProject"),
                                  "aria-pressed": pinnedProjects.has(id),
                                  onClick: () => onToggleProjectPin(bucket),
                                },
                                h(PinIcon, { filled: pinnedProjects.has(id) }),
                              ),
                              h(
                                "button",
                                {
                                  type: "button",
                                  className: "sh-icon-btn sh-icon-btn-danger",
                                  title: t("removeGroup"),
                                  "aria-label": t("removeGroup"),
                                  onClick: () => onDeleteGroup(bucket),
                                },
                                h(TrashIcon),
                              ),
                            ),
                          ),
                        !isCollapsed &&
                          h(
                            "div",
                            { className: "sh-rowlist" },
                            bucket.roots.slice(0, limit).map((card) => renderRow(card, 0)),
                            bucket.roots.length > PAGE_SIZE &&
                              h(
                                "button",
                                {
                                  type: "button",
                                  className: "sh-more",
                                  title: hidden > 0 ? t("moreHint", { n: PAGE_SIZE }) : t("lessHint"),
                                  onClick: () =>
                                    setShown((current) => {
                                      const next = new Map(current);
                                      if (hidden > 0) next.set(id, limit + PAGE_SIZE);
                                      else next.set(id, PAGE_SIZE);
                                      return next;
                                    }),
                                },
                                hidden > 0 ? `${t("showMore")} · ${hidden}` : t("showLess"),
                              ),
                          ),
                      );
                    }),
            ),
            h(
              "div",
              { className: "sh-foot" },
              h(MenubarToggle, { t, say }),
              h("span", { className: "sh-spacer" }),
              panelState.toast !== null &&
                h(
                  "span",
                  { className: `sh-toast${panelState.toast.error ? " sh-toast-error" : ""}` },
                  panelState.toast.message,
                ),
              runningCount > 0 && h("span", { className: "sh-group-count" }, `${runningCount} ● ${t("running")}`),
              h("span", { className: "sh-group-count" }, t("countOf", { n: visible.length, total: sessions.length })),
            ),
        );
      }

      /**
       * The frame-wide overlay, opened from the sidebar foot.
       *
       * While a card is dragged, the backdrop must stop intercepting pointer
       * events so the composer underneath becomes the drop target. That is
       * applied directly to the node — re-rendering the drag source mid-drag
       * cancels the drag in some browsers.
       */
      function Overlay() {
        const state = React.useSyncExternalStore(panel.subscribe, panel.get, panel.get);
        const face = React.useSyncExternalStore(composer.subscribe, composer.get, composer.get);
        const backdropRef = React.useRef(null);

        const close = React.useCallback(() => panel.set({ ...panel.get(), open: false }), []);
        useEscape(state.open, close);

        const setDragging = React.useCallback((active) => {
          const node = backdropRef.current;
          if (node === null) return;
          node.style.pointerEvents = active ? "none" : "";
          node.style.opacity = active ? "0.25" : "";
        }, []);

        if (!state.open) return null;

        return h(
          "div",
          { className: "sh-backdrop", ref: backdropRef, onClick: close },
          h(
            "div",
            {
              className: "sh-card",
              role: "dialog",
              "aria-modal": "true",
              "aria-label": t("title"),
              onClick: (event) => event.stopPropagation(),
            },
            h(HubBody, { variant: "overlay", composerFace: face, setDragging, close }),
          ),
        );
      }

      /**
       * The right Sidebar's tab body.
       *
       * This seat is session-scoped, so it already holds the live composer's
       * `inputActions` — "Continue here" needs no bridge here. And because the
       * column sits beside the conversation rather than over it, a card drags
       * straight onto the composer with no pointer-event games.
       */
      function SidebarTab(props) {
        const sessionId = props?.sessionId ?? null;
        const inputActions = props?.inputActions ?? null;
        const face = React.useMemo(() => ({ sessionId, inputActions }), [sessionId, inputActions]);
        const [mode, setMode] = React.useState("sessions");
        // The live view writes into the same composer the list does, so both
        // modes offer identical verbs.
        const liveContinue = React.useCallback((card) => continueSession(card, face, noop), [face]);
        const liveOpen = React.useCallback((card, event) => openSession(card, noop, null, anchorOf(event)), []);
        // The stop control lives with the tile, but the confirmation is an
        // overlay: a dialog rendered inside the Sidebar's pane would be clipped.
        const liveKill = React.useCallback((session) => killing.set({ session }), []);
        return h(
          "div",
          { className: "sh-sidebar" },
          // Two modes, one column: browse the corpus, or watch what is live.
          h(
            "div",
            { className: "sh-modes", role: "tablist" },
            ...[
              ["sessions", t("modeList")],
              ["live", t("live")],
            ].map(([value, label]) =>
              h(
                "button",
                {
                  key: value,
                  type: "button",
                  role: "tab",
                  "aria-selected": mode === value,
                  // The two tabs look alike and their labels are one word each;
                  // say what they actually show.
                  title: value === "live" ? t("modeLiveHint") : t("modeListHint"),
                  className: `sh-chip${mode === value ? " sh-chip-on" : ""}`,
                  onClick: () => setMode(value),
                },
                label,
              ),
            ),
          ),
          mode === "live"
            ? h(
                React.Fragment,
                null,
                // The live view is about a machine too, so it says which one.
                h(EnvironmentBar),
                h(LivePanel, {
                  onContinue: liveContinue,
                  onOpen: liveOpen,
                  onKill: liveKill,
                  transcriptCache,
                  onDragState: noop,
                }),
              )
            : h(HubBody, { variant: "sidebar", composerFace: face, setDragging: noop, close: noop }),
        );
      }

      /**
       * The session reader.
       *
       * A read-only scroller over one session's turns, in the frame-wide overlay
       * so the narrow right sidebar does not have to fit it.
       */
      function PreviewDialog() {
        const state = React.useSyncExternalStore(reading.subscribe, reading.get, reading.get);
        const [data, setData] = React.useState(null);
        const [error, setError] = React.useState(null);

        const close = React.useCallback(() => reading.set(null), []);
        // Which turns have their working-out opened. Kept per dialog, not per
        // turn, so opening one does not close another.
        const [expanded, setExpanded] = React.useState(() => new Set());
        useEscape(state !== null, close);

        React.useEffect(() => {
          if (state === null) return undefined;
          let cancelled = false;
          setData(null);
          setError(null);
          hub("messages", { key: state.key })
            .then((result) => {
              if (!cancelled) setData(result);
            })
            .catch((caught) => {
              if (!cancelled) setError(String(caught?.message ?? caught));
            });
          return () => {
            cancelled = true;
          };
        }, [state]);

        if (state === null) return null;

        const turns =
          data === null
            ? null
            : (() => {
                // Who a turn is attributed to. An app context turn is neither
                // the person nor the agent — it is something a widget handed
                // over — so it says so instead of borrowing a name.
                const speaker = (message) =>
                  message.role === "context"
                    ? [
                        t("appContext"),
                        message.source === "visualization"
                          ? t("appContextWidget")
                          : message.source === "mcp_app"
                            ? t("appContextApp")
                            : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : t("you");
                const render = (message, who, key) =>
                  h(
                    "div",
                    { key, className: `sh-turn sh-turn-${message.role}` },
                    h(
                      "div",
                      { className: "sh-turn-head" },
                      h("span", { className: `sh-turn-dot sh-turn-dot-${message.role}`, "aria-hidden": true }),
                      h("span", { className: "sh-turn-who" }, who),
                      h("span", { className: "sh-spacer" }),
                      typeof message.at === "string" && h("span", { className: "sh-turn-at" }, message.at),
                    ),
                    h(
                      "div",
                      { className: "sh-turn-body" },
                      turnParts(message.text).map((block, part) =>
                        block.kind === "tool"
                          ? h("div", { key: part, className: "sh-turn-tool" }, h("span", { className: "sh-turn-tool-name" }, block.text))
                          : h("div", { key: part, className: "sh-turn-text" }, mdBlocks(block.text)),
                      ),
                    ),
                  );

                return groupTurns(data.messages).map((turn, index) => {
                  // A compaction is not a request with an answer; it is a seam in
                  // the record, and its own summary is what it was replaced with.
                  if (turn.lead !== null && turn.lead.role === "compacted") {
                    const openSummary = expanded.has(index);
                    return h(
                      "div",
                      { key: index, className: "sh-turn-group sh-compacted" },
                      h(
                        "button",
                        {
                          type: "button",
                          className: "sh-steps-toggle",
                          "aria-expanded": openSummary,
                          onClick: () => {
                            setExpanded((current) => {
                              const next = new Set(current);
                              if (next.has(index)) next.delete(index);
                              else next.add(index);
                              return next;
                            });
                          },
                          title: openSummary ? t("hideSummary") : t("showSummary"),
                        },
                        h(
                          "span",
                          { className: `sh-group-arrow${openSummary ? " sh-group-arrow-open" : ""}`, "aria-hidden": true },
                          h(ChevronIcon),
                        ),
                        h("span", { className: "sh-compacted-label" }, t("compacted")),
                        typeof turn.lead.at === "string" && h("span", { className: "sh-turn-at" }, turn.lead.at),
                        turn.lead.collapsed !== null &&
                          h("span", { className: "sh-compacted-count" }, t("collapsedTokens", { n: turn.lead.collapsed.toLocaleString() })),
                      ),
                      openSummary && h("div", { className: "sh-turn sh-turn-compacted" },
                        h("div", { className: "sh-turn-body" }, h("div", { className: "sh-turn-text" }, turn.lead.text))),
                    );
                  }
                  const steps = turn.steps;
                  const answer = steps.length > 0 ? steps[steps.length - 1] : null;
                  const middle = steps.slice(0, -1);
                  const open = expanded.has(index);
                  const toggle = () => {
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(index)) next.delete(index);
                      else next.add(index);
                      return next;
                    });
                  };
                  return h(
                    "div",
                    { key: index, className: "sh-turn-group" },
                    turn.lead !== null && render(turn.lead, speaker(turn.lead), `u${index}`),
                    middle.length > 0 &&
                      h(
                        "button",
                        {
                          type: "button",
                          className: "sh-steps-toggle",
                          "aria-expanded": open,
                          onClick: toggle,
                          title: open ? t("hideSteps") : t("showSteps"),
                        },
                        h(
                          "span",
                          { className: `sh-group-arrow${open ? " sh-group-arrow-open" : ""}`, "aria-hidden": true },
                          h(ChevronIcon),
                        ),
                        t("stepsCount", { n: middle.length }),
                      ),
                    middle.length > 0 && open && middle.map((message, step) => render(message, data.agentLabel, `m${index}-${step}`)),
                    answer !== null && render(answer, data.agentLabel, `a${index}`),
                  );
                });
              })();

        return h(
          "div",
          { className: "sh-backdrop", onClick: close },
          h(
            "div",
            {
              className: "sh-dialog sh-read",
              role: "dialog",
              "aria-modal": "true",
              "aria-label": t("readSession"),
              onClick: (event) => event.stopPropagation(),
            },
            h(
              "div",
              { className: "sh-read-head" },
              h("span", { className: `sh-agent-dot sh-agent-dot-${data === null ? "dsh" : data.agent}`, "aria-hidden": true }),
              h("span", { className: "sh-lp-agent" }, data === null ? "" : data.agentLabel),
              h("span", { className: "sh-read-title" }, state.title),
              h("span", { className: "sh-spacer" }),
              data !== null && data.model !== null && h("span", { className: "sh-read-model", title: t("detailModel") }, data.model),
              data !== null && h("span", { className: "sh-group-count" }, String(data.total)),
              h(
                "button",
                { type: "button", className: "sh-btn sh-close", onClick: close, title: t("close"), "aria-label": t("close") },
                "\u2715",
              ),
            ),
            error !== null
              ? h("div", { className: "sh-empty" }, error)
              : turns === null
                ? h("div", { className: "sh-empty" }, t("loading"))
                : h(
                    "div",
                    { className: "sh-read-body" },
                    data.truncated && h("div", { className: "sh-read-note" }, t("truncatedNote", { n: data.total })),
                    turns.length === 0 ? h("div", { className: "sh-empty" }, t("noTurns")) : turns,
                  ),
          ),
        );
      }

      /**
       * The delete confirmation.
       *
       * It renders in the frame-wide overlay rather than inside the panel, so one
       * dialog serves both entry points: the right Sidebar's pane clips its own
       * overflow, and a confirmation must never be clipped.
       */
      function DeleteDialog() {
        const state = React.useSyncExternalStore(confirming.subscribe, confirming.get, confirming.get);
        const [busy, setBusy] = React.useState(false);
        const [error, setError] = React.useState(null);
        const [withRunning, setWithRunning] = React.useState(false);
        /** Set only on a remote environment, where liveness cannot be checked. */
        const [acknowledged, setAcknowledged] = React.useState(false);

        const close = React.useCallback(() => {
          if (busy) return;
          confirming.set(null);
        }, [busy]);

        useEscape(state !== null, close);
        React.useEffect(() => {
          setBusy(false);
          setError(null);
          setWithRunning(false);
          setAcknowledged(false);
        }, [state]);

        if (state === null) return null;

        const isGroup = state.kind === "group";
        const card = state.card ?? null;
        const total = isGroup ? state.total : 1;
        const running = isGroup ? state.running : card.running === true ? 1 : 0;
        // Skipping is the default for a bulk delete: a project-wide sweep should
        // remove what it can and report the rest, never fail as a whole.
        const willDelete = isGroup ? total - (withRunning ? 0 : running) : 1;
        /**
         * On another machine the Host refuses until it is told the caller knows
         * liveness was not checked — the remote process table is invisible from
         * here, so the usual "is it running" guard cannot fire at all. The
         * acknowledgement is required *before* the button is live, because a
         * refusal after the fact is a worse way to learn that.
         */
        const remoteLabel = onRemoteEnvironment() ? environment.get()?.active?.label ?? null : null;
        const blocked = remoteLabel !== null && !acknowledged;

        const run = async () => {
          setBusy(true);
          setError(null);
          try {
            if (isGroup) {
              const result = await hub("delete-many", { keys: state.keys, force: withRunning || acknowledged });
              if (result.ok !== true) throw new Error(result.error ?? "delete failed");
              confirming.set(null);
              say(t("deletedMany", { n: result.deleted, m: result.skipped }));
            } else {
              const result = await hub("delete", { key: card.key, force: card.running === true || acknowledged });
              if (result.ok !== true) throw new Error(result.error ?? "delete failed");
              confirming.set(null);
              say(t("deleted", { agent: card.agentLabel }));
            }
            revision.set(revision.get() + 1);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        };

        return h(
          "div",
          { className: "sh-backdrop", onClick: close },
          h(
            "div",
            {
              className: "sh-dialog",
              role: "alertdialog",
              "aria-modal": "true",
              "aria-label": isGroup ? t("deleteGroupTitle") : t("deleteTitle"),
              onClick: (event) => event.stopPropagation(),
            },
            h("div", { className: "sh-dialog-title" }, isGroup ? t("deleteGroupTitle") : t("deleteTitle")),
            isGroup
              ? h(
                  "div",
                  null,
                  h("div", { className: "sh-dialog-session" }, h("span", { className: "sh-group-folder" }, h(FolderIcon)), h("span", { className: "sh-row-title" }, state.label)),
                  state.path !== null && h("div", { className: "sh-dialog-path" }, state.path),
                  h(
                    "div",
                    { className: "sh-chips", style: { marginTop: 8 } },
                    state.agents.map((agent) => h("span", { key: agent, className: "sh-chip" }, agent)),
                    h("span", { className: "sh-chip" }, t("count", { n: total })),
                  ),
                )
              : h(
                  React.Fragment,
                  null,
                  h(
                    "div",
                    { className: "sh-dialog-session" },
                    h("span", { className: `sh-agent-dot sh-agent-dot-${card.agent}` }),
                    h("span", { className: "sh-row-title" }, card.title),
                  ),
                  h("div", { className: "sh-dialog-meta" }, [card.agentLabel, card.project, card.cwd].filter(Boolean).join(" · ")),
                  // DSH keeps one directory per session; that directory is the target.
                  h("div", { className: "sh-dialog-path" }, card.agent === "dsh" ? parentOf(card.file) : card.file),
                ),
            h("div", { className: "sh-dialog-warn" }, isGroup ? t("deleteGroupBody", { n: total }) : t("deleteBody", { agent: card.agentLabel })),
            running > 0 &&
              isGroup &&
              h(
                "label",
                { className: "sh-dialog-check" },
                h("input", { type: "checkbox", checked: withRunning, disabled: busy, onChange: (event) => setWithRunning(event.target.checked) }),
                h("span", null, t("alsoRunning", { n: running })),
              ),
            running > 0 && !isGroup && h("div", { className: "sh-dialog-danger" }, t("deleteRunning")),
            running > 0 && isGroup && !withRunning && h("div", { className: "sh-dialog-warn" }, t("deleteGroupRunning", { n: running })),
            // Only ever on a remote environment: the guard that normally protects
            // a live session cannot see across the connection.
            remoteLabel !== null && h("div", { className: "sh-dialog-danger" }, t("deleteRemote", { label: remoteLabel })),
            remoteLabel !== null &&
              h(
                "label",
                { className: "sh-dialog-check" },
                h("input", {
                  type: "checkbox",
                  checked: acknowledged,
                  disabled: busy,
                  onChange: (event) => setAcknowledged(event.target.checked),
                }),
                h("span", null, t("deleteRemoteForce", { label: remoteLabel })),
              ),
            error !== null && h("div", { className: "sh-dialog-danger" }, error),
            h(
              "div",
              { className: "sh-dialog-actions" },
              h("button", { type: "button", className: "sh-btn", disabled: busy, onClick: close }, t("cancel")),
              h(
                "button",
                {
                  type: "button",
                  className: `sh-btn sh-danger${running > 0 || error !== null || remoteLabel !== null ? " sh-danger-strong" : ""}`,
                  disabled: busy || willDelete === 0 || blocked,
                  onClick: run,
                },
                busy
                  ? t("deleting")
                  : isGroup
                    ? t("deleteGroupAction", { n: willDelete })
                    : running > 0
                      ? t("deleteForce")
                      : t("remove"),
              ),
            ),
          ),
        );
      }

      /**
       * cmux refused: what happens instead.
       *
       * A floating panel rather than a dimmed backdrop, because the decision
       * belongs to the control that was clicked, and the command it would run is
       * shown so the answer is not a guess. Nothing here opens a window on its
       * own: preferring cmux is the whole point, and opening Terminal.app anyway
       * is exactly the second window this asks about.
       */
      function FallbackDialog() {
        const state = React.useSyncExternalStore(fallback.subscribe, fallback.get, fallback.get);
        const [busy, setBusy] = React.useState(false);
        const [error, setError] = React.useState(null);

        const close = React.useCallback(() => {
          if (busy) return;
          fallback.set(null);
        }, [busy]);

        useEscape(state !== null, close);
        React.useEffect(() => {
          setBusy(false);
          setError(null);
        }, [state]);

        if (state === null) return null;

        const remoteLabel =
          state.environment === null ? null : environment.get()?.active?.label ?? state.environment;

        const runNative = async () => {
          setBusy(true);
          setError(null);
          try {
            const result =
              state.action === "spawn"
                ? await hub("spawn", { agent: state.agent, cwd: state.cwd, native: true })
                : await hub("open", { key: state.key, via: state.via ?? undefined, native: true });
            if (result.ok !== true) throw new Error(result.error ?? "the native terminal could not be opened");
            fallback.set(null);
            say(t("opened", { terminal: result.terminal ?? "Terminal" }));
            revision.set(revision.get() + 1);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        };

        const runInTab = async () => {
          setBusy(true);
          setError(null);
          const failure = await typeInTerminalTab(state.command);
          setBusy(false);
          if (failure === null) {
            fallback.set(null);
            say(t("typedInTerminal"));
            return;
          }
          setError(failure);
        };

        const at = state.at ?? null;
        const place =
          at === null
            ? { left: "50%", top: "50%", transform: "translate(-50%, -50%)" }
            : {
                left: `max(8px, min(${Math.round(at.x)}px, calc(100vw - 372px)))`,
                top: `max(8px, min(${Math.round(at.y)}px, calc(100vh - 264px)))`,
              };

        return h(
          "div",
          { className: "sh-backdrop sh-backdrop-clear", onClick: close },
          h(
            "div",
            {
              className: "sh-card sh-card-ways sh-pop",
              style: place,
              role: "dialog",
              "aria-modal": "false",
              "aria-label": t("cmuxFailedTitle"),
              onClick: (event) => event.stopPropagation(),
            },
            h(
              "div",
              { className: "sh-head" },
              h(HubIcon, { size: 16 }),
              h("span", { className: "sh-title sh-pop-title" }, t("cmuxFailedTitle")),
              state.label !== null && state.label !== undefined && h("span", { className: "sh-sub" }, state.label),
              h("button", { type: "button", className: "sh-btn sh-close", onClick: close, title: t("close"), "aria-label": t("close") }, "✕"),
            ),
            h("div", { className: "sh-sub sh-ways-note" }, t("cmuxFailedBody")),
            // cmux's own words, verbatim: a paraphrase of "not permitted" reads
            // as a plugin bug, and the real one names what to do about it.
            state.reason !== null && state.reason !== "" && h("div", { className: "sh-way-id" }, state.reason),
            state.command !== null && state.command !== "" && h("div", { className: "sh-way-id" }, state.command),
            // Typing into this window's terminal is offered only when the command
            // carries its own `cd` — a remote open's whole `ssh -t …` does. A local
            // resume command does not, and this window's tab is not the project's
            // directory, so it would resume the session somewhere else entirely:
            // for that case a native window (which starts in the right place) is
            // the honest answer.
            remoteLabel !== null &&
              state.command !== null &&
              state.command !== "" &&
              h(
                "div",
                { className: "sh-ways", style: { marginTop: 8 } },
                h(
                  "button",
                  { type: "button", className: "sh-way", disabled: busy, onClick: runInTab },
                  h("span", { className: "sh-way-label" }, t("typeInTab")),
                ),
              ),
            error !== null && h("div", { className: "sh-dialog-danger" }, error),
            h(
              "div",
              { className: "sh-dialog-actions", style: { marginTop: 10 } },
              h("button", { type: "button", className: "sh-btn", disabled: busy, onClick: close }, t("cancel")),
              h(
                "button",
                { type: "button", className: "sh-btn", disabled: busy, onClick: runNative },
                busy ? t("loading") : t("useNative"),
              ),
            ),
          ),
        );
      }

      /**
       * Stop a running agent.
       *
       * The confirmation is deliberate and thin: the signal is a request, so the
       * dialog says what it will send and to which process, and the agent gets to
       * finish its own shutdown. A remote process says which machine the signal
       * travels to, because "stop" on a pid that is not here is worth saying out
       * loud.
       */
      function KillDialog() {
        const state = React.useSyncExternalStore(killing.subscribe, killing.get, killing.get);
        const [busy, setBusy] = React.useState(false);
        const [error, setError] = React.useState(null);

        const close = React.useCallback(() => {
          if (busy) return;
          killing.set(null);
        }, [busy]);

        useEscape(state !== null, close);
        React.useEffect(() => {
          setBusy(false);
          setError(null);
        }, [state]);

        if (state === null) return null;
        const session = state.session;
        // The live view only ever shows the active machine's processes, so the
        // environment at the moment of the click is where this pid lives.
        const remoteLabel = onRemoteEnvironment() ? environment.get()?.active?.label ?? null : null;

        const run = async () => {
          setBusy(true);
          setError(null);
          try {
            const result = await hub("kill", { key: session.key });
            if (result.ok !== true) throw new Error(result.error ?? "kill failed");
            killing.set(null);
            say(t("killed", { agent: session.agentLabel }));
            revision.set(revision.get() + 1);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        };

        return h(
          "div",
          { className: "sh-backdrop", onClick: close },
          h(
            "div",
            {
              className: "sh-dialog",
              role: "alertdialog",
              "aria-modal": "true",
              "aria-label": t("killTitle"),
              onClick: (event) => event.stopPropagation(),
            },
            h("div", { className: "sh-dialog-title" }, t("killTitle")),
            h(
              "div",
              { className: "sh-dialog-session" },
              h("span", { className: `sh-agent-dot sh-agent-dot-${session.agent}` }),
              h("span", { className: "sh-row-title" }, session.title),
            ),
            h("div", { className: "sh-dialog-meta" }, [session.agentLabel, session.project, session.cwd].filter(Boolean).join(" · ")),
            h("div", { className: "sh-dialog-warn" }, t("killBody", { agent: session.agentLabel, pid: session.pid })),
            remoteLabel !== null && h("div", { className: "sh-dialog-danger" }, t("killRemote", { label: remoteLabel })),
            error !== null && h("div", { className: "sh-dialog-danger" }, error),
            h(
              "div",
              { className: "sh-dialog-actions" },
              h("button", { type: "button", className: "sh-btn", disabled: busy, onClick: close }, t("cancel")),
              h(
                "button",
                { type: "button", className: "sh-btn sh-danger sh-danger-strong", disabled: busy, onClick: run },
                busy ? t("killing") : t("killAction"),
              ),
            ),
          ),
        );
      }

      /**
       * Start a DSH session in a project.
       *
       * `openWorkspace` is the DSH-native verb: it reuses a blank session in
       * that workspace or creates one, then brings it on screen. The workspace
       * is looked up by path first, so a project that already exists is not
       * registered twice.
       */
      async function startDshSession(cwd, faces) {
        const uiWorkspace = faces.uiWorkspace();
        const workspaces = faces.workspaces();
        if (uiWorkspace === null || workspaces === null) throw new Error(t("noWorkspace"));

        let workspaceId;
        const items = workspaces.list?.getSnapshot?.().items;
        if (Array.isArray(items)) {
          workspaceId = items.find((item) => item.path === cwd)?.workspaceId;
        }
        if (workspaceId === undefined && typeof workspaces.create === "function") {
          const view = await workspaces.create({ path: cwd });
          workspaceId = view?.workspaceId ?? view?.id;
        }
        if (workspaceId === undefined) throw new Error(`no DSH workspace for ${cwd}`);
        await uiWorkspace.openWorkspace(workspaceId);
      }

      /**
       * The "start a session here" picker.
       *
       * DSH owns its workspace registry, so a DSH session is created through the
       * client; the command-line agents are launched by the Host in a terminal
       * at the project directory.
       */
      /**
       * Which way to open this session.
       *
       * A small floating panel, not a modal: how to open a row is a detail of
       * that row, and dimming the whole window for a two-item list made it look
       * like a decision about everything. It lands under the control that was
       * clicked, and closes on a click anywhere else.
       *
       * The list is the adapter's declarations — nothing here decides what an
       * agent can do, it only asks.
       */
      function WayDialog() {
        const state = React.useSyncExternalStore(ways.subscribe, ways.get, ways.get);
        const [busy, setBusy] = React.useState(false);

        const close = React.useCallback(() => {
          if (busy) return;
          ways.set(null);
        }, [busy]);

        useEscape(state !== null, close);
        React.useEffect(() => setBusy(false), [state]);

        if (state === null) return null;

        const card = state.card;
        const label = (way) => {
          if (way.id === "app") return t("wayApp", { label: way.label ?? "app" });
          if (way.id === "focus") {
            const target = way.target ?? "";
            return target === "" ? t("wayFocusAny") : t("wayFocus", { label: target });
          }
          return t("wayTerminal");
        };

        const pick = async (way) => {
          setBusy(true);
          try {
            await openSession(card, close, way.id);
          } finally {
            setBusy(false);
          }
        };

        // Clamped in CSS rather than measured: `max`/`min` against the viewport
        // hold it on screen at every edge without a layout pass, so it is never
        // painted in one place and then moved to another.
        const at = state.at ?? null;
        const place =
          at === null
            ? { left: "50%", top: "50%", transform: "translate(-50%, -50%)" }
            : {
                left: `max(8px, min(${Math.round(at.x)}px, calc(100vw - 372px)))`,
                top: `max(8px, min(${Math.round(at.y)}px, calc(100vh - 264px)))`,
              };

        return h(
          "div",
          { className: "sh-backdrop sh-backdrop-clear", onClick: close },
          h(
            "div",
            {
              className: "sh-card sh-card-ways sh-pop",
              style: place,
              role: "dialog",
              "aria-modal": "false",
              "aria-label": t("openWaysTitle"),
              onClick: (event) => event.stopPropagation(),
            },
            h(
              "div",
              { className: "sh-head" },
              h(HubIcon, { size: 16 }),
              h("span", { className: "sh-title sh-pop-title" }, t("openWaysTitle")),
              h("span", { className: "sh-sub" }, `${card.agentLabel} · ${card.title}`),
              h("button", { type: "button", className: "sh-btn sh-close", onClick: close, title: t("close"), "aria-label": t("close") }, "✕"),
            ),
            h(
              "div",
              { className: "sh-ways" },
              (card.ways ?? []).map((way) =>
                h(
                  "button",
                  {
                    key: way.id,
                    type: "button",
                    className: "sh-way",
                    disabled: busy,
                    title: label(way),
                    "aria-label": label(way),
                    onClick: () => pick(way),
                  },
                  h("span", { className: "sh-way-label" }, label(way)),
                  h("span", { className: "sh-way-id" }, way.id),
                ),
              ),
            ),
          ),
        );
      }

      function SpawnDialog() {
        const state = React.useSyncExternalStore(spawning.subscribe, spawning.get, spawning.get);
        const [busy, setBusy] = React.useState(false);
        const [error, setError] = React.useState(null);

        const close = React.useCallback(() => {
          if (busy) return;
          spawning.set(null);
        }, [busy]);

        useEscape(state !== null, close);
        React.useEffect(() => {
          setBusy(false);
          setError(null);
        }, [state]);

        if (state === null) return null;

        const start = async (agent) => {
          setBusy(true);
          setError(null);
          try {
            // Starting a DSH session means registering a workspace in *this*
            // machine's registry, so on another machine it goes to the Host,
            // which refuses with the reason rather than creating something local
            // that points at a remote path.
            if (agent === "dsh" && !onRemoteEnvironment()) {
              await startDshSession(state.cwd, faces);
              say(t("startedDsh"));
            } else {
              // `launch: true` asks the Host for a *window* rather than a command
              // to type: on another machine that window is a cmux workspace named
              // `<alias>@<project>`, the same as opening a session there. Only a
              // Host that answers with the old `terminal-command` still gets typed
              // into this window's tab.
              const result = await hub("spawn", { agent, cwd: state.cwd, launch: true });
              if (result.ok !== true) throw new Error(result.error ?? "spawn failed");
              if (result.kind === "cmux-failed") {
                fallback.set({
                  action: "spawn",
                  agent,
                  cwd: state.cwd,
                  label: state.label,
                  command: result.command ?? null,
                  reason: result.reason ?? "",
                  environment: typeof result.environment === "string" ? result.environment : null,
                  at: null,
                });
                spawning.set(null);
                return;
              }
              if (result.kind === "terminal-command") {
                await runRemoteCommand(result.command, {
                  // Same two flags as the open path, for the same reason: a Host
                  // that predates `native` still understands `launch`.
                  onLaunch: () => hub("spawn", { agent, cwd: state.cwd, launch: true, native: true }),
                  onCopy: async (reason) => {
                    try {
                      await navigator.clipboard.writeText(result.command);
                      say(`${t("copied")} — ${result.command}`);
                    } catch {
                      say(t("terminalFallback", { message: reason }), true);
                    }
                  },
                });
                close();
                return;
              }
              const label = SPAWNABLE.find((entry) => entry.id === agent)?.label ?? agent;
              say(t("started", { agent: label }));
            }
            spawning.set(null);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        };

        return h(
          "div",
          { className: "sh-backdrop", onClick: close },
          h(
            "div",
            {
              className: "sh-dialog",
              role: "dialog",
              "aria-modal": "true",
              "aria-label": t("spawnTitle"),
              onClick: (event) => event.stopPropagation(),
            },
            h("div", { className: "sh-dialog-title" }, t("spawnTitle")),
            h(
              "div",
              { className: "sh-dialog-session" },
              h("span", { className: "sh-group-folder", "aria-hidden": true }, h(FolderIcon)),
              h("span", { className: "sh-row-title" }, state.label),
            ),
            h("div", { className: "sh-dialog-path" }, state.cwd),
            h("div", { className: "sh-dialog-warn" }, t("spawnBody", { project: state.label })),
            h(
              "div",
              { className: "sh-spawn-list" },
              SPAWNABLE.map((agent) =>
                h(
                  "button",
                  { key: agent.id, type: "button", className: "sh-btn sh-spawn-btn", disabled: busy, onClick: () => start(agent.id) },
                  h("span", { className: `sh-agent-dot sh-agent-dot-${agent.id}`, "aria-hidden": true }),
                  h("span", null, agent.label),
                ),
              ),
            ),
            error !== null && h("div", { className: "sh-dialog-danger" }, error),
            h(
              "div",
              { className: "sh-dialog-actions" },
              h("button", { type: "button", className: "sh-btn", disabled: busy, onClick: close }, t("cancel")),
            ),
          ),
        );
      }

    /**
     * The dock above the composer.
     *
     * One job: forward *this* conversation's session id and input actions to the
     * panel, which needs them to continue a session where it is being read. It
     * renders nothing itself — the composer below is the only input there is.
     *
     * Session-scoped, so the seat already holds the live composer's actions; it
     * publishes them to a plain store only so the list and the view can reach
     * them from elsewhere in the panel.
     */
    function Bridge(props) {
      const actions = props?.inputActions ?? null;
      const sessionId = props?.sessionId ?? null;

      React.useEffect(() => {
        composer.set({ sessionId, inputActions: actions });
        return () => {
          if (composer.get().sessionId === sessionId) composer.set({ sessionId: null, inputActions: null });
        };
      }, [sessionId, actions]);

      return null;
    }

      return {
        Overlay,
        SidebarTab,
        DeleteDialog,
        WayDialog,
        SpawnDialog,
        PreviewDialog,
        ConfigDialog,
        HostsDialog,
        FallbackDialog,
        KillDialog,
        Bridge,
      };
    }

    /**
     * A session-scoped, render-nothing bridge.
     *
     * The panel lives at root scope but must write into the *current* composer.
     * The composer's `inputActions` are only reachable from a session-scoped
     * slot, so this entry publishes them for the panel to use.
     */
    /**
    /**
    /**
    /**
     * The live preview, as one of the right Sidebar tab's modes.
     *
     * A grid of small tiles — one per running agent — plus a detail panel for
     * whichever tile is selected. The grid answers "what is running at all";
     * the panel is for the questions that need room: which directory, how long
     * it has been up, what it has spent, and what it is waiting on.
     */
    function makeLivePanel(t) {
      function LiveTile({ session, selected, onSelect, onOpen, onKill, transcriptCache, onDragState }) {
        const { prefetch, onDragStart, onDragEnd } = useSessionDrag({ card: session, transcriptCache, onDragState });
        const pending = session.pending ?? null;
        // A tile is where "what is it costing" belongs next to "what is it doing",
        // but a session with no separate process (an in-app DSH one) has nothing
        // to report, and an empty row would read as zero rather than as "unknown".
        const hasResource = Number.isFinite(session.cpuPercent) || Number.isFinite(session.rssKb);
        // Nothing to signal without a process of its own, so a session that runs
        // inside this one never gets a stop control.
        const stoppable = Number.isInteger(session.pid) && session.pid > 0;

        return h(
          "div",
          {
            className: `sh-tile${selected ? " sh-tile-on" : ""}${pending !== null ? " sh-tile-wait" : ""}`,
            role: "button",
            tabIndex: 0,
            draggable: true,
            "aria-pressed": selected,
            onDragStart,
            onDragEnd,
            onPointerEnter: prefetch,
            onPointerDown: prefetch,
            onFocus: prefetch,
            onClick: onSelect,
            onKeyDown: (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              onSelect();
            },
            title: [session.agentLabel, session.cwd].filter(Boolean).join(" · "),
          },
          h(
            "div",
            { className: "sh-tile-head" },
            h("span", { className: `sh-agent-dot sh-agent-dot-${session.agent}`, "aria-hidden": true }),
            h("span", { className: "sh-tile-agent" }, session.agentLabel),
            h("span", { className: "sh-spacer" }),
            h("span", { className: "sh-tile-time" }, formatDuration(session.elapsedMs)),
            // Stopping is one click from the grid for the same reason opening is:
            // the tile is usually reached for one thing, and the confirmation is
            // the dialog's job rather than a second click here.
            stoppable &&
              h(
                "button",
                {
                  type: "button",
                  className: "sh-icon-btn sh-icon-btn-danger",
                  title: t("killSession"),
                  "aria-label": t("killSession"),
                  onClick: (event) => {
                    event.stopPropagation();
                    onKill(session);
                  },
                },
                h(StopIcon),
              ),
            // Jump straight out of the grid: opening the detail panel first is
            // two clicks for the one thing a tile is usually wanted for.
            h(
              "button",
              {
                type: "button",
                className: "sh-icon-btn",
                title: sessionOpenTitle(t, session),
                "aria-label": sessionOpenTitle(t, session),
                onClick: (event) => {
                  event.stopPropagation();
                  onOpen(session, event);
                },
              },
              h(OpenIcon),
            ),
          ),
          // The title is the point of a tile: without it the grid says "something
          // is running" but not what.
          h("span", { className: "sh-tile-title" }, session.title),
          hasResource &&
            h(
              "div",
              { className: "sh-tile-res" },
              h("span", { className: "sh-tile-cpu" }, formatCpu(session.cpuPercent)),
              h("span", { className: "sh-tile-res-sep" }, "\u00b7"),
              h("span", { className: "sh-tile-mem" }, formatMemory(session.rssKb)),
            ),
          h(
            "div",
            { className: "sh-tile-foot" },
            h("span", { className: "sh-tile-proj" }, session.project ?? "\u2014"),
            pending !== null &&
              h(
                "span",
                { className: `sh-tile-badge${pending.kind === "approval" ? " sh-tile-badge-wait" : ""}` },
                pending.kind === "approval" ? t("waitApproval") : t("waitTool"),
              ),
          ),
        );
      }

      function DetailLine({ label, value, mono }) {
        return h(
          "div",
          { className: "sh-lp-line" },
          h("span", { className: "sh-lp-k" }, label),
          h("span", { className: `sh-lp-v${mono === true ? " sh-lp-mono" : ""}` }, value),
        );
      }

      function LiveDetail({ session, onContinue, onOpen, onKill, onClose, transcriptCache, onDragState }) {
        const { prefetch, onDragStart, onDragEnd } = useSessionDrag({ card: session, transcriptCache, onDragState });
        const pending = session.pending ?? null;
        const tokens = session.tokens ?? null;
        const stoppable = Number.isInteger(session.pid) && session.pid > 0;

        const tokensText =
          tokens === null
            ? t("noTokens")
            : [
                `${t("tokIn")} ${formatTokens(tokens.input)}`,
                `${t("tokOut")} ${formatTokens(tokens.output)}`,
                tokens.cacheRead + tokens.cacheWrite > 0
                  ? `${t("tokCache")} ${formatTokens(tokens.cacheRead + tokens.cacheWrite)}`
                  : null,
                `${t("tokTotal")} ${formatTokens(tokens.total)}`,
              ]
                .filter(Boolean)
                .join(" · ");

        const waitingText =
          pending === null
            ? t("noWaiting")
            : [
                pending.kind === "approval" ? t("waitApproval") : t("waitTool"),
                pending.label,
                pending.count > 1 ? `\u00d7${pending.count}` : null,
              ]
                .filter(Boolean)
                .join(" · ");

        const uptimeText =
          session.elapsedMs === null || session.elapsedMs === undefined
            ? "\u2014"
            : `${formatDuration(session.elapsedMs)}${session.startedAt ? ` \u00b7 ${new Date(session.startedAt).toLocaleTimeString()}` : ""}`;

        const openTitle = sessionOpenTitle(t, session);

        return h(
          "div",
          {
            className: "sh-lp-card",
            draggable: true,
            onDragStart,
            onDragEnd,
            onPointerEnter: prefetch,
            onPointerDown: prefetch,
            onFocus: prefetch,
          },
          h(
            "div",
            { className: "sh-lp-card-head" },
            h("span", { className: `sh-agent-dot sh-agent-dot-${session.agent}`, "aria-hidden": true }),
            h("span", { className: "sh-lp-agent" }, session.agentLabel),
            h("span", { className: "sh-lp-proj" }, session.project ?? "\u2014"),
            h("span", { className: "sh-spacer" }),
            h(
              "span",
              { className: "sh-lp-actions" },
              h(
                "button",
                { type: "button", className: "sh-icon-btn", title: t("continue"), "aria-label": t("continue"), onClick: () => onContinue(session) },
                h(ContinueIcon),
              ),
              h(
                "button",
                { type: "button", className: "sh-icon-btn", title: openTitle, "aria-label": openTitle, onClick: () => onOpen(session) },
                h(OpenIcon),
              ),
              stoppable &&
                h(
                  "button",
                  {
                    type: "button",
                    className: "sh-icon-btn sh-icon-btn-danger",
                    title: t("killSession"),
                    "aria-label": t("killSession"),
                    onClick: () => onKill(session),
                  },
                  h(StopIcon),
                ),
              h(
                "button",
                { type: "button", className: "sh-icon-btn", title: t("close"), "aria-label": t("close"), onClick: onClose },
                h(CloseIcon),
              ),
            ),
          ),
          h("div", { className: "sh-lp-title" }, session.title),
          h(DetailLine, { label: t("detailDir"), value: session.cwd ?? "\u2014", mono: true }),
          // Only when there is something to explain: a row with nothing that can
          // open it says why here rather than in a toast after the click.
          blockedMessage(session, t) !== null && h(DetailLine, { label: t("detailOpen"), value: blockedMessage(session, t) }),
          h(DetailLine, { label: t("detailUptime"), value: uptimeText }),
          // Resource cost sits with uptime: both come from the same process row.
          h(DetailLine, { label: t("detailCpu"), value: formatCpu(session.cpuPercent) }),
          h(DetailLine, { label: t("detailMem"), value: formatMemory(session.rssKb) }),
          h(DetailLine, { label: t("detailModel"), value: session.model ?? "\u2014" }),
          h(DetailLine, { label: t("detailTokens"), value: tokensText }),
          // A session that switched models shows each one's own usage; a single
          // line would read as though the whole conversation ran on the last.
          ...Object.entries(session.models ?? {}).map(([name, usage]) =>
            h(DetailLine, {
              key: name,
              label: name,
              value: `${t("tokIn")} ${formatTokens(usage.input)} \u00b7 ${t("tokOut")} ${formatTokens(usage.output)} \u00b7 ${t("tokTotal")} ${formatTokens(usage.total)}`,
            }),
          ),
          h(DetailLine, { label: t("detailWaiting"), value: waitingText }),
          h(
            "div",
            { className: "sh-lp-line" },
            h("span", { className: "sh-lp-k" }, t("liveIn")),
            h("span", { className: "sh-lp-v" }, session.input ?? t("liveNothing")),
          ),
          h(
            "div",
            { className: "sh-lp-line" },
            h("span", { className: "sh-lp-k" }, t("liveOut")),
            h("span", { className: "sh-lp-v" }, session.output ?? t("liveNoOutput")),
          ),
          h("div", { className: "sh-lp-kind" }, session.source === "hook" ? t("liveHookSource") : t("liveStoreSource")),
        );
      }

      return function LivePanel({ onContinue, onOpen, onKill, transcriptCache, onDragState }) {
        const [state, setState] = React.useState({ running: 0, sessions: [], error: null });
        const [now, setNow] = React.useState(() => Date.now());
        const [reloadAt, setReloadAt] = React.useState(0);
        const [selected, setSelected] = React.useState(null);

        React.useEffect(() => {
          let cancelled = false;
          let inFlight = false;
          const tick = async () => {
            if (inFlight) return;
            inFlight = true;
            try {
              const result = await hub("preview");
              if (cancelled) return;
              setState({ running: result.runningCount ?? 0, sessions: result.sessions ?? [], error: null });
              setNow(Date.now());
            } catch (caught) {
              if (!cancelled) setState((current) => ({ ...current, error: String(caught?.message ?? caught) }));
            } finally {
              inFlight = false;
            }
          };
          const timer = setInterval(tick, 2000);
          tick();
          return () => {
            cancelled = true;
            clearInterval(timer);
          };
        }, [reloadAt]);

        // A session that stopped running must not leave its detail panel open.
        const detail = state.sessions.find((session) => session.key === selected) ?? null;

        return h(
          React.Fragment,
          null,
          h(
            "div",
            { className: "sh-head" },
            h("span", { className: "sh-lp-dot", "aria-hidden": true }),
            h("span", { className: "sh-title" }, t("live")),
            h("span", { className: "sh-group-count" }, t("liveRunning", { n: state.running })),
            h("span", { className: "sh-spacer" }),
            state.sessions.length > 1 && h("span", { className: "sh-group-count" }, t("liveHint")),
            h(
              "button",
              {
                type: "button",
                className: "sh-icon-btn",
                onClick: () => setReloadAt((value) => value + 1),
                title: t("refresh"),
                "aria-label": t("refresh"),
              },
              h(RefreshIcon),
            ),
          ),
          h(
            "div",
            { className: "sh-scroll" },
            state.error !== null
              ? h("div", { className: "sh-empty" }, state.error)
              : state.sessions.length === 0
                ? h("div", { className: "sh-empty" }, t("liveIdle"))
                : h(
                    React.Fragment,
                    null,
                    h(
                      "div",
                      { className: "sh-tiles" },
                      state.sessions.map((session) =>
                        h(LiveTile, {
                          key: session.key,
                          session,
                          selected: session.key === selected,
                          onOpen,
                          onKill,
                          onSelect: () => setSelected((current) => (current === session.key ? null : session.key)),
                          transcriptCache,
                          onDragState,
                        }),
                      ),
                    ),
                    detail !== null &&
                      h(LiveDetail, {
                        session: detail,
                        onContinue,
                        onOpen,
                        onKill,
                        onClose: () => setSelected(null),
                        transcriptCache,
                        onDragState,
                      }),
                  ),
          ),
        );
      };
    }

    /** The right Sidebar tab's chip content. Kept boxless so dockkit lays it out. */
    function makeTabTitle(t) {
      return function SessionHubTabTitle() {
        return h(
          "span",
          { className: "sh-tab-title" },
          h(HubIcon, { size: 15 }),
          h("span", { className: "sh-tab-title-label" }, t("tab")),
        );
      };
    }

    /* ---------------------------------------------------------------- *
     * Plugin
     * ---------------------------------------------------------------- */

    function apply(ctx) {
      installStyles();

      ctx.effect(() => ctx.locale.register(NS, { en: DICT_EN, zh: DICT_ZH }), "dsh-session-hub: dictionaries");
      const t = ctx.locale.bind(NS);

      // `uiWorkspace` is optional: without it, DSH sessions simply cannot be reopened.
      const faces = { uiWorkspace: () => null, workspaces: () => null, sidebarRight: () => null, webTerminals: () => null };

      /**
       * The two faces a remote session is opened through.
       *
       * Both optional: without them a remote session still opens, in a window the
       * Host launches instead of in this window's own terminal tab.
       */
      for (const name of ["sidebarRight", "webTerminals"]) {
        ctx.inject([name], (scoped) => {
          const read = () => scoped[name] ?? null;
          faces[name] = read;
          scoped.effect(() => {
            faces[name] = read;
            return () => {
              faces[name] = () => null;
            };
          }, `dsh-session-hub: ${name} face`);
        });
      }
      ctx.inject(["uiWorkspace"], (scoped) => {
        const read = () => scoped.uiWorkspace ?? null;
        faces.uiWorkspace = read;
        scoped.effect(() => {
          faces.uiWorkspace = read;
          return () => {
            faces.uiWorkspace = () => null;
          };
        }, "dsh-session-hub: uiWorkspace face");
      });

      // The workspace registry is what turns a project path into the workspace a
      // new DSH session can be created in.
      ctx.inject(["workspaces"], (scoped) => {
        const read = () => scoped.workspaces ?? null;
        faces.workspaces = read;
        scoped.effect(() => {
          faces.workspaces = read;
          return () => {
            faces.workspaces = () => null;
          };
        }, "dsh-session-hub: workspaces face");
      });

      const { Overlay, SidebarTab, DeleteDialog, WayDialog, SpawnDialog, PreviewDialog, ConfigDialog, HostsDialog, FallbackDialog, KillDialog, Bridge } =
        makeHub(ctx, t, faces);

      // Frame-wide entry + overlay.
      ctx.slots.inject("sidebar.footer.action", () =>
        ctx.slots.register(
          { name: "sidebar.footer.action", id: "session-hub", order: 20, locale: NS, label: () => t("entry") },
          makeEntry(t),
        ),
      );
      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register({ name: "shell.overlay", id: "session-hub-panel", order: 20, locale: NS }, Overlay),
      );

      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register({ name: "shell.overlay", id: "session-hub-confirm", order: 21, locale: NS }, DeleteDialog),
      );

      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register({ name: "shell.overlay", id: "session-hub-spawn", order: 22, locale: NS }, SpawnDialog),
      );

      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register({ name: "shell.overlay", id: "session-hub-preview", order: 23, locale: NS }, PreviewDialog),
      );

      // The config editor sits above everything else: it can be opened from the
      // panel or from the sidebar tab, and it is the one seat that writes.
      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register({ name: "shell.overlay", id: "session-hub-config", order: 24, locale: NS }, ConfigDialog),
      );

      // The machine manager. Reachable while an environment is unreachable, by
      // design: it is how you get out of one. Both dialogs register inside the
      // one callback: a comma after an arrow body would run the second register
      // eagerly, before the layout declares `shell.overlay`.
      ctx.slots.inject("shell.overlay", () => {
        const disposeHosts = ctx.slots.register(
          { name: "shell.overlay", id: "session-hub-hosts", order: 25, locale: NS },
          HostsDialog,
        );

        // Which way to open a session — a dialog rather than a popover, because a
        // list row has nowhere to put one that survives scrolling.
        const disposeWays = ctx.slots.register(
          { name: "shell.overlay", id: "session-hub-ways", order: 26, locale: NS },
          WayDialog,
        );

        // What happens when cmux refuses, and the stop confirmation. Both are
        // frame-wide for the same reason the delete dialog is: the Sidebar pane
        // clips its own overflow, and neither can be clipped.
        const disposeFallback = ctx.slots.register(
          { name: "shell.overlay", id: "session-hub-fallback", order: 27, locale: NS },
          FallbackDialog,
        );

        const disposeKill = ctx.slots.register(
          { name: "shell.overlay", id: "session-hub-kill", order: 28, locale: NS },
          KillDialog,
        );

        return () => {
          disposeKill();
          disposeFallback();
          disposeWays();
          disposeHosts();
        };
      });

      // The dock bridge that hands the overlay the live composer's actions.
      ctx.slots.inject("conversation.composer.dock", () =>
        ctx.slots.register({ name: "conversation.composer.dock", id: "session-hub-bridge", order: 1000, locale: NS }, Bridge),
      );

      // The live preview is a mode inside the right Sidebar's tab, not a strip
      // above the composer.

      /**
       * The right Sidebar tab — the seat meant for dragging, since the column
       * sits beside the conversation instead of over it.
       *
       * A tab type registers in two stages, the same public path every shipped
       * type uses: the type itself (which also contributes the guide card), then
       * its body and chip under the type's own id.
       */
      ctx.inject(["sidebarRightTabs"], (scoped) => {
        const tabs = scoped.sidebarRightTabs;
        if (tabs === undefined || typeof tabs.register !== "function") return;

        scoped.effect(
          () =>
            tabs.register({
              id: TAB_ID,
              kind: TAB_ID,
              title: () => t("tab"),
              guide: [{ order: 30, title: () => t("tab"), description: () => t("guide"), icon: HubIcon }],
            }),
          "dsh-session-hub: sidebar tab type",
        );
        scoped.slots.inject("sidebar.right.pane.tab", () =>
          scoped.slots.register({ name: "sidebar.right.pane.tab", key: TAB_ID, locale: NS }, SidebarTab),
        );
        scoped.slots.inject("sidebar.right.pane.tab.title", () =>
          scoped.slots.register({ name: "sidebar.right.pane.tab.title", key: TAB_ID }, makeTabTitle(t)),
        );
      });
    }

    return { name: "dsh-session-hub", inject: ["slots", "locale"], apply };
  },
});
