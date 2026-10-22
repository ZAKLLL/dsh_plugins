// dsh-session-hub — macOS menu bar helper.
//
// A tiny, deliberately dumb view over one JSON file. All the knowledge — which
// sessions exist, what they are costing, which machines are available — lives in
// the DSH plugin (menubar.js); this app only renders the last snapshot and writes
// back a one-line command when a menu item is chosen. That split is what keeps
// the plugin half testable in Node and this half free of agent-specific logic.
//
// It reads   <dir>/state.json     written atomically by the plugin
// It writes  <dir>/command.json   read and consumed by the plugin
//
// Built by menubar.js with `swiftc -swift-version 5`; no .app bundle is needed,
// which is why it is a single file with an accessory activation policy.
//
// `--dump` prints what the menu would contain instead of showing it. Without
// that, the only way to check this half would be a pair of eyes on a menu bar,
// which is exactly the kind of check that rots.

import AppKit
import Foundation
import Darwin

// MARK: - Wire format

struct SessionPending: Decodable {
    let kind: String?
    let label: String?
    let count: Int?
}

struct SessionRow: Decodable {
    let key: String?
    let agent: String?
    let agentLabel: String?
    let title: String?
    let project: String?
    let cwd: String?
    let pid: Int?
    let elapsedMs: Double?
    let cpuPercent: Double?
    let rssKb: Double?
    let resumeCommand: String?
    let pending: SessionPending?
    /// Where this session's window is, when it is running somewhere that can be
    /// brought to the front. Named rather than a flag: the button says where it
    /// goes, and a jump whose destination is discovered after the click is not a
    /// jump anyone can decide to make.
    let jump: JumpRow?
    /// Whether the Host can open this row from a surface with no terminal of its
    /// own — no DSH hand-off, no typing into a browser tab.
    let canOpen: Bool?
    /// Why this row cannot be opened here at all, when it cannot. Facts rather
    /// than a sentence: the wording belongs to this half of the plugin.
    let blocked: BlockedRow?
    /// The model the session is running, when the agent reports one.
    let model: String?
    /// When the session was last active, in milliseconds since the epoch.
    let at: Double?
}

/// Why a session has no window on this machine to open.
struct BlockedRow: Decodable {
    /// It is a DSH session owned by another DSH install.
    let clientOwned: Bool?
    /// It lives on a different machine.
    let remote: Bool?
}

struct JumpRow: Decodable {
    /// `cmux` for a workspace, `terminal` for one tab of a scriptable terminal,
    /// `app` for an application bundle that can only be brought forward whole.
    let kind: String?
    let label: String?
    /// The terminal bundle, for the `terminal` kind: the tab to select lives in
    /// that application, and naming it is how the tooltip can say which one.
    let app: String?
    /// The controlling terminal of the running process, for the `terminal` kind.
    /// It is what makes the jump exact rather than "some window of that app".
    let tty: String?
}

struct EnvironmentRow: Decodable {
    let id: String
    let kind: String?
    let label: String?
    let alias: String?
}

struct ActiveEnvironment: Decodable {
    let id: String?
    let label: String?
    let kind: String?
    let reachable: Bool?
    let error: String?

    private enum CodingKeys: String, CodingKey {
        case id, label, kind, reachable, error
    }

    /// The Host may name the active machine as an object or, in the leaner
    /// snapshot, as a bare id. Both are the same fact, and a helper that only
    /// reads one of them shows an empty menu for the other.
    init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(), let id = try? single.decode(String.self) {
            self.id = id
            self.label = nil
            self.kind = nil
            self.reachable = nil
            self.error = nil
            return
        }
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try container.decodeIfPresent(String.self, forKey: .id)
        self.label = try container.decodeIfPresent(String.self, forKey: .label)
        self.kind = try container.decodeIfPresent(String.self, forKey: .kind)
        self.reachable = try container.decodeIfPresent(Bool.self, forKey: .reachable)
        self.error = try container.decodeIfPresent(String.self, forKey: .error)
    }
}

/// A session still being opened, and how long it has been opening for.
struct OpenInFlight: Decodable {
    let key: String?
    let elapsedMs: Double?
}

/// A session that failed to open, and why.
struct OpenFailure: Decodable {
    let key: String?
    let message: String?
    let at: Double?
}

struct HubState: Decodable {
    let version: Int?
    let generatedAt: Double?
    let active: ActiveEnvironment?
    let environments: [EnvironmentRow]?
    let runningCount: Int?
    let sessions: [SessionRow]?
    let error: String?
    let opening: OpenInFlight?
    let failures: [OpenFailure]?
    /// Whether cmux is on this machine, which is what decides the *word* on the
    /// open button. Optional because a snapshot from an older Host has no such
    /// field, and "no cmux" is the honest reading of that.
    let cmux: Bool?
    /// Every machine, each with its own rows. Optional for the same reason the
    /// fields above are: a snapshot written before the Host could sweep has one
    /// machine in it, and the flat fields are that machine.
    let machines: [MachineRow]?

    /// The machines to draw, with the flat snapshot standing in when this Host
    /// does not know how to sweep. One answer, so no surface has to ask twice.
    var allMachines: [MachineRow] {
        if let machines, !machines.isEmpty { return machines }
        return [
            MachineRow(
                id: active?.id ?? "local",
                kind: active?.kind,
                label: active?.label,
                alias: nil,
                active: true,
                reachable: error == nil,
                error: error,
                cmux: cmux,
                runningCount: runningCount,
                at: generatedAt,
                sessions: sessions ?? []
            ),
        ]
    }

    /// The machines in the order they are drawn: the one this helper is pointed at
    /// first, because that is the one whose rows can be acted on and the one
    /// someone opening the panel is usually after; then the rest in the order the
    /// Host listed them, which is stable so rows do not move between polls.
    ///
    /// One answer, used by the panel and by the dump that describes it, so the two
    /// cannot disagree about what is on screen.
    var panelMachines: [MachineRow] {
        let listed = allMachines
        return listed.filter { $0.active == true } + listed.filter { $0.active != true }
    }
}

/// One machine and what is running on it.
///
/// The panel is the reason this exists: showing what is running *everywhere* is
/// the whole point, and a snapshot that could only describe the machine the panel
/// happened to be pointed at could not do it.
struct MachineRow: Decodable {
    let id: String?
    let kind: String?
    let label: String?
    let alias: String?
    /// The machine the window behind the menu bar is pointed at.
    let active: Bool?
    /// Whether it answered. A machine that is down is a row with a reason, not a
    /// missing row: "unreachable" and "not there" are different facts.
    let reachable: Bool?
    let error: String?
    /// Whether cmux is on *that* machine — the word on its rows' open button.
    let cmux: Bool?
    let runningCount: Int?
    /// When these rows were read, in milliseconds since the epoch. Rows from a
    /// machine that is read every few seconds are a few seconds old, and the
    /// surface says so rather than pretending otherwise.
    let at: Double?
    let sessions: [SessionRow]?
}

// MARK: - Formatting

/// Milliseconds into a coarse running time: 3s / 4m / 2h 10m / 1d 3h.
func formatDuration(_ ms: Double?) -> String? {
    guard let ms = ms, ms.isFinite, ms >= 0 else { return nil }
    let seconds = Int(ms / 1000)
    if seconds < 60 { return "\(seconds)s" }
    let minutes = seconds / 60
    if minutes < 60 { return "\(minutes)m" }
    let hours = minutes / 60
    if hours < 24 { return minutes % 60 == 0 ? "\(hours)h" : "\(hours)h \(minutes % 60)m" }
    let days = hours / 24
    return hours % 24 == 0 ? "\(days)d" : "\(days)d \(hours % 24)h"
}

/// Resident kilobytes into something a person reads: 812 MB / 1.1 GB.
func formatMemory(_ kb: Double?) -> String? {
    guard let kb = kb, kb.isFinite, kb > 0 else { return nil }
    if kb < 1024 { return "\(Int(kb.rounded())) KB" }
    if kb < 1024 * 1024 { return "\(Int((kb / 1024).rounded())) MB" }
    return String(format: "%.1f GB", kb / (1024 * 1024))
}

/// CPU percentage, one decimal — the process table's own resolution.
func formatCPU(_ percent: Double?) -> String? {
    guard let percent = percent, percent.isFinite else { return nil }
    return String(format: "%.1f%%", percent)
}

/// A wall-clock instant, milliseconds since the epoch, as "5m 前" — the same
/// coarse scale the rest of the helper uses for durations.
func formatRelative(_ at: Double?, now: Date) -> String? {
    guard let at = at, at > 0 else { return nil }
    let seconds = max(0, now.timeIntervalSince1970 - at / 1000)
    guard let ago = formatDuration(seconds * 1000) else { return nil }
    return "\(ago) 前"
}

// MARK: - What the view says

/// The two lines of one session row: what it is, then what it costs.
///
/// Split out from AppKit on purpose — this is the part worth asserting, and it
/// can be asserted without a display.
func sessionLines(_ session: SessionRow, opening: OpenInFlight? = nil, failure: OpenFailure? = nil) -> (first: String, second: String) {
    let raw = session.title ?? ""
    let title = raw.isEmpty ? "(untitled)" : raw
    let first = session.pending == nil ? title : "⚠ \(title)"

    var facts: [String] = []
    if let agent = session.agentLabel ?? session.agent, !agent.isEmpty { facts.append(agent) }
    if let project = session.project, !project.isEmpty { facts.append(project) }
    if let cpu = formatCPU(session.cpuPercent) { facts.append(cpu) }
    if let memory = formatMemory(session.rssKb) { facts.append(memory) }
    if let up = formatDuration(session.elapsedMs) { facts.append(up) }
    if opening != nil {
        facts.append("正在打开…")
    } else if failure != nil {
        // The row says so too, not just the popup: a click that silently did
        // nothing is the failure mode this whole change is about.
        facts.append("打开失败")
    } else if session.blocked != nil {
        facts.append("无法从这里打开")
    }
    if let pending = session.pending {
        let label = pending.label ?? ""
        let what = pending.kind == "approval" ? "等确认" : "工具进行中"
        let count = pending.count ?? 1
        facts.append(count > 1 ? "\(what) \(label) ×\(count)" : "\(what) \(label)")
    }
    return (first, facts.joined(separator: " · "))
}

/// The header: how many are running, on which machine, and how fresh that is.
func headerLines(_ state: HubState?, now: Date) -> (first: String, second: String) {
    let running = state?.runningCount ?? state?.sessions?.count ?? 0
    // The active machine may arrive as a bare id, in which case the catalogue
    // beside it is where the human-readable label lives.
    let activeId = state?.active?.id
    let catalogued = activeId.flatMap { id in (state?.environments ?? []).first { $0.id == id } }
    let environment = state?.active?.label
        ?? catalogued?.label
        ?? catalogued?.alias
        ?? activeId
        ?? "本机"
    let first = "运行中 \(running) · \(environment)"

    guard let at = state?.generatedAt, at > 0 else { return (first, "还没有快照") }
    let date = Date(timeIntervalSince1970: at / 1000)
    let formatter = DateFormatter()
    formatter.dateFormat = "HH:mm:ss"
    let age = Int(max(0, now.timeIntervalSince(date)))
    return (first, "更新于 \(formatter.string(from: date)) · \(age)s 前")
}

/// Every switchable machine, with the active one marked.
func environmentLines(_ state: HubState?) -> [(id: String, label: String, active: Bool)] {
    let activeId = state?.active?.id
    return (state?.environments ?? []).map { environment in
        let label = environment.label ?? environment.alias ?? environment.id
        return (environment.id, label, environment.id == activeId)
    }
}

/// The status item's glyph: a warning while something waits on a human.
///
/// The agent's own pending tool is the whole reason to look: someone is stopped
/// until a person reads it.
func statusSymbolName(_ state: HubState?) -> String {
    let sessionPending = (state?.sessions ?? []).contains { $0.pending != nil }
    return sessionPending ? "exclamationmark.triangle" : "brain.head.profile"
}

/// The number beside the glyph; nothing at all when nothing is running.
func statusTitle(_ state: HubState?) -> String {
    let running = state?.runningCount ?? state?.sessions?.count ?? 0
    return running > 0 ? " \(running)" : ""
}

/// The session row for one key, if the snapshot still has it.
func sessionFor(_ state: HubState?, key: String?) -> SessionRow? {
    guard let key = key else { return nil }
    return (state?.sessions ?? []).first { $0.key == key }
}

/// The open that is in flight for this key, if it is this one.
func openingFor(_ state: HubState?, key: String?) -> OpenInFlight? {
    guard let key = key, state?.opening?.key == key else { return nil }
    return state?.opening
}

/// The last failure for this key, if opening it failed.
func failureFor(_ state: HubState?, key: String?) -> OpenFailure? {
    guard let key = key else { return nil }
    return (state?.failures ?? []).first { $0.key == key }
}

/// Why this session cannot be opened here, when it cannot. `blocked` is a bag of
/// facts, so the sentence is written once, here.
func blockedReason(_ blocked: BlockedRow?) -> String? {
    guard let blocked = blocked else { return nil }
    if blocked.clientOwned == true || blocked.remote == true {
        return "DSH 会话由那台机器上的 DSH 自己打开，这里没有窗口可以承载它"
    }
    return "这个会话现在没有能打开它的方式"
}

/// What the open button says, which follows what the Host can actually do.
func openButtonTitle(hasCmux: Bool) -> String {
    hasCmux ? "在 cmux 中打开" : "在终端里继续"
}

/// One labelled fact in the detail popup.
///
/// A struct rather than a view so the popup's content can be built and asserted
/// without AppKit, the same way `sessionLines` is.
struct DetailLine {
    let label: String
    let value: String
    let monospaced: Bool

    init(_ label: String, _ value: String, monospaced: Bool = false) {
        self.label = label
        self.value = value
        self.monospaced = monospaced
    }
}

/// The facts about one session, in reading order, omitting what the agent did not
/// report (an empty row for a missing PID reads worse than no row).
func detailLines(_ session: SessionRow?, now: Date) -> [DetailLine] {
    guard let session = session else { return [] }
    var out: [DetailLine] = []
    if let agent = session.agentLabel ?? session.agent, !agent.isEmpty { out.append(DetailLine("代理", agent)) }
    if let project = session.project, !project.isEmpty { out.append(DetailLine("项目", project)) }
    if let cwd = session.cwd, !cwd.isEmpty { out.append(DetailLine("目录", cwd, monospaced: true)) }
    if let pid = session.pid { out.append(DetailLine("PID", "\(pid)")) }
    if let up = formatDuration(session.elapsedMs) { out.append(DetailLine("运行", up)) }
    if let cpu = formatCPU(session.cpuPercent) { out.append(DetailLine("CPU", cpu)) }
    if let memory = formatMemory(session.rssKb) { out.append(DetailLine("内存", memory)) }
    if let model = session.model, !model.isEmpty { out.append(DetailLine("模型", model)) }
    if let at = formatRelative(session.at, now: now) { out.append(DetailLine("最近活动", at)) }
    if let command = session.resumeCommand, !command.isEmpty { out.append(DetailLine("将输入", command, monospaced: true)) }
    return out
}

/// The line under the title: what this session is doing right now.
///
/// An open in flight and a failure both outrank the session's own state: they are
/// the answer to the click that opened this popup, and the reason to keep looking
/// at it rather than at the menu.
func detailStatus(_ session: SessionRow?, opening: OpenInFlight?, failure: OpenFailure?) -> String {
    if let failure = failure {
        return "打开失败：\(failure.message ?? "原因未知")"
    }
    if let opening = opening {
        // Seconds are spelled out only once the wait is long enough to wonder
        // about: "正在打开… 0s" reads as a count of nothing.
        if let ms = opening.elapsedMs, ms >= 3000, let elapsed = formatDuration(ms) {
            return "正在打开… 已 \(elapsed)"
        }
        return "正在打开…"
    }
    guard let session = session else { return "这个会话已经不在列表里了" }
    // The agent is a fact in `detailLines`; this line is only the state, spelled
    // the same way the menu spells it, so the two cannot drift.
    return session.pending == nil ? "运行中" : "等待输入"
}

// MARK: - What the panel says

/// One button on a panel row, named before it is pressed.
///
/// The destination is decided here, from the snapshot, for the same reason the
/// menu's jump label is: a button that says where it goes is a button someone can
/// decide about, and "定位" that turns out to open an application is not.
struct PanelAction {
    /// `jump` or `open`: which command the press writes.
    let kind: String
    let title: String
    let tooltip: String
}

/// One session, as the panel draws it.
struct PanelRowLine {
    let key: String
    let title: String
    let meta: String
    /// The button, when this row has one. At most one: a jump means the session is
    /// already running somewhere, and "open beside it" is an offer to start a
    /// second copy of a live session — which every agent here refuses.
    let action: PanelAction?
    /// Why there is no button, or how the last click went. Never both.
    let note: String?
    let noteIsFailure: Bool
}

/// One machine, with its rows.
struct PanelSection {
    let id: String
    let title: String
    /// `当前` for the machine the window behind this menu bar is pointed at.
    let badge: String?
    /// How much is running there, and how fresh that answer is.
    let detail: String
    /// The probe's own words when the machine did not answer. A machine that is
    /// down is a row with a reason: "unreachable" and "nothing running" are
    /// different facts, and only one of them is answered by showing nothing.
    let error: String?
    let rows: [PanelRowLine]
    let active: Bool
}

/// The panel's header: the totals, and how old they are.
func panelHeader(_ state: HubState?, now: Date) -> (title: String, subtitle: String) {
    let machines = state?.panelMachines ?? []
    // Each machine's own count where it has one: a machine whose list was cut to
    // what fits is still running everything it is running, and the title is the one
    // number that claims to be about all of them.
    let running = machines.reduce(0) { $0 + ($1.runningCount ?? $1.sessions?.count ?? 0) }
    let title = "运行中的会话 \(running)"
    guard machines.count > 0 else { return (title, "等 DSH 的第一份快照…") }
    var facts = ["\(machines.count) 台机器"]
    if let at = state?.generatedAt, at > 0 {
        let date = Date(timeIntervalSince1970: at / 1000)
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        let age = Int(max(0, now.timeIntervalSince(date)))
        facts.append("更新于 \(formatter.string(from: date))")
        facts.append("\(age)s 前")
    }
    return (title, facts.joined(separator: " · "))
}

/// The line that explains why the other machines' rows have no buttons.
///
/// Worth one line: a row that offers nothing is otherwise indistinguishable from
/// a row this helper cannot act on, and the difference is a person walking to a
/// different machine.
let panelFootNote = "定位和打开只对当前机器有效——别的机器上的窗口，要在那台机器上按"

/// What a machine with nothing running says.
///
/// Named rather than written twice, because it is written twice: the panel draws
/// it under the machine's header and `--dump-panel` describes it. "Reachable, and
/// nothing is running there" is a fact worth a sentence — an empty section under
/// a machine's name is otherwise indistinguishable from a machine that failed to
/// load, which is the one thing this panel exists to tell apart.
let panelEmptyNote = "没有在跑的会话"

/// One machine's section, in reading order.
func panelSection(_ machine: MachineRow, state: HubState?, now: Date) -> PanelSection {
    let id = machine.id ?? ""
    let label = machine.label ?? machine.alias ?? id
    let active = machine.active == true
    let reachable = machine.reachable != false
    let sessions = machine.sessions ?? []

    var facts: [String] = []
    if reachable {
        // The machine's own count, not the number of rows in hand: a sweep lists
        // what fits, and a header that calls thirty running sessions "12" is the
        // kind of number someone would act on.
        let running = machine.runningCount ?? sessions.count
        facts.append("运行中 \(running)")
        if running > sessions.count { facts.append("列出 \(sessions.count)") }
        if let at = machine.at, at > 0 {
            let age = Int(max(0, now.timeIntervalSince(Date(timeIntervalSince1970: at / 1000))))
            facts.append(age < 2 ? "刚读过" : "\(age)s 前读过")
        }
    }

    var rows: [PanelRowLine] = []
    for session in sessions {
        let key = session.key ?? ""
        guard !key.isEmpty else { continue }
        // The meta line is the session's own facts, spelled by the same function
        // the menu uses; whether it is opening, failed or unreachable is the note
        // below it. Passing the state here as well would say "正在打开…" twice on
        // two consecutive lines.
        let lines = sessionLines(session)
        let failure = failureFor(state, key: key)

        var action: PanelAction? = nil
        var note: String? = nil
        if let failure = failure {
            // The last click is the thing to say, and the button comes back: a
            // failure is a reason to try again, not a reason to take the control
            // away.
            note = "打开失败：\(failure.message ?? "原因未知")"
        } else if let opening = openingFor(state, key: key), let elapsed = opening.elapsedMs, elapsed >= 3000,
                  let running = formatDuration(elapsed) {
            note = "正在打开… 已 \(running)"
        } else if openingFor(state, key: key) != nil {
            note = "正在打开…"
        }
        action = panelAction(session, active: active, machineHasCmux: machine.cmux == true)
        if action == nil && note == nil {
            note = active
                ? (blockedReason(session.blocked) ?? "这里没有能打开它的方式")
                : "在另一台机器上，只能在这里看"
        }

        rows.append(
            PanelRowLine(
                key: key,
                title: lines.first,
                meta: lines.second,
                action: action,
                note: note,
                noteIsFailure: failure != nil
            )
        )
    }

    return PanelSection(
        id: id,
        title: label,
        badge: active ? "当前" : nil,
        detail: facts.joined(separator: " · "),
        error: machine.error,
        rows: rows,
        active: active
    )
}

/// The button this row can carry, if any.
///
/// Only rows on the machine this helper is pointed at: everything a press sends
/// is resolved by the Host against *that* machine's store — that is what makes a
/// jump exact — so a row belonging to another machine would be a button that
/// answers "unknown session key". One machine's worth of buttons that work beats
/// every machine's worth that do not.
func panelAction(_ session: SessionRow, active: Bool, machineHasCmux: Bool) -> PanelAction? {
    guard active else { return nil }
    if let jump = session.jump {
        let label = jump.label ?? ""
        if !label.isEmpty {
            switch jump.kind ?? "" {
            case "cmux":
                return PanelAction(
                    kind: "jump",
                    title: "定位 \(oneShort(label, 18))",
                    tooltip: "切到它在 cmux 里的工作区"
                )
            case "terminal":
                let tty = jump.tty.map { " · \($0)" } ?? ""
                return PanelAction(
                    kind: "jump",
                    title: "定位 \(oneShort(label, 18))",
                    tooltip: "切到它在 \(label) 里的那个标签页\(tty)"
                )
            default:
                return PanelAction(kind: "jump", title: "定位 \(oneShort(label, 18))", tooltip: "把 \(label) 切到前面")
            }
        }
    }
    if session.canOpen == true {
        return PanelAction(
            kind: "open",
            title: openButtonTitle(hasCmux: machineHasCmux),
            tooltip: machineHasCmux
                ? "切到这个项目的 cmux 工作区，没有就开一个并续接"
                : "用 Terminal 续接这条会话"
        )
    }
    return nil
}

/// A label cut to something a button can hold, on a character boundary.
func oneShort(_ text: String, _ limit: Int) -> String {
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.count <= limit { return clean }
    return String(clean.prefix(limit - 1)) + "…"
}

// MARK: - App

@MainActor
final class MenubarApp: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var state: HubState?
    private var lastStateData: Data?
    private var lastAppliedSeq: Double = 0

    private let directory: URL
    private let hostPid: pid_t?
    /// One at a time: the popup is about *this* session.
    private var detail: SessionDetailPopover!
    /// The panel every session on every machine is read in.
    private var panel: SessionPanel!
    /// The quick menu, kept for the right click rather than attached to the item:
    /// attaching it would make the left click open a menu instead of the panel,
    /// and there is no way to have both on one item.
    private var quickMenu: NSMenu?

    init(directory: URL, hostPid: pid_t?) {
        self.directory = directory
        self.hostPid = hostPid
        super.init()
        let send: (String, [String: String]) -> Void = { [weak self] action, fields in
            self?.sendCommand(action, fields: fields)
        }
        self.detail = SessionDetailPopover(send: send)
        self.panel = SessionPanel(send: send)
    }

    private var stateURL: URL { directory.appendingPathComponent("state.json") }
    private var commandURL: URL { directory.appendingPathComponent("command.json") }

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.toolTip = "Agents Session Manager"
        // Left click expands the panel in place; the right click gets the menu.
        // `sendAction(on:)` is what makes both reach one action, and the action
        // is what knows which button it was.
        statusItem.button?.target = self
        statusItem.button?.action = #selector(statusClicked(_:))
        statusItem.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
        rebuildMenu()

        // Selector-based rather than the block API: this app is single-threaded
        // on the main run loop, and a selector cannot capture anything by accident.
        let timer = Timer(timeInterval: 1.0, target: self, selector: #selector(tick), userInfo: nil, repeats: true)
        RunLoop.main.add(timer, forMode: .common)
    }

    /// The status item itself: expand, or hand the click to the menu.
    ///
    /// Control-click counts as a right click, the way it does everywhere else on
    /// this platform — a person with one button still has to be able to reach the
    /// menu, and the menu is where quitting lives.
    @objc private func statusClicked(_ sender: NSStatusBarButton) {
        let event = NSApp.currentEvent
        let isRight = event?.type == .rightMouseUp || event?.modifierFlags.contains(.control) == true
        guard isRight else {
            panel.toggle(state: state, from: sender)
            return
        }
        // Built here rather than kept: the menu is the *quick* surface, and a menu
        // that answers with a session list from a minute ago is worse than one that
        // takes a few instructions longer to appear.
        rebuildMenu()
        guard let menu = quickMenu else { return }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: 0), in: sender)
    }

    @objc private func tick() {
        // The helper is a child of the DSH host. If that host is gone there is
        // nothing left to observe, and lingering would only leave a dead item in
        // the menu bar that the next DSH launch would duplicate.
        if let pid = hostPid, kill(pid, 0) != 0 && errno == ESRCH {
            NSApp.terminate(nil)
            return
        }
        refreshState()
    }

    private func refreshState() {
        guard let data = try? Data(contentsOf: stateURL) else { return }
        if let last = lastStateData, last == data { return }
        guard let decoded = try? JSONDecoder().decode(HubState.self, from: data) else { return }
        lastStateData = data
        state = decoded
        rebuildMenu()
        detail.render(state)
        panel.render(state)
    }

    // MARK: menu

    private func rebuildMenu() {
        let menu = NSMenu()
        menu.autoenablesItems = false

        let header = headerLines(state, now: Date())
        menu.addItem(disabledItem(twoLine(header.first, header.second)))

        if let error = state?.error, !error.isEmpty {
            menu.addItem(disabledItem(twoLine("当前环境不可用", error)))
        } else if state == nil {
            menu.addItem(disabledItem(twoLine("等待 DSH 数据…", "菜单栏跟随 DSH 宿主进程")))
        }

        let sessions = state?.sessions ?? []
        if !sessions.isEmpty {
            menu.addItem(.separator())
            for session in sessions {
                menu.addItem(sessionItem(session))
            }
        }

        menu.addItem(.separator())
        menu.addItem(environmentItem())

        let refresh = NSMenuItem(title: "立即刷新", action: #selector(refreshNow), keyEquivalent: "r")
        refresh.target = self
        menu.addItem(refresh)

        let open = NSMenuItem(title: "打开 DSH", action: #selector(openDsh), keyEquivalent: "")
        open.target = self
        menu.addItem(open)

        menu.addItem(.separator())
        let quit = NSMenuItem(title: "退出菜单栏", action: #selector(quit), keyEquivalent: "q")
        quit.target = self
        menu.addItem(quit)

        statusItem.menu = nil
        quickMenu = menu

        if let image = NSImage(systemSymbolName: statusSymbolName(state), accessibilityDescription: "Agents Session Manager") {
            image.isTemplate = true
            statusItem.button?.image = image
            statusItem.button?.imagePosition = .imageLeading
        }
        statusItem.button?.title = statusTitle(state)
    }

    /// One session for one popup: clicking the row opens its detail window.
    ///
    /// No Host round trip is needed to show it — the popup is built from the same
    /// snapshot this menu was built from — so the click always answers, and the
    /// only thing that is asked of the Host is the open or the jump inside.
    private func sessionItem(_ session: SessionRow) -> NSMenuItem {
        let opening = openingFor(state, key: session.key)
        let failure = failureFor(state, key: session.key)
        let lines = sessionLines(session, opening: opening, failure: failure)

        let item = NSMenuItem()
        item.attributedTitle = twoLine(lines.first, lines.second)
        item.target = self
        item.action = #selector(openSessionDetail(_:))
        item.representedObject = session.key
        item.isEnabled = true
        item.toolTip = "点击查看会话详情"
        return item
    }

    private func environmentItem() -> NSMenuItem {
        let parent = NSMenuItem(title: "环境", action: nil, keyEquivalent: "")
        let submenu = NSMenu()
        submenu.autoenablesItems = false

        for environment in environmentLines(state) {
            let item = NSMenuItem(title: environment.label, action: #selector(switchEnvironment(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = environment.id
            item.state = environment.active ? .on : .off
            submenu.addItem(item)
        }
        if submenu.items.isEmpty {
            submenu.addItem(disabledItem(NSAttributedString(string: "没有可选环境")))
        }
        parent.submenu = submenu
        return parent
    }

    private func disabledItem(_ title: NSAttributedString) -> NSMenuItem {
        let item = NSMenuItem()
        item.attributedTitle = title
        item.isEnabled = false
        return item
    }

    private func twoLine(_ first: String, _ second: String?) -> NSAttributedString {
        let out = NSMutableAttributedString(
            string: first,
            attributes: [
                .font: NSFont.systemFont(ofSize: 13),
                .foregroundColor: NSColor.labelColor,
            ]
        )
        if let second = second, !second.isEmpty {
            out.append(NSAttributedString(
                string: "\n" + second,
                attributes: [
                    .font: NSFont.systemFont(ofSize: 11),
                    .foregroundColor: NSColor.secondaryLabelColor,
                ]
            ))
        }
        return out
    }

    // MARK: actions

    /// Open one session's detail popup, from the snapshot this menu was built from.
    ///
    /// No command is written here: showing what the helper already knows is not a
    /// reason to ask the Host anything. Only the buttons inside write commands,
    /// and only when a person presses one.
    @objc private func openSessionDetail(_ sender: NSMenuItem) {
        guard let key = sender.representedObject as? String, !key.isEmpty else { return }
        // Anchored to the menu bar icon, which is where the click came from —
        // `statusItem.button` is that icon, and it is nil only if the item was
        // never installed, in which case there is nothing to hang a popover on.
        detail.show(key: key, state: state, from: statusItem.button)
    }

    /// Called by the detail popup; kept here so every write is in one place.
    func sendCommand(_ action: String, fields: [String: String]) {
        writeCommand(action: action, fields: fields)
    }

    /// `--dump-window` builds this popup in memory only.
    func sessionDetailSnapshot(_ state: HubState?) -> [String] {
        detail.testingSnapshot(state: state)
    }

    /// Draw the detail popup to a PNG, for review without a menu bar.
    func renderSessionDetail(_ state: HubState?, to path: String) -> String? {
        detail.renderSnapshot(state: state, to: path)
    }

    /// `--dump-panel` builds the panel in memory only, the same way `--dump`
    /// builds the menu: every machine, every row, and which button each row got.
    func panelSnapshot(_ state: HubState?) -> [String] {
        panel.testingSnapshot(state: state)
    }

    /// Draw the panel to a PNG. A panel is a layout, and a layout is the one part
    /// of this half that no dump can check.
    func renderPanel(_ state: HubState?, to path: String) -> String? {
        panel.renderSnapshot(state: state, to: path)
    }

    @objc private func switchEnvironment(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        writeCommand(action: "environment", fields: ["id": id])
    }

    @objc private func refreshNow() {
        writeCommand(action: "refresh", fields: [:])
    }

    @objc private func openDsh() {
        activateDsh()
    }

    private func activateDsh() {
        let bundleId = "com.deepseek.dsh"
        if let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first {
            app.activate(options: [.activateAllWindows])
            return
        }
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) {
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
        }
    }

    /// Quit is a *choice*: tell the Host, so the remembered answer becomes off.
    ///
    /// The helper still goes away on its own — a person who clicks quit must not
    /// be left with a status item because the Host was busy — but the command
    /// gets a moment to be read first, or the next DSH start would put back the
    /// surface that was just dismissed.
    @objc private func quit() {
        writeCommand(action: "menubar-off", fields: [:])
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
            NSApp.terminate(nil)
        }
    }

    /// Append a command for the plugin to pick up.
    ///
    /// Written atomically, so the plugin can never read half a JSON document;
    /// `seq` is a wall clock, which is all the de-duplication the protocol needs.
    private func writeCommand(action: String, fields: [String: String]) {
        let seq = Date().timeIntervalSince1970
        if seq <= lastAppliedSeq { lastAppliedSeq += 0.001 } else { lastAppliedSeq = seq }
        var payload: [String: Any] = ["seq": lastAppliedSeq, "action": action]
        for (key, value) in fields where !value.isEmpty { payload[key] = value }
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []) else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: commandURL, options: .atomic)
    }
}

// MARK: - The session detail popup

/// A scroll view's document view, laid out from the top.
///
/// `NSView` is bottom-up by default, which puts a short detail at the bottom of
/// an otherwise empty panel — the first thing anyone would call broken.
final class FlippedView: NSView {
    override var isFlipped: Bool { true }
}

/// The detail of one session, as a popover hanging off the menu bar icon.
///
/// It shows what the helper already knows and offers the two things that can be
/// done with it: open it (cmux first, a terminal otherwise) or jump to the window
/// it is already running in. Both are fire-and-forget; the popover re-renders from
/// the next snapshot, so `opening` and `failures` are the only answers it reads.
///
/// Building it is itself a check: `--dump-window` reads back what it built,
/// because a control that cannot be reached by a test is a control that rots.
@MainActor
final class SessionDetailPopover: NSObject {
    private var popover: NSPopover?
    private var header: NSTextField?
    private var status: NSTextField?
    private var details: NSStackView?
    private var note: NSTextField?
    private var openButton: NSButton?
    private var jumpButton: NSButton?
    private var goRow: NSStackView?

    private var key: String?
    /// The session row this popover is about, when the snapshot has one.
    ///
    /// Kept whole rather than split into fields: the popup is a view of exactly
    /// this row, and picking four strings out of it is how a title ends up on a
    /// row it did not come from.
    private var session: SessionRow?
    private var opening: OpenInFlight?
    private var failure: OpenFailure?
    /// Whether cmux is on this machine, which is what decides the *word* on the
    /// open button. From the snapshot, because the menu bar has no terminal.
    private var machineHasCmux = false

    private let onSend: (String, [String: String]) -> Void

    init(send: @escaping (String, [String: String]) -> Void) {
        self.onSend = send
        super.init()
    }

    /// Show it under the menu bar icon, for this session key.
    ///
    /// Rendered from the snapshot the menu was already built from, so opening it
    /// needs no Host round trip and always answers immediately.
    func show(key: String, state: HubState?, from anchor: NSView?) {
        self.key = key
        adopt(state)
        let popover = self.popover ?? build()
        self.popover = popover
        renderContent()
        guard let anchor = anchor else { return }
        NSApp.activate(ignoringOtherApps: true)
        // Sized to what it holds, taken after `renderContent` so the height is
        // this session's and not the previous one's.
        if let view = popover.contentViewController?.view {
            view.layoutSubtreeIfNeeded()
            popover.contentSize = view.fittingSize
        }
        popover.show(relativeTo: anchor.bounds, of: anchor, preferredEdge: .minY)
    }

    /// Take everything this popover shows from one snapshot.
    private func adopt(_ state: HubState?) {
        guard let key = key else { return }
        session = sessionFor(state, key: key)
        opening = openingFor(state, key: key)
        failure = failureFor(state, key: key)
        machineHasCmux = state?.cmux == true
    }

    /// Re-render from the newest snapshot, if this popover is the open one.
    ///
    /// The `isShown` guard is not only about avoiding work: this is called on
    /// every publish, and a transient popover keeps its content view after it
    /// closes. Rebuilding the rows twice a second for a popup nobody is looking
    /// at would be the plugin's only cost that runs forever.
    func render(_ state: HubState?) {
        guard let popover = popover, popover.isShown, key != nil else { return }
        adopt(state)
        renderContent()
        // An open in flight becomes a failure becomes nothing; without this the
        // popover would keep the height the first of those needed.
        if let view = popover.contentViewController?.view {
            view.layoutSubtreeIfNeeded()
            popover.contentSize = view.fittingSize
        }
    }

    private func renderContent() {
        if let title = session?.title, !title.isEmpty {
            header?.stringValue = title
        } else {
            header?.stringValue = "会话"
        }

        // The status is where the two answers this popup waits for land: a start
        // that is in flight, and the reason it failed. Otherwise it is the state
        // the snapshot reports for the row.
        let statusText = detailStatus(session, opening: opening, failure: failure)
        status?.stringValue = statusText
        status?.toolTip = statusText
        status?.textColor = failure == nil ? NSColor.secondaryLabelColor : NSColor.systemRed

        rebuildDetails()

        // At most the two actions exist, and each is offered only when the
        // snapshot says it is possible. The open button is disabled while this
        // exact session is already coming up, so a second click cannot ask twice.
        //
        // They are also mutually exclusive, jump first: a jump means this session
        // is already running *somewhere*, and "open beside it" is an offer to start
        // a second copy of a live session — which every agent here refuses, and
        // which is the one outcome this whole surface exists to avoid. Where the
        // window is known, that is the action; opening is for the rest.
        let jumpLabel = session?.jump?.label ?? ""
        let showJump = !jumpLabel.isEmpty
        let showOpen = session?.canOpen == true && !showJump
        let openingThis = opening != nil

        openButton?.isHidden = !showOpen
        openButton?.isEnabled = showOpen && !openingThis
        if showOpen {
            openButton?.title = openButtonTitle(hasCmux: machineHasCmux)
            // The word follows what the Host can actually do: with cmux here it
            // opens a cmux window (or focuses the one this project already has),
            // and without it the same command is a terminal. Saying "cmux" on a
            // machine that has none would be the button lying about itself.
            openButton?.toolTip = machineHasCmux ? "切到这个项目的 cmux 工作区，没有就开一个并续接" : "用 Terminal 续接这条会话"
        }
        jumpButton?.isHidden = !showJump
        jumpButton?.isEnabled = showJump
        if showJump {
            jumpButton?.title = "跳到 \(jumpLabel)"
            jumpButton?.toolTip = session?.jump?.kind == "cmux" ? "切到它在 cmux 里的工作区" : "把 \(jumpLabel) 切到前面"
        }
        goRow?.isHidden = !showOpen && !showJump

        // When there is no button at all, the popup has to say why. A blocked
        // session is the one case with a real explanation; everything else is
        // simply a row nothing here can open.
        let explain = !showOpen && !showJump
        note?.isHidden = !explain
        note?.stringValue = explain ? (blockedReason(session?.blocked) ?? "这里没有能打开它的方式") : ""
    }

    /// Draw the facts: one labelled line each, in the order `detailLines` chose.
    ///
    /// Rebuilt rather than diffed, because the snapshot is the truth and this is
    /// called on every poll: matching two lists to save a label allocation would
    /// be the only place the two could disagree.
    private func rebuildDetails() {
        guard let box = details else { return }
        for view in box.arrangedSubviews { view.removeFromSuperview() }
        for line in detailLines(session, now: Date()) {
            box.addArrangedSubview(detailRow(line))
        }
    }

    /// One fact: a quiet label, then its value.
    private func detailRow(_ line: DetailLine) -> NSView {
        let name = NSTextField(labelWithString: line.label)
        name.font = NSFont.systemFont(ofSize: 11, weight: .semibold)
        name.textColor = NSColor.secondaryLabelColor
        name.alignment = .right
        name.setContentHuggingPriority(.required, for: .horizontal)
        name.widthAnchor.constraint(equalToConstant: 60).isActive = true

        let value = NSTextField(wrappingLabelWithString: line.value)
        value.font = line.monospaced
            ? NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
            : NSFont.systemFont(ofSize: 12)
        value.textColor = NSColor.labelColor
        value.isSelectable = true
        // Stated rather than left to layout: a wrapping label in a stack view that
        // has not been sized yet otherwise reports one very long line.
        value.preferredMaxLayoutWidth = 250
        value.translatesAutoresizingMaskIntoConstraints = false

        let row = NSStackView(views: [name, value])
        row.orientation = .horizontal
        row.alignment = .firstBaseline
        row.spacing = 8
        return row
    }

    /// Open this session the way every other surface opens it: cmux first when it
    /// is there, a terminal otherwise.
    ///
    /// Fire-and-forget. The answer is the window coming up, and a refusal arrives
    /// in the next snapshot as a failure for this key — which is what the popover
    /// re-renders into "打开失败：…".
    @objc private func openSession() {
        guard let key = key else { return }
        onSend("session-open", ["key": key])
        status?.stringValue = machineHasCmux ? "正在打开 cmux…" : "正在打开终端…"
        openButton?.isEnabled = false
    }

    /// Go to the window that already has this session. Nothing is started.
    @objc private func jumpToSession() {
        guard let key = key else { return }
        onSend("session-focus", ["key": key])
        if let label = session?.jump?.label, !label.isEmpty {
            status?.stringValue = "正在切到 \(label)…"
        }
        jumpButton?.isEnabled = false
    }

    /// Build the popover and report what it says, without showing it.
    ///
    /// The popup is the one part of this helper that cannot be checked by reading
    /// a JSON dump, and it is also the part most likely to break silently (a
    /// missing button is not a crash). So building it is itself a check.
    func testingSnapshot(state: HubState?) -> [String] {
        popover = build()
        // Keyed off the snapshot the same way the live popup is, farthest fallback
        // last: a row, a start still coming up, or one that failed.
        key = (state?.sessions ?? []).first?.key ?? state?.opening?.key ?? (state?.failures ?? []).first?.key
        adopt(state)
        renderContent()
        var out: [String] = []
        out.append("TITLE \(header?.stringValue ?? "")")
        out.append("STATUS \(status?.stringValue ?? "")")
        for row in details?.arrangedSubviews ?? [] {
            let fields = (row as? NSStackView)?.arrangedSubviews.compactMap { ($0 as? NSTextField)?.stringValue } ?? []
            if fields.count == 2 {
                out.append("DETAIL \(fields[0]) \(fields[1])")
            }
        }
        out.append("OPEN \(openButton?.isHidden == true ? 0 : 1) \(openButton?.title ?? "") \(openButton?.isEnabled == true ? "enabled" : "disabled")")
        out.append("JUMP \(jumpButton?.isHidden == true ? 0 : 1) \(jumpButton?.title ?? "") \(jumpButton?.isEnabled == true ? "enabled" : "disabled")")
        out.append("NOTE \(note?.isHidden == true ? 0 : 1) \(note?.stringValue ?? "")")
        out.append("POPOVER \(popover != nil ? 1 : 0) \(popover?.behavior == .transient ? "transient" : "other")")
        return out
    }

    /// Draw the built popover into a PNG.
    ///
    /// `--dump-window` proves the controls and their text exist; it cannot say
    /// whether the thing they live in *looks* like anything. This can, and it is
    /// how a layout change is reviewed without a person in front of a menu bar —
    /// the surface is drawn offscreen, so no window ever appears.
    func renderSnapshot(state: HubState?, to path: String) -> String? {
        popover = build()
        key = (state?.sessions ?? []).first?.key ?? state?.opening?.key ?? (state?.failures ?? []).first?.key
        adopt(state)
        renderContent()
        guard let view = popover?.contentViewController?.view else { return nil }
        // The size it would actually be: the popover takes its frame from
        // `fittingSize`, so rendering at any other size would be reviewing a
        // layout nobody sees.
        view.frame = NSRect(origin: .zero, size: view.fittingSize)
        view.layoutSubtreeIfNeeded()
        guard let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return nil }
        view.cacheDisplay(in: view.bounds, to: rep)
        guard let data = rep.representation(using: .png, properties: [:]) else { return nil }
        guard (try? data.write(to: URL(fileURLWithPath: path))) != nil else { return nil }
        return "\(Int(view.bounds.width))x\(Int(view.bounds.height))"
    }

    /// Build the popover once and keep it: rebuilt on every poll, it would lose
    /// the selection, which is most of reading.
    private func build() -> NSPopover {
        let popover = NSPopover()
        // `.transient` is the whole difference from a panel: it closes when the
        // person looks away or clicks elsewhere, without a close button to hunt
        // for. `.semitransient` would survive that and linger on top of whatever
        // they moved to.
        popover.behavior = .transient
        popover.animates = true

        let content = FlippedView()
        content.frame = NSRect(x: 0, y: 0, width: 360, height: 300)
        // Stated rather than inherited. `leading`/`trailing` resolve against this,
        // and an offscreen render of this binary — no bundle, no localization —
        // resolved them right-to-left, which put the title and the rows on the
        // wrong side.
        content.userInterfaceLayoutDirection = .leftToRight

        let root = NSStackView()
        root.orientation = .vertical
        root.alignment = .width
        root.spacing = 8
        root.edgeInsets = NSEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        root.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(root)

        // The head: what this is, and what it is doing. Both on one line's worth
        // of space, because a popup that opens with a paragraph at the top spends
        // its height on the wrong thing.
        let header = NSTextField(labelWithString: "会话")
        header.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        header.lineBreakMode = .byTruncatingTail
        self.header = header

        let status = NSTextField(wrappingLabelWithString: "")
        status.font = NSFont.systemFont(ofSize: 11)
        status.textColor = NSColor.secondaryLabelColor
        // A failure reason is a *sentence*, and the whole point of this surface is
        // that it says what went wrong: one truncated line ("… in use by ano…")
        // is the same as saying nothing.
        //
        // Measured offscreen rather than assumed: `lineBreakMode = .byTruncatingTail`
        // on an `NSTextField` means **one line**, whatever `maximumNumberOfLines`
        // says. The wrap-and-truncate recipe is the cell's own flags below, and
        // setting `wraps` resets `lineBreakMode`, so it is not set here at all.
        status.usesSingleLineMode = false
        status.maximumNumberOfLines = 4
        status.cell?.wraps = true
        status.cell?.truncatesLastVisibleLine = true
        status.preferredMaxLayoutWidth = 320
        self.status = status

        let head = NSStackView(views: [header, status])
        head.orientation = .vertical
        head.alignment = .leading
        head.spacing = 1
        // Both labels get the width they will actually be drawn at, or a wrapping
        // label reports the height of one long line and is then squeezed.
        header.widthAnchor.constraint(equalTo: head.widthAnchor).isActive = true
        status.widthAnchor.constraint(equalTo: head.widthAnchor).isActive = true

        let details = NSStackView()
        details.orientation = .vertical
        details.alignment = .width
        details.spacing = 4
        self.details = details

        let note = NSTextField(wrappingLabelWithString: "")
        note.font = NSFont.systemFont(ofSize: 11)
        note.textColor = NSColor.secondaryLabelColor
        note.usesSingleLineMode = false
        note.cell?.wraps = true
        note.preferredMaxLayoutWidth = 320
        note.isHidden = true
        self.note = note

        let openButton = NSButton(title: "在 cmux 中打开", target: self, action: #selector(openSession))
        openButton.bezelStyle = .rounded
        openButton.controlSize = .small
        openButton.isHidden = true
        self.openButton = openButton

        let jumpButton = NSButton(title: "跳转", target: self, action: #selector(jumpToSession))
        jumpButton.bezelStyle = .rounded
        jumpButton.controlSize = .small
        jumpButton.isHidden = true
        self.jumpButton = jumpButton

        let goRow = NSStackView(views: [openButton, jumpButton])
        goRow.orientation = .horizontal
        goRow.alignment = .leading
        goRow.spacing = 6
        goRow.isHidden = true
        self.goRow = goRow

        for view in [head, details, note, goRow] {
            root.addArrangedSubview(view)
        }

        // Every row fills the width, and says so. `alignment = .width` alone left
        // the position of a narrower row undecided, and the layout engine resolved
        // it to the *trailing* edge in an offscreen render.
        for view in [head, details, note, goRow] {
            view.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -24).isActive = true
        }

        NSLayoutConstraint.activate([
            root.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            root.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            root.topAnchor.constraint(equalTo: content.topAnchor),
            root.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            content.widthAnchor.constraint(equalToConstant: 360),
        ])

        let controller = NSViewController()
        controller.view = content
        popover.contentViewController = controller
        return popover
    }
}

// MARK: - The panel

/// A row's button, which remembers the session it is about.
///
/// `tag` would be an index into a list that is rebuilt on every poll, which is
/// exactly how a button ends up acting on the row above the one that was pressed.
final class PanelActionButton: NSButton {
    var sessionKey = ""
}

/// Every machine, every session, in one list hanging off the status item.
///
/// A popover rather than a window because it belongs to the status item: a person
/// clicks the icon, reads, and looks away. Left click expands it in place; the
/// right-click menu stays as the quick path (switch machine, restart nothing,
/// quit) so nothing that used to be one click away is now two.
///
/// The rows are not clickable on purpose. The detail popup exists for reading one
/// session, and a row that opens on click *and* carries two buttons is a row where
/// a miss does something unexpected.
@MainActor
final class SessionPanel: NSObject, NSPopoverDelegate {
    /// Fixed, unlike the detail popup: a dashboard that resized itself every two
    /// seconds would move its rows out from under the pointer, and a scroll
    /// position is most of reading a list.
    static let width: CGFloat = 460
    static let height: CGFloat = 560

    private let popover = NSPopover()
    private let onSend: (String, [String: String]) -> Void
    private var header: NSTextField!
    private var subtitle: NSTextField!
    private var footer: NSTextField!
    private var list: NSStackView!
    private var empty: NSTextField!
    private var scroll: NSScrollView!
    private var state: HubState?
    /// When this panel last closed itself, so the click that closed it does not
    /// immediately open it again.
    private var closedAt: Date?

    init(send: @escaping (String, [String: String]) -> Void) {
        self.onSend = send
        super.init()
        popover.behavior = .transient
        popover.animates = true
        popover.delegate = self
    }

    var isShown: Bool { popover.isShown }

    /// Show it under the status item, or close it if it is already up.
    func toggle(state: HubState?, from anchor: NSView?) {
        if popover.isShown {
            popover.performClose(nil)
            return
        }
        if let closedAt = closedAt, Date().timeIntervalSince(closedAt) < 0.25 { return }
        show(state: state, from: anchor)
    }

    func show(state: HubState?, from anchor: NSView?) {
        self.state = state
        if popover.contentViewController == nil {
            popover.contentViewController = viewController()
        }
        renderContent()
        guard let anchor = anchor, let view = popover.contentViewController?.view else { return }
        NSApp.activate(ignoringOtherApps: true)
        view.layoutSubtreeIfNeeded()
        popover.contentSize = view.fittingSize
        popover.show(relativeTo: anchor.bounds, of: anchor, preferredEdge: .minY)
    }

    /// Redraw from a fresh snapshot, keeping the reader where they were.
    ///
    /// The whole list is rebuilt rather than diffed, which is the same choice the
    /// detail popup makes and for the same reason: the state is a handful of rows
    /// and the code stays readable. The scroll offset is the one piece of state
    /// worth carrying across, because losing it every two seconds makes the list
    /// unreadable rather than merely redrawn.
    func render(_ state: HubState?) {
        self.state = state
        guard popover.isShown, popover.contentViewController != nil else { return }
        let offset = scroll.contentView.bounds.origin
        renderContent()
        if let view = popover.contentViewController?.view {
            view.layoutSubtreeIfNeeded()
            scroll.contentView.scroll(to: offset)
            scroll.reflectScrolledClipView(scroll.contentView)
        }
    }

    func popoverDidClose(_ notification: Notification) {
        closedAt = Date()
    }

    // MARK: content

    private func viewController() -> NSViewController {
        let content = FlippedView()
        content.frame = NSRect(x: 0, y: 0, width: SessionPanel.width, height: SessionPanel.height)
        // Stated rather than inherited: this panel is a list of machine names and
        // session titles in whatever script they were written in, and it must read
        // the same way whatever the caller's locale asks for.
        content.userInterfaceLayoutDirection = .leftToRight

        let root = NSStackView()
        root.orientation = .vertical
        root.alignment = .width
        root.spacing = 8
        root.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
        root.translatesAutoresizingMaskIntoConstraints = false

        let title = NSTextField(labelWithString: "Agents Session Manager")
        title.font = NSFont.systemFont(ofSize: 14, weight: .semibold)
        title.textColor = NSColor.labelColor
        title.lineBreakMode = .byTruncatingTail
        header = title

        let detail = NSTextField(labelWithString: "")
        detail.font = NSFont.systemFont(ofSize: 11)
        detail.textColor = NSColor.secondaryLabelColor
        detail.lineBreakMode = .byTruncatingTail
        subtitle = detail

        let head = NSStackView(views: [title, detail])
        head.orientation = .vertical
        head.alignment = .leading
        head.spacing = 2

        let refresh = NSButton(title: "立即刷新", target: self, action: #selector(refreshNow))
        refresh.bezelStyle = .rounded
        refresh.controlSize = .small
        refresh.toolTip = "让 DSH 立刻把每台机器重新读一遍"

        let top = NSStackView(views: [head, refresh])
        top.orientation = .horizontal
        top.alignment = .top
        top.spacing = 8
        head.widthAnchor.constraint(equalTo: top.widthAnchor, constant: -90).isActive = true
        title.widthAnchor.constraint(equalTo: head.widthAnchor).isActive = true
        detail.widthAnchor.constraint(equalTo: head.widthAnchor).isActive = true

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .width
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        list = stack

        let document = FlippedView()
        document.translatesAutoresizingMaskIntoConstraints = false
        document.addSubview(stack)

        let scroller = NSScrollView()
        scroller.translatesAutoresizingMaskIntoConstraints = false
        scroller.hasVerticalScroller = true
        scroller.autohidesScrollers = true
        scroller.drawsBackground = false
        scroller.borderType = .noBorder
        scroller.documentView = document
        scroll = scroller

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: document.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: document.trailingAnchor),
            stack.topAnchor.constraint(equalTo: document.topAnchor),
            stack.bottomAnchor.constraint(equalTo: document.bottomAnchor),
            document.widthAnchor.constraint(equalTo: scroller.contentView.widthAnchor),
        ])

        let nothing = NSTextField(wrappingLabelWithString: "")
        nothing.font = NSFont.systemFont(ofSize: 12)
        nothing.textColor = NSColor.secondaryLabelColor
        nothing.cell?.wraps = true
        nothing.preferredMaxLayoutWidth = SessionPanel.width - 28
        nothing.isHidden = true
        empty = nothing

        let note = NSTextField(labelWithString: panelFootNote)
        note.font = NSFont.systemFont(ofSize: 11)
        note.textColor = NSColor.tertiaryLabelColor
        note.lineBreakMode = .byTruncatingTail
        note.isHidden = true
        footer = note

        root.addArrangedSubview(top)
        root.addArrangedSubview(scroller)
        root.addArrangedSubview(nothing)
        root.addArrangedSubview(note)
        for view in [top, scroller, nothing, note] {
            view.widthAnchor.constraint(equalTo: root.widthAnchor, constant: -28).isActive = true
        }
        scroller.heightAnchor.constraint(greaterThanOrEqualToConstant: 120).isActive = true

        content.addSubview(root)
        NSLayoutConstraint.activate([
            root.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            root.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            root.topAnchor.constraint(equalTo: content.topAnchor),
            root.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            content.widthAnchor.constraint(equalToConstant: SessionPanel.width),
            content.heightAnchor.constraint(equalToConstant: SessionPanel.height),
        ])

        let controller = NSViewController()
        controller.view = content
        return controller
    }

    /// Build the whole list. Called on every fresh snapshot, and on the first
    /// expand — the two paths differ only in whether there is a reader to keep in
    /// place, which `render` handles.
    private func renderContent() {
        let now = Date()
        let head = panelHeader(state, now: now)
        header.stringValue = head.title
        subtitle.stringValue = head.subtitle

        for view in list.arrangedSubviews {
            view.removeFromSuperview()
        }

        let machines = state?.panelMachines ?? []
        for machine in machines {
            let view = sectionView(panelSection(machine, state: state, now: now))
            list.addArrangedSubview(view)
            // Both edges, not just the width: `.width` alignment decides how wide a
            // section is and leaves *where* it is to the layout engine, which put
            // the whole list in the middle of the panel.
            view.leadingAnchor.constraint(equalTo: list.leadingAnchor).isActive = true
            view.trailingAnchor.constraint(equalTo: list.trailingAnchor).isActive = true
        }

        if machines.isEmpty {
            empty.stringValue = "还没有任何机器的快照。等 DSH 把第一轮读完，这里就会列出它们。"
            empty.isHidden = false
            scroll.isHidden = true
        } else {
            empty.isHidden = true
            scroll.isHidden = false
        }
        footer.isHidden = machines.count < 2
    }

    private func sectionView(_ section: PanelSection) -> NSView {
        let name = NSTextField(labelWithString: section.title)
        name.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        name.textColor = section.error == nil ? NSColor.labelColor : NSColor.systemRed
        name.lineBreakMode = .byTruncatingTail

        var headViews: [NSView] = [name]
        if let badge = section.badge {
            let mark = NSTextField(labelWithString: badge)
            mark.font = NSFont.systemFont(ofSize: 10, weight: .medium)
            mark.textColor = NSColor.controlAccentColor
            headViews.append(mark)
        }
        let count = NSTextField(labelWithString: section.detail)
        count.font = NSFont.systemFont(ofSize: 11)
        count.textColor = NSColor.secondaryLabelColor
        count.alignment = .right
        count.setContentHuggingPriority(.defaultHigh, for: .horizontal)
        let spacer = NSView()
        spacer.translatesAutoresizingMaskIntoConstraints = false
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        headViews.append(spacer)
        headViews.append(count)

        let head = NSStackView(views: headViews)
        head.orientation = .horizontal
        head.alignment = .centerY
        head.spacing = 6

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 6

        stack.addArrangedSubview(head)

        if let error = section.error, !error.isEmpty {
            let line = wrapping(error, size: 11, color: NSColor.systemRed)
            stack.addArrangedSubview(line)
            line.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        } else if section.rows.isEmpty {
            let line = wrapping(panelEmptyNote, size: 11, color: NSColor.tertiaryLabelColor)
            stack.addArrangedSubview(line)
            line.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        for row in section.rows {
            if stack.arrangedSubviews.count > 1 {
                // A hairline rather than spacing alone: rows differ in height (a
                // note here, a failure there), and even spacing is not enough to
                // keep two sessions from reading as one.
                let rule = NSBox()
                rule.boxType = .separator
                stack.addArrangedSubview(rule)
                rule.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
            }
            let view = rowView(row)
            stack.addArrangedSubview(view)
            view.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        head.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        return stack
    }

    private func rowView(_ row: PanelRowLine) -> NSView {
        let title = NSTextField(labelWithString: row.title)
        title.font = NSFont.systemFont(ofSize: 12)
        title.textColor = NSColor.labelColor
        title.lineBreakMode = .byTruncatingTail

        var top: [NSView] = [title]
        let spacer = NSView()
        spacer.translatesAutoresizingMaskIntoConstraints = false
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        top.append(spacer)
        if let action = row.action {
            let button = PanelActionButton(title: action.title, target: self, action: #selector(pressAction(_:)))
            button.bezelStyle = .rounded
            button.controlSize = .small
            button.font = NSFont.systemFont(ofSize: 11)
            button.sessionKey = row.key
            button.toolTip = action.tooltip
            // Which command the press writes, carried where the target/action pair
            // cannot: one selector for both buttons, and no index anywhere.
            button.identifier = NSUserInterfaceItemIdentifier(action.kind)
            button.setContentHuggingPriority(.defaultHigh, for: .horizontal)
            top.append(button)
        }

        let line = NSStackView(views: top)
        line.orientation = .horizontal
        line.alignment = .centerY
        line.spacing = 8

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 3
        stack.addArrangedSubview(line)

        let meta = wrapping(row.meta, size: 11, color: NSColor.secondaryLabelColor)
        stack.addArrangedSubview(meta)
        meta.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true

        if let note = row.note, !note.isEmpty {
            let noteLine = wrapping(note, size: 11, color: row.noteIsFailure ? NSColor.systemRed : NSColor.tertiaryLabelColor)
            stack.addArrangedSubview(noteLine)
            noteLine.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        line.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        return stack
    }

    /// A wrapping label with a stated width.
    ///
    /// `byTruncatingTail` on an `NSTextField` means one line whatever the line
    /// limit says — the detail popup learned that the hard way — so a line that
    /// must wrap is a wrapping label with a width it was told about.
    private func wrapping(_ text: String, size: CGFloat, color: NSColor) -> NSTextField {
        let field = NSTextField(wrappingLabelWithString: text)
        field.font = NSFont.systemFont(ofSize: size)
        field.textColor = color
        field.cell?.wraps = true
        field.maximumNumberOfLines = 3
        field.cell?.truncatesLastVisibleLine = true
        field.preferredMaxLayoutWidth = SessionPanel.width - 60
        return field
    }

    // MARK: actions

    /// The one selector behind both buttons; `identifier` says which.
    @objc private func pressAction(_ sender: PanelActionButton) {
        let key = sender.sessionKey
        guard !key.isEmpty else { return }
        switch sender.identifier?.rawValue ?? "" {
        case "jump":
            onSend("session-focus", ["key": key])
        default:
            onSend("session-open", ["key": key])
        }
        sender.isEnabled = false
    }

    @objc private func refreshNow() {
        onSend("refresh", [:])
    }

    // MARK: headless

    /// `--dump-panel` prints what the panel would contain, from a snapshot, with
    /// no menu bar and no clicks.
    func testingSnapshot(state: HubState?) -> [String] {
        self.state = state
        if popover.contentViewController == nil {
            popover.contentViewController = viewController()
        }
        renderContent()
        // Lay it out before reading anything off it: the panel's whole content is
        // one column, and whether the machines at the bottom are reachable is a
        // question about geometry rather than about data.
        popover.contentViewController?.view.layoutSubtreeIfNeeded()
        let now = Date()
        let head = panelHeader(state, now: now)
        var out = ["PANEL \(Int(SessionPanel.width))x\(Int(SessionPanel.height))", "TITLE \(head.title)", "SUBTITLE \(head.subtitle)"]
        let contentHeight = scroll.documentView?.frame.height ?? 0
        let viewport = scroll.contentView.bounds.height
        out.append("SCROLL content=\(Int(contentHeight.rounded())) viewport=\(Int(viewport.rounded()))")
        for machine in state?.panelMachines ?? [] {
            let section = panelSection(machine, state: state, now: now)
            var line = "MACHINE \(section.active ? "*" : " ") \(section.title) \(section.rows.count)"
            if let badge = section.badge { line += " \(badge)" }
            if !section.detail.isEmpty { line += " \(section.detail)" }
            out.append(line)
            if let error = section.error, !error.isEmpty {
                out.append("ERROR \(section.title) \(error)")
            } else if section.rows.isEmpty {
                out.append("EMPTY \(section.title) \(panelEmptyNote)")
            }
            for row in section.rows {
                out.append("ROW \(row.key) \(row.title)")
                if !row.meta.isEmpty { out.append("META \(row.meta)") }
                if let action = row.action {
                    out.append("ACTION \(action.kind) \(action.title) \(action.tooltip)")
                }
                if let note = row.note, !note.isEmpty { out.append("NOTE \(note)") }
            }
        }
        out.append(footer.isHidden ? "FOOTER hidden" : "FOOTER \(panelFootNote)")
        return out
    }

    /// Draw the panel to a PNG, so it can be looked at without a menu bar.
    func renderSnapshot(state: HubState?, to path: String) -> String? {
        self.state = state
        if popover.contentViewController == nil {
            popover.contentViewController = viewController()
        }
        renderContent()
        guard let view = popover.contentViewController?.view else { return nil }
        view.frame = NSRect(x: 0, y: 0, width: SessionPanel.width, height: SessionPanel.height)
        view.layoutSubtreeIfNeeded()
        let size = view.frame.size
        guard let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return nil }
        view.cacheDisplay(in: view.bounds, to: rep)
        guard let data = rep.representation(using: .png, properties: [:]) else { return nil }
        do {
            try data.write(to: URL(fileURLWithPath: path))
        } catch {
            return nil
        }
        return "\(Int(size.width))x\(Int(size.height))"
    }
}

// MARK: - Entry point

let arguments = CommandLine.arguments

/// `--version` proves the source compiles and runs without ever putting an item
/// in someone's menu bar; `--dump` prints the menu instead of showing it.
if arguments.contains("--version") {
    print("dsh-session-hub-menubar 1")
    exit(0)
}
if arguments.contains("--help") {
    print("usage: SessionHubMenuBar [--dir <dir>] [--host-pid <pid>] [--dump] [--dump-window] [--dump-panel] [--render <png>] [--render-panel <png>] [--version]")
    exit(0)
}

var directory = URL(fileURLWithPath: NSHomeDirectory())
    .appendingPathComponent(".dsh/session-hub/menubar")
var hostPid: pid_t?

var index = 1
while index < arguments.count {
    let argument = arguments[index]
    if argument == "--dir", index + 1 < arguments.count {
        directory = URL(fileURLWithPath: arguments[index + 1])
        index += 2
        continue
    }
    if argument == "--host-pid", index + 1 < arguments.count {
        hostPid = pid_t(arguments[index + 1])
        index += 2
        continue
    }
    index += 1
}

if let fromEnvironment = ProcessInfo.processInfo.environment["DSH_SESSION_HUB_MENUBAR_DIR"], !fromEnvironment.isEmpty {
    directory = URL(fileURLWithPath: fromEnvironment)
}

let statePath = directory.appendingPathComponent("state.json")

if arguments.contains("--render"), let outIndex = arguments.firstIndex(of: "--render"), outIndex + 1 < arguments.count {
    MainActor.assumeIsolated {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let state = (try? Data(contentsOf: statePath)).flatMap { try? JSONDecoder().decode(HubState.self, from: $0) }
        let app = MenubarApp(directory: directory, hostPid: nil)
        let size = app.renderSessionDetail(state, to: arguments[outIndex + 1])
        print(size == nil ? "RENDER failed" : "RENDER \(size!) \(arguments[outIndex + 1])")
    }
    exit(0)
}

if arguments.contains("--dump-window") {
    MainActor.assumeIsolated {
        // Constructing a panel needs an application object, but this mode never
        // orders it front, so nothing appears on screen.
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let state = (try? Data(contentsOf: statePath)).flatMap { try? JSONDecoder().decode(HubState.self, from: $0) }
        let app = MenubarApp(directory: directory, hostPid: nil)
        for line in app.sessionDetailSnapshot(state) {
            print(line)
        }
    }
    exit(0)
}

if arguments.contains("--render-panel"), let outIndex = arguments.firstIndex(of: "--render-panel"), outIndex + 1 < arguments.count {
    MainActor.assumeIsolated {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let state = (try? Data(contentsOf: statePath)).flatMap { try? JSONDecoder().decode(HubState.self, from: $0) }
        let app = MenubarApp(directory: directory, hostPid: nil)
        let size = app.renderPanel(state, to: arguments[outIndex + 1])
        print(size == nil ? "RENDER failed" : "RENDER \(size!) \(arguments[outIndex + 1])")
    }
    exit(0)
}

if arguments.contains("--dump-panel") {
    MainActor.assumeIsolated {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let state = (try? Data(contentsOf: statePath)).flatMap { try? JSONDecoder().decode(HubState.self, from: $0) }
        let app = MenubarApp(directory: directory, hostPid: nil)
        for line in app.panelSnapshot(state) {
            print(line)
        }
    }
    exit(0)
}

if arguments.contains("--dump") {
    let state = (try? Data(contentsOf: statePath)).flatMap { try? JSONDecoder().decode(HubState.self, from: $0) }
    let header = headerLines(state, now: Date())
    print("STATUS \(statusSymbolName(state))\(statusTitle(state))")
    print("HEADER \(header.first)")
    print("HEADER2 \(header.second)")
    for session in state?.sessions ?? [] {
        let lines = sessionLines(
            session,
            opening: openingFor(state, key: session.key),
            failure: failureFor(state, key: session.key)
        )
        print("SESSION \(lines.first)")
        print("SESSION2 \(lines.second)")
        // What the row's popup would offer, named the same way the buttons are,
        // so the dump says what a person could do without drawing a window.
        if session.canOpen == true { print("OPEN \(session.key ?? "") \(openButtonTitle(hasCmux: state?.cmux == true))") }
        if let label = session.jump?.label, !label.isEmpty { print("JUMP \(session.key ?? "") 跳到 \(label)") }
        if let reason = blockedReason(session.blocked) { print("BLOCKED \(session.key ?? "") \(reason)") }
    }
    for environment in environmentLines(state) {
        print("ENV \(environment.active ? "*" : " ") \(environment.label)")
    }
    if state == nil {
        print("EMPTY")
    }
    exit(0)
}

// Top-level code is not main-actor isolated, and every AppKit call has to be:
// the entry point states that once instead of scattering annotations.
MainActor.assumeIsolated {
    let application = NSApplication.shared
    application.setActivationPolicy(.accessory)
    let delegate = MenubarApp(directory: directory, hostPid: hostPid)
    application.delegate = delegate
    application.run()
}
