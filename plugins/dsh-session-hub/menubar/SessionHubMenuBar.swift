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
    /// Whether this agent has an ACP server the Host can start, so a reply is
    /// even possible. Declared by the adapter, never guessed here.
    let canChat: Bool?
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
}

struct ChatMessage: Decodable {
    let role: String?
    let text: String?
}

struct ChatOption: Decodable {
    let optionId: String
    let name: String?
    let kind: String?
}

struct ChatToolCall: Decodable {
    let title: String?
    let kind: String?
}

struct ChatPending: Decodable {
    let id: String?
    let expiresAt: Double?
    let toolCall: ChatToolCall?
    let options: [ChatOption]?
}

struct Chat: Decodable {
    let key: String?
    let title: String?
    let agent: String?
    let agentLabel: String?
    let environment: String?
    let sessionId: String?
    let cwd: String?
    let resumeCommand: String?
    let busy: Bool?
    let messages: [ChatMessage]?
    let pending: [ChatPending]?
}

/// A conversation still coming up, and how long it has been coming up for.
struct ChatOpening: Decodable {
    let key: String?
    let elapsedMs: Double?
}

/// A conversation that failed to start, and why.
struct ChatFailure: Decodable {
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
    let chats: [Chat]?
    let opening: ChatOpening?
    let failures: [ChatFailure]?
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

// MARK: - What the view says

/// The two lines of one session row: what it is, then what it costs.
///
/// Split out from AppKit on purpose — this is the part worth asserting, and it
/// can be asserted without a display.
func sessionLines(_ session: SessionRow, chat: Chat? = nil, failure: ChatFailure? = nil) -> (first: String, second: String) {
    let raw = session.title ?? ""
    let title = raw.isEmpty ? "(untitled)" : raw
    let first = session.pending == nil ? title : "⚠ \(title)"

    var facts: [String] = []
    if let agent = session.agentLabel ?? session.agent, !agent.isEmpty { facts.append(agent) }
    if let project = session.project, !project.isEmpty { facts.append(project) }
    if let cpu = formatCPU(session.cpuPercent) { facts.append(cpu) }
    if let memory = formatMemory(session.rssKb) { facts.append(memory) }
    if let up = formatDuration(session.elapsedMs) { facts.append(up) }
    if let chat = chat {
        if chatWaitCount(chat) > 0 { facts.append("等你决定") }
        else if chat.busy == true { facts.append("回答中…") }
        else { facts.append("对话中") }
    } else if failure != nil {
        // The row says so too, not just the window: a click that silently did
        // nothing is the failure mode this whole change is about.
        facts.append("打开失败")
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
    let environment = state?.active?.label ?? state?.active?.id ?? "本机"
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
/// Both kinds of waiting count — the agent's own pending tool (read from its
/// store) and a decision an ACP conversation is blocked on. Either way, someone
/// is stopped until a person looks.
func statusSymbolName(_ state: HubState?) -> String {
    let sessionPending = (state?.sessions ?? []).contains { $0.pending != nil }
    let chatPending = !pendingDecisions(state).isEmpty
    return (sessionPending || chatPending) ? "exclamationmark.triangle" : "brain.head.profile"
}

/// The number beside the glyph; nothing at all when nothing is running.
func statusTitle(_ state: HubState?) -> String {
    let running = state?.runningCount ?? state?.sessions?.count ?? 0
    return running > 0 ? " \(running)" : ""
}

/// The conversation for one session key, if it is open.
func chatFor(_ state: HubState?, key: String?) -> Chat? {
    guard let key = key else { return nil }
    return (state?.chats ?? []).first { $0.key == key }
}

/// The start that is in flight for this key, if it is this one.
func openingFor(_ state: HubState?, key: String?) -> ChatOpening? {
    guard let key = key, state?.opening?.key == key else { return nil }
    return state?.opening
}

/// The last failure for this key, if starting it failed.
func failureFor(_ state: HubState?, key: String?) -> ChatFailure? {
    guard let key = key else { return nil }
    return (state?.failures ?? []).first { $0.key == key }
}

/// Is this conversation waiting on a person, and on what?
func chatWaitCount(_ chat: Chat?) -> Int {
    (chat?.pending ?? []).count
}

/// Every decision waiting anywhere, flattened for the top of the menu.
func pendingDecisions(_ state: HubState?) -> [(chat: Chat, pending: ChatPending)] {
    var out: [(Chat, ChatPending)] = []
    for chat in state?.chats ?? [] {
        for pending in chat.pending ?? [] {
            out.append((chat, pending))
        }
    }
    return out
}

/// Conversations whose session is no longer in the running list. Without this
/// block a conversation could be alive and invisible at the same time.
func chatsWithoutRows(_ state: HubState?) -> [Chat] {
    let keys = Set((state?.sessions ?? []).map { $0.key ?? "" })
    return (state?.chats ?? []).filter { !keys.contains($0.key ?? "") }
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
    /// One window at a time: a quick reply is a reply to *this* conversation.
    private var conversation: ConversationWindow!

    init(directory: URL, hostPid: pid_t?) {
        self.directory = directory
        self.hostPid = hostPid
        super.init()
        self.conversation = ConversationWindow(
            send: { [weak self] action, fields in self?.sendChatCommand(action, fields: fields) },
            copy: { [weak self] text in self?.copyToPasteboard(text) },
            activateDsh: { [weak self] in self?.activateDsh() }
        )
    }

    private var stateURL: URL { directory.appendingPathComponent("state.json") }
    private var commandURL: URL { directory.appendingPathComponent("command.json") }

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.toolTip = "Agents Session Manager"
        rebuildMenu()

        // Selector-based rather than the block API: this app is single-threaded
        // on the main run loop, and a selector cannot capture anything by accident.
        let timer = Timer(timeInterval: 1.0, target: self, selector: #selector(tick), userInfo: nil, repeats: true)
        RunLoop.main.add(timer, forMode: .common)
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
        conversation.render(state)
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

        // Decisions first. An agent that is blocked on a question is the one
        // thing in this menu that is *waiting* — putting it above the list is
        // the whole reason to have a menu bar at all.
        let decisions = pendingDecisions(state)
        if !decisions.isEmpty {
            menu.addItem(.separator())
            for (chat, pending) in decisions.prefix(4) {
                menu.addItem(decisionItem(chat: chat, pending: pending))
            }
            if decisions.count > 4 {
                menu.addItem(disabledItem(NSAttributedString(string: "还有 \(decisions.count - 4) 个决定…")))
            }
        }

        let sessions = state?.sessions ?? []
        if !sessions.isEmpty {
            menu.addItem(.separator())
            for session in sessions {
                menu.addItem(sessionItem(session))
            }
        }

        let loose = chatsWithoutRows(state)
        if !loose.isEmpty {
            menu.addItem(.separator())
            menu.addItem(disabledItem(NSAttributedString(string: "对话（会话已结束）")))
            for chat in loose {
                menu.addItem(conversationItem(chat))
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

        statusItem.menu = menu

        if let image = NSImage(systemSymbolName: statusSymbolName(state), accessibilityDescription: "Agents Session Manager") {
            image.isTemplate = true
            statusItem.button?.image = image
            statusItem.button?.imagePosition = .imageLeading
        }
        statusItem.button?.title = statusTitle(state)
    }

    /// One decision: the tool it is about, then the agent's own options.
    ///
    /// The options are the agent's, verbatim. This menu does not invent an
    /// "allow" — it can only send back an option id that arrived in the request,
    /// which is the same rule the panel follows.
    private func decisionItem(chat: Chat, pending: ChatPending) -> NSMenuItem {
        let item = NSMenuItem()
        let tool = pending.toolCall?.title ?? pending.toolCall?.kind ?? "工具"
        let session = chat.title ?? chat.agentLabel ?? "会话"
        item.attributedTitle = twoLine("⚠ \(tool)", session)

        let submenu = NSMenu()
        submenu.autoenablesItems = false
        for option in pending.options ?? [] {
            let name = option.name ?? option.optionId
            let button = NSMenuItem(title: name, action: #selector(answerPermission(_:)), keyEquivalent: "")
            button.target = self
            button.representedObject = [chat.key ?? "", pending.id ?? "", option.optionId]
            submenu.addItem(button)
        }
        if submenu.items.isEmpty {
            submenu.addItem(disabledItem(NSAttributedString(string: "这个请求没有可选答复")))
        }
        submenu.addItem(.separator())
        submenu.addItem(conversationLinkItem(chat, title: "打开对话…"))
        item.submenu = submenu
        return item
    }

    private func conversationLinkItem(_ chat: Chat, title: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(openConversation(_:)), keyEquivalent: "")
        item.target = self
        item.representedObject = chat.key
        return item
    }

    private func conversationItem(_ chat: Chat) -> NSMenuItem {
        let item = NSMenuItem()
        let title = chat.title ?? chat.agentLabel ?? "对话"
        var facts: [String] = []
        if chat.busy == true { facts.append("回答中…") }
        if chatWaitCount(chat) > 0 { facts.append("等你决定") }
        if let environment = chat.environment { facts.append(environment) }
        item.attributedTitle = twoLine(title, facts.isEmpty ? "点击继续对话" : facts.joined(separator: " · "))
        item.target = self
        item.action = #selector(openConversation(_:))
        item.representedObject = chat.key
        item.isEnabled = true
        return item
    }

    private func sessionItem(_ session: SessionRow) -> NSMenuItem {
        let key = session.key
        let chat = chatFor(state, key: key)
        let lines = sessionLines(session, chat: chat)

        // A session whose agent has an ACP server is one click from a reply.
        // One that does not keeps the copy actions instead — offering "回复" on
        // an agent this panel cannot start a server for would be a lie.
        if session.canChat == true {
            let item = NSMenuItem()
            item.attributedTitle = twoLine(lines.first, lines.second)
            item.target = self
            item.action = #selector(openConversation(_:))
            item.representedObject = key
            item.isEnabled = true
            item.toolTip = "点击回复 / 查看交互"
            return item
        }

        let item = NSMenuItem()
        item.attributedTitle = twoLine(lines.first, lines.second)
        let submenu = NSMenu()
        submenu.autoenablesItems = false
        if let command = session.resumeCommand, !command.isEmpty {
            submenu.addItem(copyItem(title: "复制续接命令", value: command))
        }
        if let cwd = session.cwd, !cwd.isEmpty {
            submenu.addItem(copyItem(title: "复制工作目录", value: cwd))
        }
        if let pid = session.pid {
            submenu.addItem(disabledItem(NSAttributedString(string: "PID \(pid)")))
        }
        if !submenu.items.isEmpty {
            item.submenu = submenu
            item.isEnabled = true
        } else {
            item.isEnabled = false
        }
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

    private func copyItem(title: String, value: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(copyValue(_:)), keyEquivalent: "")
        item.target = self
        item.representedObject = value
        return item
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

    /// Start (or find) the conversation for a session, then show it.
    ///
    /// The window is shown immediately and says "正在打开…": an ACP server can
    /// take a few seconds to come up, and a click that appears to do nothing for
    /// three seconds gets clicked again.
    @objc private func openConversation(_ sender: NSMenuItem) {
        guard let key = sender.representedObject as? String, !key.isEmpty else { return }
        let existing = chatFor(state, key: key)
        conversation.show(key: key, chat: existing)
        if existing == nil { writeCommand(action: "chat-open", fields: ["key": key]) }
    }

    @objc private func answerPermission(_ sender: NSMenuItem) {
        guard let parts = sender.representedObject as? [String], parts.count == 3 else { return }
        writeCommand(action: "chat-permission", fields: [
            "key": parts[0],
            "id": parts[1],
            "optionId": parts[2],
        ])
    }

    /// Called by the conversation window; kept here so every write is in one place.
    func sendChatCommand(_ action: String, fields: [String: String]) {
        writeCommand(action: action, fields: fields)
    }

    /// `--dump-window` opens this class's window in memory only.
    func conversationSnapshot(_ state: HubState?) -> [String] {
        conversation.testingSnapshot(state: state)
    }

    @objc private func switchEnvironment(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        writeCommand(action: "environment", fields: ["id": id])
    }

    @objc private func refreshNow() {
        writeCommand(action: "refresh", fields: [:])
    }

    @objc private func copyValue(_ sender: NSMenuItem) {
        guard let text = sender.representedObject as? String else { return }
        copyToPasteboard(text)
    }

    private func copyToPasteboard(_ text: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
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

    @objc private func quit() {
        NSApp.terminate(nil)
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

// MARK: - The quick reply window

/// The conversation as text — one implementation, used by the window and by
/// `--dump`, so what a test reads is what a person reads.
func transcriptText(_ chat: Chat?) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let meta: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: 10, weight: .semibold),
        .foregroundColor: NSColor.secondaryLabelColor,
    ]
    let body: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: 12),
        .foregroundColor: NSColor.labelColor,
    ]
    let tool: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: 11, weight: .regular),
        .foregroundColor: NSColor.secondaryLabelColor,
    ]
    for message in chat?.messages ?? [] {
        let role = message.role ?? "assistant"
        let who = role == "user" ? "你" : (role == "tool" ? "工具" : "回答")
        let text = (message.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        out.append(NSAttributedString(string: who + "\n", attributes: meta))
        out.append(NSAttributedString(string: (text.isEmpty ? "…" : text) + "\n\n", attributes: role == "tool" ? tool : body))
    }
    return out
}

/// One line saying what this conversation is doing right now.
///
/// The "still opening" case is spelled out with its elapsed time on purpose. The
/// first `npx` of an agent's ACP server downloads a package and its whole tree,
/// which can honestly take minutes — and a window that says "a few seconds" for
/// three minutes is worse than one that says nothing, because it reads as broken.
func conversationStatus(_ chat: Chat?, opening: ChatOpening? = nil, failure: ChatFailure? = nil) -> String {
    if let chat = chat {
        let where_ = chat.environment ?? "本机"
        if chatWaitCount(chat) > 0 { return "等你决定 · \(where_)" }
        if chat.busy == true { return "正在回答… · \(where_)" }
        return "对话中 · \(chat.agentLabel ?? chat.agent ?? "agent") · \(where_)"
    }
    if let failure = failure {
        return "打开失败：\(failure.message ?? "原因未知")"
    }
    if let opening = opening {
        let elapsed = formatDuration(opening.elapsedMs) ?? "0s"
        return "正在打开对话… 已 \(elapsed)（首次要下载 agent 服务器，可能几分钟）"
    }
    return "正在打开对话…"
}

/// A button that remembers which decision it answers.
///
/// `NSButton` has no `representedObject` (only `NSMenuItem` does), and an index
/// into an array that the next poll rebuilds would answer the wrong question.
final class PayloadButton: NSButton {
    var payload: [String] = []
}

@MainActor
final class ConversationWindow: NSObject {
    private var panel: NSPanel?
    private var header: NSTextField?
    private var status: NSTextField?
    private var scroll: NSScrollView?
    private var transcript: NSTextView?
    private var permissions: NSStackView?
    private var input: NSTextField?
    private var send: NSButton?
    private var stop: NSButton?
    private var retry: NSButton?
    private var copyResumeButton: NSButton?
    private var copyCwdButton: NSButton?

    private var key: String?
    private var chat: Chat?
    private var opening: ChatOpening?
    private var failure: ChatFailure?

    private let onSend: (String, [String: String]) -> Void
    private let onCopy: (String) -> Void
    private let onActivateDsh: () -> Void

    init(
        send: @escaping (String, [String: String]) -> Void,
        copy: @escaping (String) -> Void,
        activateDsh: @escaping () -> Void
    ) {
        self.onSend = send
        self.onCopy = copy
        self.onActivateDsh = activateDsh
        super.init()
    }

    func show(key: String, chat: Chat?) {
        self.key = key
        self.chat = chat
        let panel = self.panel ?? build()
        self.panel = panel
        renderContent()
        input?.stringValue = ""
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        if let input = input { panel.makeFirstResponder(input) }
    }

    /// Re-render from the newest snapshot, if this window is the open one.
    func render(_ state: HubState?) {
        guard panel != nil, let key = key else { return }
        chat = chatFor(state, key: key)
        opening = openingFor(state, key: key)
        failure = failureFor(state, key: key)
        renderContent()
    }

    private func renderContent() {
        // The status is the whole point of this window's empty state: it is the
        // only place that can tell a slow first start from a broken one.
        status?.stringValue = conversationStatus(chat, opening: opening, failure: failure)
        status?.textColor = failure == nil ? NSColor.secondaryLabelColor : NSColor.systemRed

        guard let chat = chat else {
            header?.stringValue = "会话"
            transcript?.textStorage?.setAttributedString(NSAttributedString(string: ""))
            rebuildPermissions(nil)
            setActionsEnabled(false)
            // Nothing to stop or copy yet, but "try again" is exactly what this
            // state calls for — the open may have failed, or been dropped.
            retry?.isEnabled = opening == nil
            return
        }
        header?.stringValue = chat.title ?? chat.agentLabel ?? "对话"
        transcript?.textStorage?.setAttributedString(transcriptText(chat))
        transcript?.scrollToEndOfDocument(nil)
        rebuildPermissions(chat)
        setActionsEnabled(true)
        stop?.isEnabled = true
        retry?.isEnabled = false
        copyResumeButton?.isEnabled = !(chat.resumeCommand ?? "").isEmpty
        copyCwdButton?.isEnabled = !(chat.cwd ?? "").isEmpty
        input?.isEnabled = chat.busy != true
        send?.isEnabled = chat.busy != true
        input?.placeholderString = chat.busy == true ? "正在回答…" : "回复…（回车发送）"
    }

    private func setActionsEnabled(_ enabled: Bool) {
        stop?.isEnabled = enabled
        copyResumeButton?.isEnabled = enabled
        copyCwdButton?.isEnabled = enabled
        input?.isEnabled = enabled
        send?.isEnabled = enabled
    }

    /// The agent's own options, one button each — the same rule as the panel:
    /// this window can only send back an option id that arrived in the request.
    private func rebuildPermissions(_ chat: Chat?) {
        guard let box = permissions else { return }
        for view in box.arrangedSubviews { view.removeFromSuperview() }

        for pending in (chat?.pending ?? []).prefix(2) {
            let row = NSStackView()
            row.orientation = .horizontal
            row.spacing = 6
            let label = NSTextField(labelWithString: "⚠ \(pending.toolCall?.title ?? pending.toolCall?.kind ?? "工具")")
            label.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
            label.lineBreakMode = .byTruncatingTail
            row.addArrangedSubview(label)
            for option in pending.options ?? [] {
                let button = PayloadButton(title: option.name ?? option.optionId, target: self, action: #selector(answer(_:)))
                button.bezelStyle = .rounded
                button.controlSize = .small
                button.payload = [chat?.key ?? "", pending.id ?? "", option.optionId]
                button.keyEquivalent = ""
                row.addArrangedSubview(button)
            }
            box.addArrangedSubview(row)
        }
        let hidden = (chat?.pending ?? []).isEmpty
        box.isHidden = hidden
    }

    @objc private func answer(_ sender: PayloadButton) {
        guard sender.payload.count == 3 else { return }
        onSend("chat-permission", ["key": sender.payload[0], "id": sender.payload[1], "optionId": sender.payload[2]])
    }

    @objc private func sendPrompt() {
        guard let key = key, let field = input else { return }
        let text = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        onSend("chat-prompt", ["key": key, "text": text])
        field.stringValue = ""
        status?.stringValue = "已发送 · 等待回答…"
    }

    @objc private func stopConversation() {
        guard let key = key else { return }
        onSend("chat-stop", ["key": key])
        status?.stringValue = "正在停止…"
    }

    /// Ask for this conversation again, after a failure or a dropped command.
    /// The bridge drops a duplicate while one is already coming up, so clicking
    /// this twice cannot start two agents for one conversation.
    @objc private func retryConversation() {
        guard let key = key else { return }
        onSend("chat-open", ["key": key])
        status?.stringValue = "正在打开对话…"
        retry?.isEnabled = false
    }

    @objc private func copyResume() {
        if let command = chat?.resumeCommand, !command.isEmpty { onCopy(command) }
    }

    @objc private func copyCwd() {
        if let cwd = chat?.cwd, !cwd.isEmpty { onCopy(cwd) }
    }

    @objc private func focusDsh() {
        onActivateDsh()
    }

    /// Build the window and report what it says, without showing it.
    ///
    /// The window is the one part of this helper that cannot be checked by
    /// reading a JSON dump, and it is also the part most likely to break
    /// silently (a missing button is not a crash). So building it is itself a
    /// check: `--dump-window` runs this and asserts on the lines.
    func testingSnapshot(state: HubState?) -> [String] {
        _ = build()
        // The same lookup the live window uses, keyed off whatever the snapshot
        // has: an open conversation, one coming up, or one that failed.
        let key = (state?.chats ?? []).first?.key ?? state?.opening?.key ?? (state?.failures ?? []).first?.key
        self.key = key
        self.chat = chatFor(state, key: key)
        self.opening = openingFor(state, key: key)
        self.failure = failureFor(state, key: key)
        renderContent()
        var out: [String] = []
        out.append("TITLE \(header?.stringValue ?? "")")
        out.append("STATUS \(status?.stringValue ?? "")")
        out.append("PLACEHOLDER \(input?.placeholderString ?? "")")
        out.append("SENDENABLED \(send?.isEnabled == true ? 1 : 0)")
        out.append("STOPENABLED \(stop?.isEnabled == true ? 1 : 0)")
        out.append("RETRYENABLED \(retry?.isEnabled == true ? 1 : 0)")
        out.append("PERMVISIBLE \(permissions?.isHidden == true ? 0 : 1)")
        for row in permissions?.arrangedSubviews ?? [] {
            for view in (row as? NSStackView)?.arrangedSubviews ?? [] {
                if let button = view as? PayloadButton {
                    out.append("BUTTON \(button.title) -> \(button.payload.joined(separator: "|"))")
                } else if let label = view as? NSTextField {
                    out.append("PROMPT \(label.stringValue)")
                }
            }
        }
        return out
    }

    /// Build the window once and keep it: a panel that is rebuilt on every reply
    /// loses the scroll position and the selection, which is most of reading.
    private func build() -> NSPanel {
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 440, height: 520),
            styleMask: [.titled, .closable, .resizable, .utilityWindow],
            backing: .buffered,
            defer: false
        )
        panel.title = "会话"
        panel.isReleasedWhenClosed = false
        // Above other windows on purpose: it is opened *from* the menu bar, and
        // losing it behind the DSH window it is about would defeat the point.
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.center()

        let root = NSStackView()
        root.orientation = .vertical
        root.alignment = .width
        root.spacing = 8
        root.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
        root.translatesAutoresizingMaskIntoConstraints = false

        let header = NSTextField(labelWithString: "会话")
        header.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        header.lineBreakMode = .byTruncatingTail
        self.header = header

        let status = NSTextField(labelWithString: "")
        status.font = NSFont.systemFont(ofSize: 11)
        status.textColor = NSColor.secondaryLabelColor
        status.lineBreakMode = .byTruncatingTail
        self.status = status

        let transcript = NSTextView()
        transcript.isEditable = false
        transcript.isSelectable = true
        transcript.drawsBackground = false
        transcript.textContainerInset = NSSize(width: 6, height: 8)
        transcript.autoresizingMask = [.width]
        transcript.isVerticallyResizable = true
        transcript.isHorizontallyResizable = false
        transcript.textContainer?.widthTracksTextView = true
        transcript.textContainer?.containerSize = NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude)
        self.transcript = transcript

        let scroll = NSScrollView()
        scroll.documentView = transcript
        scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.heightAnchor.constraint(greaterThanOrEqualToConstant: 200).isActive = true
        scroll.setContentHuggingPriority(.defaultLow, for: .vertical)
        scroll.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        self.scroll = scroll

        let permissions = NSStackView()
        permissions.orientation = .vertical
        permissions.alignment = .leading
        permissions.spacing = 4
        permissions.isHidden = true
        self.permissions = permissions

        let input = NSTextField()
        input.placeholderString = "回复…（回车发送）"
        input.target = self
        input.action = #selector(sendPrompt)
        input.setContentHuggingPriority(.defaultLow, for: .horizontal)
        self.input = input

        let send = NSButton(title: "发送", target: self, action: #selector(sendPrompt))
        send.bezelStyle = .rounded
        send.keyEquivalent = "\r"
        self.send = send

        let inputRow = NSStackView(views: [input, send])
        inputRow.orientation = .horizontal
        inputRow.spacing = 6
        inputRow.alignment = .centerY

        let stop = NSButton(title: "停止", target: self, action: #selector(stopConversation))
        stop.bezelStyle = .rounded
        self.stop = stop
        let retry = NSButton(title: "重试", target: self, action: #selector(retryConversation))
        retry.bezelStyle = .rounded
        retry.isEnabled = false
        self.retry = retry
        let copyResume = NSButton(title: "复制续接命令", target: self, action: #selector(copyResume))
        copyResume.bezelStyle = .rounded
        self.copyResumeButton = copyResume
        let copyCwd = NSButton(title: "复制目录", target: self, action: #selector(copyCwd))
        copyCwd.bezelStyle = .rounded
        self.copyCwdButton = copyCwd
        let dsh = NSButton(title: "打开 DSH", target: self, action: #selector(focusDsh))
        dsh.bezelStyle = .rounded

        let actions = NSStackView(views: [stop, retry, copyResume, copyCwd, dsh])
        actions.orientation = .horizontal
        actions.spacing = 6
        actions.alignment = .centerY

        for view in [header, status, scroll, permissions, inputRow, actions] {
            root.addArrangedSubview(view)
        }

        panel.contentView?.addSubview(root)
        if let content = panel.contentView {
            NSLayoutConstraint.activate([
                root.leadingAnchor.constraint(equalTo: content.leadingAnchor),
                root.trailingAnchor.constraint(equalTo: content.trailingAnchor),
                root.topAnchor.constraint(equalTo: content.topAnchor),
                root.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            ])
        }
        return panel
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
    print("usage: SessionHubMenuBar [--dir <dir>] [--host-pid <pid>] [--dump] [--dump-window] [--version]")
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

if arguments.contains("--dump-window") {
    MainActor.assumeIsolated {
        // Constructing a panel needs an application object, but this mode never
        // orders it front, so nothing appears on screen.
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let state = (try? Data(contentsOf: statePath)).flatMap { try? JSONDecoder().decode(HubState.self, from: $0) }
        let app = MenubarApp(directory: directory, hostPid: nil)
        for line in app.conversationSnapshot(state) {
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
            chat: chatFor(state, key: session.key),
            failure: failureFor(state, key: session.key)
        )
        print("SESSION \(lines.first)")
        print("SESSION2 \(lines.second)")
        if session.canChat == true { print("CANCHAT \(session.key ?? "")") }
    }
    for (chat, pending) in pendingDecisions(state) {
        print("DECISION \(pending.toolCall?.title ?? pending.toolCall?.kind ?? "tool") | \(chat.title ?? chat.key ?? "")")
        for option in pending.options ?? [] {
            print("OPTION \(option.name ?? option.optionId)")
        }
    }
    for chat in state?.chats ?? [] {
        print(
            "CHAT \(chat.key ?? "") | "
                + conversationStatus(
                    chat,
                    opening: openingFor(state, key: chat.key),
                    failure: failureFor(state, key: chat.key)
                )
        )
        for line in transcriptText(chat).string.split(separator: "\n", omittingEmptySubsequences: false) {
            print("T|\(line)")
        }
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
