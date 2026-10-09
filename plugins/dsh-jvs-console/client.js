/**
 * dsh-jvs-console — Client half.
 *
 * One contribution: the right Sidebar's tab body. It reads the Zakl Agent repo
 * through the Host half's `/api/jvs-console` route and lets a person:
 *
 *   - see `jvs status` at a glance (branch, dirty files, memory, disk);
 *   - watch every `xy_proxy` tunnel and start / stop / restart it;
 *   - run the everyday `jvs` subcommands as chips, and re-run recent ones;
 *   - read the output in place, with its exit code and duration.
 *
 * Only theme tokens are used for styling, and no Harness Client package is
 * imported: the controls are plain markup so a host upgrade cannot blank the
 * slot entry.
 *
 * @module dsh-jvs-console/client
 */

window.__ModuleLoader__.load({
  id: "dsh-jvs-console",
  factory(require) {
    const React = require("react");
    const h = React.createElement;

    const NS = "jvs-console";
    const ROUTE = "/api/jvs-console";
    const STYLE_ID = "dsh-jvs-console/client.css";
    /** The right-Sidebar tab type's identity; also the key its body and chip use. */
    const TAB_ID = "dsh-jvs-console";

    /* ---------------------------------------------------------------- *
     * Dictionaries
     * ---------------------------------------------------------------- */

    const DICT_EN = {
      tab: "JVS Console",
      guide: "Zakl Agent quick console: proxy tunnels, status and jvs commands.",
      refresh: "Refresh",
      refreshing: "Refreshing…",
      auto: "Auto",
      root: "Repo",
      missing: "jvs.sh was not found in this repo.",
      status: "Status",
      tunnels: "Proxy tunnels",
      commands: "Commands",
      output: "Output",
      branch: "Branch",
      dirty: "{n} changed",
      clean: "clean",
      memories: "Memories",
      notes: "Notes",
      latest: "Latest memory",
      disk: "Disk",
      scripts: "Scripts",
      algorithms: "Algorithms",
      hoursAgo: "{n}h ago",
      daysAgo: "{n}d ago",
      justNow: "just now",
      running: "running",
      stopped: "stopped",
      start: "Start",
      stop: "Stop",
      restart: "Restart",
      url: "Copy URL",
      copied: "Copied",
      copy: "Copy",
      clear: "Clear",
      empty: "No output yet.",
      emptyHint: "Pick a command, or start a tunnel.",
      failed: "Failed: {message}",
      timedOut: "timed out",
      exit: "exit {code}",
      duration: "{ms} ms",
      tunnelNone: "No tunnel registered in zaklshell.",
      allTunnels: "All",
      busy: "Working…",
      blocked: "Not allowed",
      files: "Files",
      notCreated: "not created",
      functions: "Shell functions",
      functionsSearch: "Search functions and aliases…",
      functionsNone: "No function matches.",
      function: "fn",
      alias: "alias",
      recent: "Recent",
      noSession: "Open a conversation first — a repo file needs a session to authorize the read.",
      noResource: "File preview is unavailable in this build.",
      retry: "Retry",
      filesEmpty: "No file to open.",
      skills: "Skills",
      skillsSync: "Sync links",
      skillsSyncHint: "Re-run the repo's own sync_skills_symlinks",
      skillsSyncDone: "Link sync finished.",
      skillsEmpty: "No skill under .agents/skills.",
      skillsExternal: "external source",
      skillsShadowed: "{name} → {dest}: a real directory shadows the symlink",
      skillsBroken: "{name} → {dest}: {state}",
      skillsStaleItem: "Dangling link {name} @ {dest}",
      skillsForeignItem: "Foreign skills: {names}",
      skillStateOk: "linked",
      skillStateMissing: "not linked",
      skillStateShadowed: "shadowed by a real directory",
      skillStateWrong: "points elsewhere",
      skillStateDangling: "dangling",
      skillStateBroken: "source missing",
      viewDefinition: "View definition",
      close: "Close",
      runArgsHint: "Arguments (space separated; quotes are honoured)",
      runArgsPlaceholder: "arguments…",
    };

    const DICT_ZH = {
      tab: "JVS 控制台",
      guide: "Zakl Agent 快捷控制台：代理隧道、状态与 jvs 命令。",
      refresh: "刷新",
      refreshing: "刷新中…",
      auto: "自动",
      root: "仓库",
      missing: "仓库里找不到 jvs.sh。",
      status: "状态",
      tunnels: "代理隧道",
      commands: "命令",
      output: "输出",
      branch: "分支",
      dirty: "{n} 个改动",
      clean: "干净",
      memories: "记忆",
      notes: "笔记",
      latest: "最近记忆",
      disk: "磁盘",
      scripts: "脚本",
      algorithms: "算法",
      hoursAgo: "{n} 小时前",
      daysAgo: "{n} 天前",
      justNow: "刚刚",
      running: "运行中",
      stopped: "已停止",
      start: "启动",
      stop: "停止",
      restart: "重启",
      url: "复制 URL",
      copied: "已复制",
      copy: "复制",
      clear: "清空",
      empty: "还没有输出。",
      emptyHint: "点一个命令，或启动一条隧道。",
      failed: "失败：{message}",
      timedOut: "已超时",
      exit: "退出码 {code}",
      duration: "{ms} 毫秒",
      tunnelNone: "zaklshell 里没有登记隧道。",
      allTunnels: "全部",
      busy: "执行中…",
      blocked: "不允许",
      files: "文件",
      notCreated: "未创建",
      functions: "快捷函数",
      functionsSearch: "搜索函数与别名…",
      functionsNone: "没有匹配的函数。",
      function: "函数",
      alias: "别名",
      recent: "最近使用",
      noSession: "先打开一个会话——仓库文件需要会话授权才能读取。",
      noResource: "当前版本没有可用的文件预览。",
      retry: "重试",
      filesEmpty: "没有可打开的文件。",
      skills: "技能",
      skillsSync: "同步链接",
      skillsSyncHint: "重新执行仓库自己的 sync_skills_symlinks",
      skillsSyncDone: "链接同步完成。",
      skillsEmpty: ".agents/skills 下没有技能。",
      skillsExternal: "外部源",
      skillsShadowed: "{name} → {dest}：被同名的真实目录遮蔽，软链接没生效",
      skillsBroken: "{name} → {dest}：{state}",
      skillsStaleItem: "悬空链接 {name} @ {dest}",
      skillsForeignItem: "外部技能：{names}",
      skillStateOk: "已链接",
      skillStateMissing: "未链接",
      skillStateShadowed: "被真实目录遮蔽",
      skillStateWrong: "指向别处",
      skillStateDangling: "悬空",
      skillStateBroken: "源不存在",
      viewDefinition: "查看定义",
      close: "关闭",
      runArgsHint: "参数（空格分隔，支持引号）",
      runArgsPlaceholder: "参数…",
    };

    /* ---------------------------------------------------------------- *
     * Styles
     * ---------------------------------------------------------------- */

    const CSS = `
.jvc-root{box-sizing:border-box;color:var(--dsw-alias-label-primary);flex-direction:column;height:100%;min-height:0;padding:10px 12px 12px;font-size:13px;line-height:1.5;display:flex;overflow:hidden}
.jvc-head{align-items:center;gap:6px;flex:none;display:flex;margin-bottom:8px}
.jvc-title{white-space:nowrap;text-overflow:ellipsis;min-width:0;font-weight:600;overflow:hidden;flex:auto}
.jvc-iconbtn{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:7px;cursor:pointer;flex:none;padding:2px 7px;font-size:11px;line-height:18px;font-family:inherit}
.jvc-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.jvc-iconbtn[data-on="true"]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}
.jvc-iconbtn:disabled{opacity:.45;cursor:default}
.jvc-scroll{scrollbar-gutter:stable;flex:auto;min-height:0;overflow-y:auto;padding-right:4px}
.jvc-rootline{color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;flex:none;overflow:hidden;font-size:11px;margin-bottom:10px}
.jvc-card{background:var(--dsw-alias-bg-layer-2);border-radius:10px;flex:none;margin-bottom:10px;padding:9px 10px}
.jvc-card-head{align-items:center;gap:6px;display:flex;margin-bottom:7px}
.jvc-card-title{color:var(--dsw-alias-label-secondary);letter-spacing:.02em;font-weight:600;font-size:11px}
.jvc-card-note{color:var(--dsw-alias-label-tertiary);font-size:11px;margin-left:auto}
.jvc-stats{grid-template-columns:1fr 1fr;gap:6px 10px;display:grid}
.jvc-stat{min-width:0}
.jvc-stat-k{color:var(--dsw-alias-label-tertiary);font-size:10px}
.jvc-stat-v{text-overflow:ellipsis;white-space:nowrap;overflow:hidden;font-size:12px;font-variant-numeric:tabular-nums}
.jvc-warn{color:var(--dsw-alias-state-warn-primary)}
.jvc-tunnel{border-top:1px solid var(--dsw-alias-border-l2);padding:7px 0 6px}
.jvc-tunnel:first-of-type{border-top:0;padding-top:1px}
.jvc-tunnel-top{align-items:center;gap:6px;display:flex}
.jvc-dot{border-radius:999px;background:var(--dsw-alias-state-idle-primary);flex:none;width:7px;height:7px}
.jvc-dot[data-on="true"]{background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 22%,transparent)}
.jvc-tunnel-name{font-weight:600;font-size:12px}
.jvc-tunnel-state{color:var(--dsw-alias-label-tertiary);margin-left:auto;flex:none;font-size:10px}
.jvc-tunnel-state[data-on="true"]{color:var(--dsw-alias-state-success-primary)}
.jvc-tunnel-meta{color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;overflow:hidden;font-size:10.5px;margin:2px 0 0 13px}
.jvc-btns{gap:5px;flex-wrap:wrap;display:flex;margin:6px 0 0 13px}
.jvc-btn{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border-radius:6px;cursor:pointer;padding:1px 8px;font-size:11px;line-height:18px;font-family:inherit}
.jvc-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.jvc-btn:disabled{opacity:.45;cursor:default}
.jvc-btn[data-primary="true"]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}
.jvc-btn[data-danger="true"]{color:var(--dsw-alias-label-secondary)}
.jvc-chips{gap:5px;flex-wrap:wrap;display:flex}
.jvc-chip{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:999px;cursor:pointer;padding:1px 9px;font-size:11px;line-height:19px;font-family:inherit}
.jvc-chip:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.jvc-chip:disabled{opacity:.45;cursor:default}
.jvc-group{color:var(--dsw-alias-label-tertiary);font-size:10px;margin:7px 0 4px}
.jvc-group:first-child{margin-top:0}
.jvc-fnlist{flex-direction:column;gap:2px;max-height:220px;margin-top:6px;display:flex;overflow:auto}
.jvc-fn{align-items:baseline;gap:6px;border:0;background:transparent;color:var(--dsw-alias-label-primary);border-radius:6px;cursor:pointer;flex-wrap:wrap;width:100%;padding:3px 6px;font-size:12px;font-family:inherit;text-align:left;display:flex}
.jvc-fn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.jvc-fn:disabled{opacity:.5;cursor:default}
.jvc-fn-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600}
.jvc-fn-kind{color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:0 5px;font-size:9px;line-height:14px}
.jvc-fn-desc{color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;width:100%;overflow:hidden;font-size:10.5px}
.jvc-input{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:7px;min-width:0;padding:0 8px;font-size:12px;line-height:26px;font-family:inherit;flex:auto}
.jvc-input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary)}
.jvc-out-head{align-items:center;gap:6px;display:flex;margin-bottom:6px}
.jvc-out-cmd{color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;flex:auto}
.jvc-out-meta{color:var(--dsw-alias-label-tertiary);flex:none;font-size:10px;font-variant-numeric:tabular-nums}
.jvc-pre{background:var(--dsw-alias-bg-layer-1);border-radius:8px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word;max-height:340px;margin:0;padding:8px 9px;font-size:11px;line-height:1.55;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow:auto}
.jvc-pre[data-error="true"]{color:var(--dsw-alias-state-error-primary)}
.jvc-empty{color:var(--dsw-alias-label-tertiary);text-align:center;padding:14px 6px;font-size:12px}
.jvc-empty .jvc-btn{margin-top:6px}
.jvc-err{color:var(--dsw-alias-state-error-primary);text-align:left;word-break:break-word;font-size:11px;line-height:1.5}
.jvc-skill-name{border:0;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;padding:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;font-size:12px}
.jvc-skill-name:hover:not(:disabled){text-decoration:underline}
.jvc-skill-name:disabled{opacity:.5;cursor:default}
.jvc-skill-chip{border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);border-radius:999px;padding:0 5px;font-size:9px;line-height:14px}
.jvc-skill-chip[data-state="ok"]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.jvc-skill-chip[data-state="shadowed"]{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary)}
.jvc-skill-chip[data-state="wrong"],.jvc-skill-chip[data-state="dangling"],.jvc-skill-chip[data-state="broken"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.jvc-skill-issues{border-top:1px solid var(--dsw-alias-border-l2);gap:3px;flex-direction:column;margin-top:8px;padding-top:6px;display:flex}
.jvc-skill-note{color:var(--dsw-alias-label-tertiary);text-align:left;font-size:10.5px}
.jvc-fn-run{color:var(--dsw-alias-state-business-primary);font-size:9px;line-height:14px}
.jvc-modal-mask{z-index:200;background:var(--dsw-alias-bg-mask-1,#00000073);justify-content:center;align-items:center;display:flex;position:fixed;inset:0}
.jvc-modal{box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);width:min(560px,100vw - 48px);max-height:82vh;box-shadow:var(--dsw-shadow-lv3,0 12px 32px #0006);color:var(--dsw-alias-label-primary);border-radius:12px;flex-direction:column;gap:9px;padding:16px 18px 14px;font-size:13px;display:flex}
.jvc-modal-head{align-items:center;gap:8px;display:flex}
.jvc-modal-title{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;font-size:14px}
.jvc-modal-head .jvc-iconbtn{margin-left:auto}
.jvc-modal-desc{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}
.jvc-modal-hint{color:var(--dsw-alias-label-tertiary);word-break:break-all;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.jvc-modal-input{line-height:30px}
.jvc-modal-actions{align-items:center;gap:6px;display:flex}
.jvc-modal-actions .jvc-send{margin-right:auto}
.jvc-modal-result{flex-direction:column;gap:6px;min-height:0;display:flex}
.jvc-modal-pre{max-height:46vh}
.jvc-toast{background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);border-radius:8px;flex:none;margin-bottom:8px;padding:6px 9px;font-size:11px}
.jvc-toast[data-error="true"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.jvc-tab-title{align-items:center;gap:6px;min-width:0;display:flex}
.jvc-tab-title-label{white-space:nowrap;text-overflow:ellipsis;min-width:0;overflow:hidden}
`;

    function installStyles() {
      if (typeof document === "undefined") return;
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(STYLE_ID)}]`) !== null) return;
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-jvs-console";
      tag.dataset.pluginCss = STYLE_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }

    /* ---------------------------------------------------------------- *
     * Host transport
     * ---------------------------------------------------------------- */

    async function call(op, payload) {
      const response = await fetch(ROUTE, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, ...payload }),
      });
      if (!response.ok) throw new Error(`jvs-console ${op}: HTTP ${response.status}`);
      const body = await response.json().catch(() => null);
      if (body?.ok !== true) {
        const supported = Array.isArray(body?.supported) ? ` — host answers: ${body.supported.join(", ")}` : "";
        throw new Error(`${body?.error ?? `jvs-console ${op} failed`}${supported}`);
      }
      return body;
    }

    /* ---------------------------------------------------------------- *
     * Small helpers
     * ---------------------------------------------------------------- */

    /** Stable `pick` functions, so `useList`'s callback identity does not churn. */
    const pickItems = (body) => (Array.isArray(body.items) ? body.items : []);
    const pickCatalog = (body) => (Array.isArray(body.catalog) ? body.catalog : []);

    /**
     * A host-loaded value, with the three states a card must distinguish:
     * `loading`, `ready`, and `error`.
     *
     * The error state matters: a host generation that predates an operation
     * answers `unknown op`, and a card that cannot say so just looks stuck
     * forever. A failed refresh keeps whatever it already had.
     */
    function useResource(op) {
      const [state, setState] = React.useState({ status: "loading", data: null, error: null });
      const load = React.useCallback(
        async (silent) => {
          if (silent !== true) setState((current) => ({ ...current, status: "loading" }));
          try {
            setState({ status: "ready", data: await call(op), error: null });
          } catch (error) {
            setState((current) => ({
              status: "error",
              data: current.data,
              error: String(error?.message ?? error),
            }));
          }
        },
        [op],
      );
      return [state, load, setState];
    }

    /** `useResource` narrowed to the array a list card renders. */
    function useList(op, pick) {
      const [state, load, setState] = useResource(op);
      const items = state.data === null ? [] : pick(state.data);
      return [{ status: state.status, error: state.error, items }, load, setState];
    }

    function relativeTime(t, hours) {
      if (!Number.isFinite(hours)) return "—";
      if (hours <= 0) return t("justNow");
      if (hours < 24) return t("hoursAgo", { n: hours });
      return t("daysAgo", { n: Math.round(hours / 24) });
    }

    function ConsoleIcon({ size = 15 }) {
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
          style: { flex: "none" },
        },
        h("rect", { x: 2.5, y: 4, width: 19, height: 16, rx: 2.5 }),
        h("path", { d: "M2.5 8.5h19" }),
        h("path", { d: "M6.5 12.6l2.2 2.2-2.2 2.2" }),
        h("path", { d: "M11.5 17h5" }),
      );
    }

    /* ---------------------------------------------------------------- *
     * The panel
     * ---------------------------------------------------------------- */

    /** Split a typed line into argv, honouring single and double quotes. */
    function tokenize(input) {
      const out = [];
      let current = "";
      let quote = null;
      for (const ch of String(input ?? "")) {
        if (quote !== null) {
          if (ch === quote) quote = null;
          else current += ch;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          continue;
        }
        if (/\s/.test(ch)) {
          if (current !== "") {
            out.push(current);
            current = "";
          }
          continue;
        }
        current += ch;
      }
      if (current !== "") out.push(current);
      return out;
    }

    /** The smallest observable store the overlay and the tab can share. */
    function createStore(initial) {
      let value = initial;
      const listeners = new Set();
      return {
        get: () => value,
        set: (next) => {
          value = next;
          for (const listener of listeners) listener();
        },
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    }

    function useStore(store) {
      return React.useSyncExternalStore(store.subscribe, store.get, store.get);
    }

    /**
     * Which registered shell function the run dialog is open for.
     *
     * The dialog renders in `shell.overlay`, outside the tab's own tree, so the
     * tab body opens it by writing here rather than by rendering it.
     */
    const runDialog = createStore({ open: false, fn: null });

    /**
     * Build a `dsh-resource://file/…` address for an absolute repo path.
     *
     * The grammar is `dsh-resource://file/session/<sessionId>/<path>`, where the
     * path keeps its leading slash (so an absolute path yields a double slash
     * after the id). Each segment is component-encoded with `:` left literal.
     */
    function fileAddress(sessionId, absolutePath) {
      const encoded = String(absolutePath)
        .split("/")
        .map((segment) => encodeURIComponent(segment).replace(/%3A/gi, ":"))
        .join("/");
      return `dsh-resource://file/session/${encodeURIComponent(String(sessionId))}/${encoded}`;
    }

    /** The most recent commands, kept in this browser only. */
    const RECENT_KEY = "dsh.jvs-console.recent";

    function readRecent() {
      try {
        const raw = window.localStorage.getItem(RECENT_KEY);
        const parsed = raw === null ? [] : JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((entry) => Array.isArray(entry?.argv)).slice(0, 6) : [];
      } catch {
        return [];
      }
    }

    function writeRecent(entries) {
      try {
        window.localStorage.setItem(RECENT_KEY, JSON.stringify(entries.slice(0, 6)));
      } catch {
        /* A browser that refuses storage simply loses the history. */
      }
    }

    function makeBody(ctx, t, faces) {
      return function JvsConsole(props) {
        const sessionId = props?.sessionId ?? null;
        const [overview, setOverview] = React.useState(null);
        const [tunnels, setTunnels] = React.useState(null);
        const [catalogState, loadCatalog] = useList("catalog", pickCatalog);
        const [functionsState, loadFunctions] = useList("functions", pickItems);
        const [filesState, loadFiles] = useList("files", pickItems);
        const [skillsState, loadSkills, setSkillsState] = useResource("skills");
        const [functionQuery, setFunctionQuery] = React.useState("");
        const [recent, setRecent] = React.useState(() => readRecent());
        const [busy, setBusy] = React.useState(null);
        const [output, setOutput] = React.useState(null);
        const [toast, setToast] = React.useState(null);
        const [auto, setAuto] = React.useState(true);
        const [loading, setLoading] = React.useState(false);
        const [now, setNow] = React.useState(() => Date.now());
        const toastTimer = React.useRef(null);

        const say = React.useCallback((message, error) => {
          setToast({ message, error: error === true });
          if (toastTimer.current !== null) clearTimeout(toastTimer.current);
          toastTimer.current = setTimeout(() => setToast(null), 4000);
        }, []);

        /** Resolve a Host-supplied `LocalizedText` (a string, or a `{ zh, en }` map). */
        const resolveText = React.useCallback(
          (text) => {
            if (typeof text === "string") return text;
            try {
              const resolved = ctx.locale.resolveText(text);
              if (typeof resolved === "string" && resolved !== "") return resolved;
            } catch {
              /* Fall through to the Chinese text. */
            }
            return typeof text?.zh === "string" ? text.zh : "";
          },
          [ctx],
        );

        const loadOverview = React.useCallback(
          async (silent) => {
            if (silent !== true) setLoading(true);
            try {
              const body = await call("overview");
              setOverview(body);
              setTunnels(body.tunnels);
            } catch (error) {
              say(t("failed", { message: String(error?.message ?? error) }), true);
            } finally {
              if (silent !== true) setLoading(false);
            }
          },
          [say, t],
        );

        const loadTunnels = React.useCallback(async () => {
          try {
            const body = await call("tunnels");
            setTunnels(body.tunnels);
          } catch {
            /* A failed poll stays silent; the manual refresh reports. */
          }
        }, []);

        React.useEffect(() => {
          loadOverview(false);
          loadCatalog(false);
          loadFunctions(false);
          loadFiles(false);
          loadSkills(false);
        }, [loadOverview, loadCatalog, loadFunctions, loadFiles, loadSkills]);

        React.useEffect(() => {
          const fast = setInterval(() => {
            setNow(Date.now());
            if (auto) loadTunnels();
          }, 6000);
          const slow = setInterval(() => {
            if (!auto) return;
            loadOverview(true);
            // These are a file read or two each, and reloading them also clears
            // a transient error without the person having to click 重试.
            loadFunctions(true);
            loadFiles(true);
            loadSkills(true);
          }, 60000);
          return () => {
            clearInterval(fast);
            clearInterval(slow);
          };
        }, [auto, loadOverview, loadTunnels, loadFunctions, loadFiles, loadSkills]);

        React.useEffect(() => () => {
          if (toastTimer.current !== null) clearTimeout(toastTimer.current);
        }, []);

        const runArgs = React.useCallback(
          async (argv) => {
            if (argv.length === 0) return;
            setBusy("cmd");
            try {
              const body = await call("run", { argv });
              const text = [body.stdout, body.stderr !== "" ? `--- stderr ---\n${body.stderr}` : ""]
                .filter((part) => part !== "")
                .join("\n")
                .trimEnd();
              setOutput({
                command: body.command,
                text,
                code: body.code,
                ms: body.ms,
                timedOut: body.timedOut === true,
                at: Date.now(),
              });
              setRecent((current) => {
                const next = [
                  { argv, command: body.command },
                  ...current.filter((entry) => entry.argv.join(" ") !== argv.join(" ")),
                ].slice(0, 6);
                writeRecent(next);
                return next;
              });
            } catch (error) {
              say(t("failed", { message: String(error?.message ?? error) }), true);
            } finally {
              setBusy(null);
            }
          },
          [say, t],
        );

        const showFunction = React.useCallback(
          async (name) => {
            setBusy(`fn:${name}`);
            try {
              const body = await call("function-show", { name });
              setOutput({
                command: body.command,
                text: [body.stdout, body.stderr].filter((part) => part !== "").join("\n").trimEnd(),
                code: body.code,
                ms: body.ms,
                timedOut: body.timedOut === true,
                at: Date.now(),
              });
            } catch (error) {
              say(t("failed", { message: String(error?.message ?? error) }), true);
            } finally {
              setBusy(null);
            }
          },
          [say, t],
        );

        const openFile = React.useCallback(
          (file) => {
            const controller = faces.sidebarRight();
            if (controller === null || typeof controller.openResource !== "function") {
              say(t("noResource"), true);
              return;
            }
            if (sessionId === null || sessionId === undefined) {
              say(t("noSession"), true);
              return;
            }
            try {
              controller.openResource(fileAddress(sessionId, file.path));
            } catch (error) {
              say(t("failed", { message: String(error?.message ?? error) }), true);
            }
          },
          [faces, say, sessionId, t],
        );

        const showSkill = React.useCallback(
          async (id) => {
            setBusy(`skill:${id}`);
            try {
              const body = await call("skill-show", { id });
              setOutput({
                command: body.command,
                text: body.stdout,
                code: body.code,
                ms: body.ms,
                timedOut: false,
                at: Date.now(),
              });
            } catch (error) {
              say(t("failed", { message: String(error?.message ?? error) }), true);
            } finally {
              setBusy(null);
            }
          },
          [say, t],
        );

        const syncSkills = React.useCallback(async () => {
          setBusy("skill-sync");
          try {
            const body = await call("skill-sync", { confirm: true });
            setSkillsState({ status: "ready", data: body, error: null });
            setOutput({
              command: body.command,
              text: body.output === "" ? t("skillsSyncDone") : body.output,
              code: body.code,
              ms: body.ms,
              timedOut: body.timedOut === true,
              at: Date.now(),
            });
          } catch (error) {
            say(t("failed", { message: String(error?.message ?? error) }), true);
          } finally {
            setBusy(null);
          }
        }, [say, setSkillsState, t]);

        const tunnelAction = React.useCallback(
          async (action, names) => {
            setBusy(`tunnel:${action}:${names.join(",")}`);
            try {
              const body = await call("tunnel", { action, names });
              setTunnels(body.tunnels);
              setOutput({
                command: body.command,
                text: body.output === "" ? t("empty") : body.output,
                code: body.code,
                ms: body.ms,
                timedOut: body.timedOut === true,
                at: Date.now(),
              });
            } catch (error) {
              say(t("failed", { message: String(error?.message ?? error) }), true);
            } finally {
              setBusy(null);
            }
          },
          [say, t],
        );

        const copyText = React.useCallback(
          async (text) => {
            const value = String(text ?? "");
            if (value === "") return;
            try {
              if (navigator?.clipboard?.writeText) await navigator.clipboard.writeText(value);
              else throw new Error("clipboard unavailable");
              say(t("copied"));
            } catch {
              say(t("failed", { message: "clipboard" }), true);
            }
          },
          [say, t],
        );

        const status = overview?.status ?? null;
        const items = Array.isArray(tunnels?.items) ? tunnels.items : [];
        const runningCount = items.filter((tunnel) => tunnel.running).length;
        const busyAny = busy !== null;

        const catalog = catalogState.items;
        const functions = functionsState.items;
        const files = filesState.items;

        const visibleFunctions = React.useMemo(() => {
          const needle = functionQuery.trim().toLowerCase();
          if (needle === "") return functions;
          return functions.filter(
            (entry) =>
              entry.name.toLowerCase().includes(needle) ||
              String(entry.description ?? "").toLowerCase().includes(needle),
          );
        }, [functionQuery, functions]);

        /**
         * The block a list card shows when it has nothing to show: the reason
         * it has nothing, plus a retry. Never a bare "loading" that cannot end.
         */
        const listFallback = (state, retry, fallbackText) => {
          if (state.status === "error") {
            return h(
              "div",
              { className: "jvc-empty" },
              h("div", { className: "jvc-err" }, t("failed", { message: state.error })),
              h(
                "button",
                { type: "button", className: "jvc-btn", disabled: busyAny, onClick: retry },
                t("retry"),
              ),
            );
          }
          if (state.status === "loading") return h("div", { className: "jvc-empty" }, t("busy"));
          return typeof fallbackText === "string"
            ? h("div", { className: "jvc-empty" }, fallbackText)
            : null;
        };

        /** A failed refresh that still has rows worth showing names the failure. */
        const listWarning = (state) =>
          state.status === "error" && state.items.length > 0
            ? h("div", { className: "jvc-err" }, t("failed", { message: state.error }))
            : null;

        const skillData = skillsState.data;
        const skillListState = {
          status: skillsState.status,
          error: skillsState.error,
          items: skillData === null ? [] : skillData.skills,
        };

        const skillStateLabel = (state) =>
          ({
            ok: t("skillStateOk"),
            missing: t("skillStateMissing"),
            shadowed: t("skillStateShadowed"),
            wrong: t("skillStateWrong"),
            dangling: t("skillStateDangling"),
            broken: t("skillStateBroken"),
          })[state] ?? state;

        const skillRow = (skill) =>
          h(
            "div",
            { className: "jvc-tunnel", key: skill.id },
            h(
              "div",
              { className: "jvc-tunnel-top" },
              h(
                "button",
                {
                  type: "button",
                  className: "jvc-skill-name",
                  disabled: busyAny,
                  title: `cat .agents/skills/${skill.id}/SKILL.md`,
                  onClick: () => showSkill(skill.id),
                },
                skill.name === "" ? skill.id : skill.name,
              ),
              ...(skillData?.destinations ?? []).map((destination) =>
                h(
                  "span",
                  {
                    key: destination.id,
                    className: "jvc-skill-chip",
                    "data-state": skill.links[destination.id] ?? "missing",
                    title: `${destination.path}: ${skillStateLabel(skill.links[destination.id] ?? "missing")}`,
                  },
                  destination.id,
                ),
              ),
            ),
            h(
              "div",
              { className: "jvc-tunnel-meta", title: skill.path },
              `${skill.isLink ? `${t("skillsExternal")} · ` : ""}${skill.description === "" ? skill.path : skill.description}`,
            ),
          );

        /** Everything abnormal, spelled out — the reason this card exists. */
        const skillIssues = (data) => {
          const lines = [];
          for (const skill of data.skills) {
            for (const destination of data.destinations) {
              const state = skill.links[destination.id];
              if (state === "shadowed") {
                lines.push(
                  h(
                    "div",
                    { className: "jvc-err", key: `${skill.id}-${destination.id}` },
                    t("skillsShadowed", { name: skill.id, dest: destination.id }),
                  ),
                );
              } else if (state === "wrong" || state === "dangling" || state === "broken") {
                lines.push(
                  h(
                    "div",
                    { className: "jvc-err", key: `${skill.id}-${destination.id}` },
                    t("skillsBroken", {
                      name: skill.id,
                      dest: destination.id,
                      state: skillStateLabel(state),
                    }),
                  ),
                );
              }
            }
          }
          for (const item of data.stale) {
            lines.push(
              h(
                "div",
                { className: "jvc-warn", key: `stale-${item.destination}-${item.name}` },
                t("skillsStaleItem", { name: item.name, dest: item.destination }),
              ),
            );
          }
          if (data.foreign.length > 0) {
            lines.push(
              h(
                "div",
                { className: "jvc-skill-note", key: "foreign" },
                t("skillsForeignItem", { names: data.foreign.map((entry) => entry.name).join(", ") }),
              ),
            );
          }
          return lines.length === 0 ? null : h("div", { className: "jvc-skill-issues" }, lines);
        };

        const stat = (key, value, warn) =>
          h(
            "div",
            { className: "jvc-stat", key },
            h("div", { className: "jvc-stat-k" }, key),
            h("div", { className: `jvc-stat-v${warn ? " jvc-warn" : ""}` }, value),
          );

        const tunnelRow = (tunnel) =>
          h(
            "div",
            { className: "jvc-tunnel", key: tunnel.name },
            h(
              "div",
              { className: "jvc-tunnel-top" },
              h("span", { className: "jvc-dot", "data-on": tunnel.running ? "true" : "false" }),
              h("span", { className: "jvc-tunnel-name" }, tunnel.name),
              h(
                "span",
                { className: "jvc-tunnel-state", "data-on": tunnel.running ? "true" : "false" },
                tunnel.running ? t("running") : t("stopped"),
              ),
            ),
            h(
              "div",
              { className: "jvc-tunnel-meta", title: `${tunnel.jump} → ${tunnel.target}:${tunnel.remotePort}` },
              `:${tunnel.localPort} · ${tunnel.kind} · ${tunnel.jump} → ${tunnel.target}:${tunnel.remotePort}`,
            ),
            h(
              "div",
              { className: "jvc-btns" },
              h(
                "button",
                {
                  type: "button",
                  className: "jvc-btn",
                  "data-primary": tunnel.running ? "false" : "true",
                  disabled: busyAny || tunnel.running,
                  onClick: () => tunnelAction("start", [tunnel.name]),
                },
                t("start"),
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "jvc-btn",
                  disabled: busyAny || !tunnel.running,
                  onClick: () => tunnelAction("stop", [tunnel.name]),
                },
                t("stop"),
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "jvc-btn",
                  disabled: busyAny,
                  onClick: () => tunnelAction("restart", [tunnel.name]),
                },
                t("restart"),
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "jvc-btn",
                  onClick: () => copyText(tunnel.url),
                },
                t("url"),
              ),
            ),
          );

        const group = (entry) =>
          h(
            "div",
            { key: resolveText(entry.group) },
            h("div", { className: "jvc-group" }, resolveText(entry.group)),
            h(
              "div",
              { className: "jvc-chips" },
              entry.items.map((item) =>
                h(
                  "button",
                  {
                    type: "button",
                    key: item.id,
                    className: "jvc-chip",
                    disabled: busyAny,
                    title: `jvs ${item.argv.join(" ")}`,
                    onClick: () => runArgs(item.argv),
                  },
                  resolveText(item.label),
                ),
              ),
            ),
          );

        return h(
          "div",
          { className: "jvc-root" },
          h(
            "div",
            { className: "jvc-head" },
            h(ConsoleIcon, { size: 15 }),
            h("span", { className: "jvc-title" }, t("tab")),
            h(
              "button",
              {
                type: "button",
                className: "jvc-iconbtn",
                "data-on": auto ? "true" : "false",
                title: t("auto"),
                onClick: () => setAuto((value) => !value),
              },
              t("auto"),
            ),
            h(
              "button",
              {
                type: "button",
                className: "jvc-iconbtn",
                disabled: loading || busyAny,
                onClick: () => {
                  loadOverview(false);
                  loadTunnels();
                },
              },
              loading ? t("refreshing") : t("refresh"),
            ),
          ),

          overview !== null && overview.root
            ? h(
                "div",
                { className: "jvc-rootline", title: overview.root },
                `${t("root")}: ${overview.root}`,
                overview.executable === false ? ` · ${t("missing")}` : "",
              )
            : null,

          toast !== null
            ? h("div", { className: "jvc-toast", "data-error": toast.error ? "true" : "false" }, toast.message)
            : null,

          h(
            "div",
            { className: "jvc-scroll" },

            h(
              "div",
              { className: "jvc-card" },
              h(
                "div",
                { className: "jvc-card-head" },
                h("span", { className: "jvc-card-title" }, t("status")),
                h(
                  "span",
                  { className: "jvc-card-note" },
                  status !== null ? `${status.system?.os ?? ""} ${status.system?.disk ?? ""}`.trim() : "",
                ),
              ),
              status === null
                ? h(
                    "div",
                    { className: "jvc-empty" },
                    overview?.statusError ? t("failed", { message: overview.statusError }) : t("busy"),
                  )
                : h(
                    "div",
                    { className: "jvc-stats" },
                    stat(
                      t("branch"),
                      `${status.environment?.branch ?? "—"}${
                        Number(status.environment?.git_status_count ?? 0) > 0
                          ? ` · ${t("dirty", { n: status.environment.git_status_count })}`
                          : ` · ${t("clean")}`
                      }`,
                      Number(status.environment?.git_status_count ?? 0) > 0,
                    ),
                    stat(t("latest"), relativeTime(t, status.memory?.latest_detail?.hours_ago)),
                    stat(
                      t("memories"),
                      `${status.content?.memories ?? "—"} / ${status.memory?.file_count ?? "—"}`,
                    ),
                    stat(t("notes"), `${status.content?.notes ?? "—"}`),
                    stat(t("scripts"), `${status.content?.scripts ?? "—"}`),
                    stat(t("algorithms"), `${status.content?.algorithms ?? "—"}`),
                  ),
            ),

            h(
              "div",
              { className: "jvc-card" },
              h(
                "div",
                { className: "jvc-card-head" },
                h("span", { className: "jvc-card-title" }, t("tunnels")),
                h(
                  "span",
                  { className: "jvc-card-note" },
                  items.length > 0 ? `${runningCount}/${items.length}` : "",
                ),
              ),
              items.length === 0
                ? h(
                    "div",
                    { className: "jvc-empty" },
                    tunnels?.registryError ? t("failed", { message: tunnels.registryError }) : t("tunnelNone"),
                  )
                : h("div", null, items.map(tunnelRow)),
              items.length > 1
                ? h(
                    "div",
                    { className: "jvc-btns", style: { marginLeft: 0 } },
                    h(
                      "button",
                      {
                        type: "button",
                        className: "jvc-btn",
                        "data-primary": "true",
                        disabled: busyAny,
                        onClick: () => tunnelAction("start", []),
                      },
                      `${t("start")} ${t("allTunnels")}`,
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "jvc-btn",
                        disabled: busyAny,
                        onClick: () => tunnelAction("restart", []),
                      },
                      `${t("restart")} ${t("allTunnels")}`,
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "jvc-btn",
                        disabled: busyAny,
                        onClick: () => tunnelAction("stop", []),
                      },
                      `${t("stop")} ${t("allTunnels")}`,
                    ),
                  )
                : null,
            ),

            h(
              "div",
              { className: "jvc-card" },
              h(
                "div",
                { className: "jvc-card-head" },
                h("span", { className: "jvc-card-title" }, t("files")),
              ),
              files.length === 0
                ? listFallback(filesState, () => loadFiles(false), t("filesEmpty"))
                : h(
                    "div",
                    null,
                    listWarning(filesState),
                    h(
                      "div",
                      { className: "jvc-chips" },
                      files.map((file) =>
                        h(
                          "button",
                          {
                            type: "button",
                            key: file.id,
                            className: "jvc-chip",
                            disabled: file.exists !== true,
                            title: file.path,
                            onClick: () => openFile(file),
                          },
                          `${resolveText(file.label)}${file.exists === true ? "" : ` · ${t("notCreated")}`}`,
                        ),
                      ),
                    ),
                  ),
            ),

            h(
              "div",
              { className: "jvc-card" },
              h(
                "div",
                { className: "jvc-card-head" },
                h("span", { className: "jvc-card-title" }, t("functions")),
                h(
                  "span",
                  { className: "jvc-card-note" },
                  functions.length > 0 ? `${visibleFunctions.length}/${functions.length}` : "",
                ),
              ),
              h("input", {
                className: "jvc-input",
                value: functionQuery,
                placeholder: t("functionsSearch"),
                spellCheck: false,
                onChange: (event) => setFunctionQuery(event.target.value),
              }),
              visibleFunctions.length === 0
                ? functions.length === 0
                  ? listFallback(functionsState, () => loadFunctions(false), t("functionsNone"))
                  : h("div", { className: "jvc-empty" }, t("functionsNone"))
                : h(
                    "div",
                    { className: "jvc-fnlist" },
                    listWarning(functionsState),
                    visibleFunctions.slice(0, 60).map((entry) =>
                      h(
                        "button",
                        {
                          type: "button",
                          key: entry.name,
                          className: "jvc-fn",
                          "data-runnable": entry.runnable === true ? "true" : "false",
                          disabled: busyAny,
                          title:
                            entry.runnable === true
                              ? `${t("run")}: ${entry.usage ?? entry.name}`
                              : `zakl_shell show ${entry.name}`,
                          onClick: () =>
                            entry.runnable === true
                              ? runDialog.set({ open: true, fn: entry })
                              : showFunction(entry.name),
                        },
                        h("span", { className: "jvc-fn-name" }, entry.name),
                        h(
                          "span",
                          { className: "jvc-fn-kind" },
                          entry.kind === "alias" ? t("alias") : t("function"),
                        ),
                        entry.runnable === true ? h("span", { className: "jvc-fn-run" }, "▶") : null,
                        entry.description !== ""
                          ? h("span", { className: "jvc-fn-desc" }, entry.description)
                          : null,
                      ),
                    ),
                  ),
            ),

            h(
              "div",
              { className: "jvc-card" },
              h(
                "div",
                { className: "jvc-card-head" },
                h("span", { className: "jvc-card-title" }, t("skills")),
                h(
                  "span",
                  { className: "jvc-card-note" },
                  skillData === null
                    ? ""
                    : `${skillData.counts.healthy}/${skillData.counts.skills}${
                        skillData.counts.unhealthy > 0 ? ` · ${skillData.counts.unhealthy} ⚠` : ""
                      }`,
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "jvc-btn",
                    disabled: busyAny || skillData === null,
                    title: t("skillsSyncHint"),
                    onClick: syncSkills,
                  },
                  busy === "skill-sync" ? t("busy") : t("skillsSync"),
                ),
              ),
              skillListState.items.length === 0
                ? listFallback(skillListState, () => loadSkills(false), t("skillsEmpty"))
                : h(
                    "div",
                    null,
                    listWarning(skillListState),
                    skillData.skills.map(skillRow),
                    skillIssues(skillData),
                  ),
            ),

            h(
              "div",
              { className: "jvc-card" },
              h(
                "div",
                { className: "jvc-card-head" },
                h("span", { className: "jvc-card-title" }, t("commands")),
              ),
              recent.length > 0
                ? h(
                    "div",
                    null,
                    h("div", { className: "jvc-group" }, t("recent")),
                    h(
                      "div",
                      { className: "jvc-chips" },
                      recent.map((entry, index) =>
                        h(
                          "button",
                          {
                            type: "button",
                            key: `${entry.command}-${index}`,
                            className: "jvc-chip",
                            disabled: busyAny,
                            title: entry.command,
                            onClick: () => runArgs(entry.argv),
                          },
                          entry.argv.join(" "),
                        ),
                      ),
                    ),
                  )
                : null,
              catalog.length === 0
                ? listFallback(catalogState, () => loadCatalog(false), null)
                : h("div", null, listWarning(catalogState), catalog.map(group)),
            ),

            h(
              "div",
              { className: "jvc-card" },
              h(
                "div",
                { className: "jvc-card-head" },
                h("span", { className: "jvc-card-title" }, t("output")),
                output !== null
                  ? h(
                      "span",
                      { className: "jvc-card-note" },
                      `${output.timedOut ? `${t("timedOut")} · ` : ""}${t("exit", { code: output.code })} · ${t(
                        "duration",
                        { ms: output.ms },
                      )}`,
                    )
                  : null,
              ),
              output === null
                ? h(
                    "div",
                    { className: "jvc-empty" },
                    h("div", null, t("empty")),
                    h("div", null, t("emptyHint")),
                  )
                : h(
                    "div",
                    null,
                    h(
                      "div",
                      { className: "jvc-out-head" },
                      h("span", { className: "jvc-out-cmd", title: output.command }, output.command),
                      h(
                        "button",
                        { type: "button", className: "jvc-btn", onClick: () => copyText(output.text) },
                        t("copy"),
                      ),
                      h(
                        "button",
                        { type: "button", className: "jvc-btn", onClick: () => setOutput(null) },
                        t("clear"),
                      ),
                    ),
                    h(
                      "pre",
                      {
                        className: "jvc-pre",
                        "data-error": output.code !== 0 || output.timedOut ? "true" : "false",
                      },
                      output.text === "" ? t("empty") : output.text,
                    ),
                  ),
            ),
          ),
        );
      };
    }

    /**
     * The run dialog for one registered shell function.
     *
     * It lives in `shell.overlay` rather than inside the tab so the narrow
     * column cannot clip it, and it renders its own output — the point of
     * clicking `kill_port` is to type a port and see what happened, not to get
     * the function's source.
     */
    function makeArgDialog(t) {
      return function JvsConsoleArgDialog() {
        const dialog = useStore(runDialog);
        const [value, setValue] = React.useState("");
        const [busy, setBusy] = React.useState(false);
        const [result, setResult] = React.useState(null);
        const [error, setError] = React.useState(null);
        const [copied, setCopied] = React.useState(false);
        const inputRef = React.useRef(null);

        const fn = dialog.fn;

        // A fresh open starts clean and puts the caret where the arguments go.
        React.useEffect(() => {
          if (dialog.open !== true) return;
          setValue("");
          setResult(null);
          setError(null);
          setCopied(false);
          const timer = setTimeout(() => inputRef.current?.focus(), 0);
          return () => clearTimeout(timer);
        }, [dialog.open, fn?.name]);

        React.useEffect(() => {
          if (dialog.open !== true) return undefined;
          const onKey = (event) => {
            if (event.key === "Escape") runDialog.set({ open: false, fn: null });
          };
          window.addEventListener("keydown", onKey);
          return () => window.removeEventListener("keydown", onKey);
        }, [dialog.open]);

        if (dialog.open !== true || fn === null || fn === undefined) return null;

        const close = () => runDialog.set({ open: false, fn: null });

        const execute = async () => {
          setBusy(true);
          setError(null);
          setCopied(false);
          try {
            const body = await call("function-run", { name: fn.name, argv: tokenize(value) });
            setResult(body);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        };

        const showDefinition = async () => {
          setBusy(true);
          setError(null);
          setCopied(false);
          try {
            const body = await call("function-show", { name: fn.name });
            setResult(body);
          } catch (caught) {
            setError(String(caught?.message ?? caught));
          } finally {
            setBusy(false);
          }
        };

        const copy = async () => {
          const text = [result?.stdout, result?.stderr].filter((part) => part).join("\n");
          if (text === "") return;
          try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          } catch {
            setError(t("failed", { message: "clipboard" }));
          }
        };

        const output = result === null ? "" : [result.stdout, result.stderr].filter((part) => part).join("\n");

        return h(
          "div",
          {
            className: "jvc-modal-mask",
            role: "presentation",
            onClick: (event) => {
              if (event.target === event.currentTarget) close();
            },
          },
          h(
            "div",
            {
              className: "jvc-modal",
              role: "dialog",
              "aria-modal": "true",
              "aria-label": fn.name,
            },
            h(
              "div",
              { className: "jvc-modal-head" },
              h("span", { className: "jvc-modal-title" }, fn.name),
              h(
                "span",
                { className: "jvc-fn-kind" },
                fn.kind === "alias" ? t("alias") : t("function"),
              ),
              h(
                "button",
                { type: "button", className: "jvc-iconbtn", "aria-label": t("close"), onClick: close },
                "✕",
              ),
            ),
            fn.description !== "" ? h("div", { className: "jvc-modal-desc" }, fn.description) : null,
            h(
              "div",
              { className: "jvc-modal-hint" },
              fn.usage === null || fn.usage === undefined ? t("runArgsHint") : fn.usage,
            ),
            h("input", {
              ref: inputRef,
              className: "jvc-input jvc-modal-input",
              value,
              spellCheck: false,
              placeholder: fn.usage === null || fn.usage === undefined ? t("runArgsPlaceholder") : fn.usage,
              onChange: (event) => setValue(event.target.value),
              onKeyDown: (event) => {
                if (event.key === "Enter" && !busy) {
                  event.preventDefault();
                  execute();
                }
              },
            }),
            h(
              "div",
              { className: "jvc-modal-actions" },
              h(
                "button",
                { type: "button", className: "jvc-send", disabled: busy, onClick: execute },
                busy ? t("busy") : t("run"),
              ),
              h(
                "button",
                { type: "button", className: "jvc-btn", disabled: busy, onClick: showDefinition },
                t("viewDefinition"),
              ),
              h(
                "button",
                { type: "button", className: "jvc-btn", disabled: busy || output === "", onClick: copy },
                copied ? t("copied") : t("copy"),
              ),
            ),
            error !== null
              ? h("div", { className: "jvc-err jvc-modal-err" }, t("failed", { message: error }))
              : null,
            result !== null
              ? h(
                  "div",
                  { className: "jvc-modal-result" },
                  h(
                    "div",
                    { className: "jvc-out-head" },
                    h("span", { className: "jvc-out-cmd", title: result.command }, result.command),
                    h(
                      "span",
                      { className: "jvc-out-meta" },
                      `${result.timedOut ? `${t("timedOut")} · ` : ""}${t("exit", { code: result.code })} · ${t(
                        "duration",
                        { ms: result.ms },
                      )}`,
                    ),
                  ),
                  h(
                    "pre",
                    {
                      className: "jvc-pre jvc-modal-pre",
                      "data-error": result.code !== 0 || result.timedOut ? "true" : "false",
                    },
                    output === "" ? t("empty") : output,
                  ),
                )
              : null,
          ),
        );
      };
    }

    /** The tab chip; kept boxless so the strip lays it out. */
    function makeTabTitle(t) {
      return function JvsConsoleTabTitle() {
        return h(
          "span",
          { className: "jvc-tab-title" },
          h(ConsoleIcon, { size: 15 }),
          h("span", { className: "jvc-tab-title-label" }, t("tab")),
        );
      };
    }

    /* ---------------------------------------------------------------- *
     * Plugin
     * ---------------------------------------------------------------- */

    function apply(ctx) {
      installStyles();

      ctx.effect(() => ctx.locale.register(NS, { en: DICT_EN, zh: DICT_ZH }), "dsh-jvs-console: dictionaries");
      const t = ctx.locale.bind(NS);

      // `sidebarRight` is what opens a repo file in the column; without it the
      // file chips report that preview is unavailable.
      const faces = { sidebarRight: () => null };
      ctx.inject(["sidebarRight"], (scoped) => {
        const read = () => scoped.sidebarRight ?? null;
        faces.sidebarRight = read;
        scoped.effect(() => {
          faces.sidebarRight = read;
          return () => {
            faces.sidebarRight = () => null;
          };
        }, "dsh-jvs-console: sidebarRight face");
      });

      const Body = makeBody(ctx, t, faces);
      const ArgDialog = makeArgDialog(t);

      // The run dialog is frame-wide on purpose: the right column is narrow and
      // clips its own overflow, so a prompt plus output must not live inside it.
      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register({ name: "shell.overlay", id: "jvs-console-args", order: 30, locale: NS }, ArgDialog),
      );

      // The right Sidebar tab: the type first (which also contributes the guide
      // card), then its body and chip under the type's own id.
      ctx.inject(["sidebarRightTabs"], (scoped) => {
        const tabs = scoped.sidebarRightTabs;
        if (tabs === undefined || typeof tabs.register !== "function") return;

        scoped.effect(
          () =>
            tabs.register({
              id: TAB_ID,
              kind: TAB_ID,
              title: () => t("tab"),
              guide: [{ order: 25, title: () => t("tab"), description: () => t("guide"), icon: ConsoleIcon }],
            }),
          "dsh-jvs-console: sidebar tab type",
        );
        scoped.slots.inject("sidebar.right.pane.tab", () =>
          scoped.slots.register({ name: "sidebar.right.pane.tab", key: TAB_ID, locale: NS }, Body),
        );
        scoped.slots.inject("sidebar.right.pane.tab.title", () =>
          scoped.slots.register({ name: "sidebar.right.pane.tab.title", key: TAB_ID }, makeTabTitle(t)),
        );
      });
    }

    return { name: "dsh-jvs-console", inject: ["slots", "locale"], apply };
  },
});
