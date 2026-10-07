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

struct HubState: Decodable {
    let version: Int?
    let generatedAt: Double?
    let active: ActiveEnvironment?
    let environments: [EnvironmentRow]?
    let runningCount: Int?
    let sessions: [SessionRow]?
    let error: String?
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
func sessionLines(_ session: SessionRow) -> (first: String, second: String) {
    let raw = session.title ?? ""
    let title = raw.isEmpty ? "(untitled)" : raw
    let first = session.pending == nil ? title : "⚠ \(title)"

    var facts: [String] = []
    if let agent = session.agentLabel ?? session.agent, !agent.isEmpty { facts.append(agent) }
    if let project = session.project, !project.isEmpty { facts.append(project) }
    if let cpu = formatCPU(session.cpuPercent) { facts.append(cpu) }
    if let memory = formatMemory(session.rssKb) { facts.append(memory) }
    if let up = formatDuration(session.elapsedMs) { facts.append(up) }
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
func statusSymbolName(_ state: HubState?) -> String {
    let pending = (state?.sessions ?? []).contains { $0.pending != nil }
    return pending ? "exclamationmark.triangle" : "brain.head.profile"
}

/// The number beside the glyph; nothing at all when nothing is running.
func statusTitle(_ state: HubState?) -> String {
    let running = state?.runningCount ?? state?.sessions?.count ?? 0
    return running > 0 ? " \(running)" : ""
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

    init(directory: URL, hostPid: pid_t?) {
        self.directory = directory
        self.hostPid = hostPid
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

        statusItem.menu = menu

        if let image = NSImage(systemSymbolName: statusSymbolName(state), accessibilityDescription: "Agents Session Manager") {
            image.isTemplate = true
            statusItem.button?.image = image
            statusItem.button?.imagePosition = .imageLeading
        }
        statusItem.button?.title = statusTitle(state)
    }

    private func sessionItem(_ session: SessionRow) -> NSMenuItem {
        let lines = sessionLines(session)
        let item = NSMenuItem()
        item.attributedTitle = twoLine(lines.first, lines.second)

        // A session row is a place to act from, not just to read: the two things
        // a person wants from the menu bar are the resume command and the
        // directory it is working in.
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

    @objc private func switchEnvironment(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        writeCommand(action: "environment", id: id)
    }

    @objc private func refreshNow() {
        writeCommand(action: "refresh", id: nil)
    }

    @objc private func copyValue(_ sender: NSMenuItem) {
        guard let text = sender.representedObject as? String else { return }
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
    }

    @objc private func openDsh() {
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
    private func writeCommand(action: String, id: String?) {
        let seq = Date().timeIntervalSince1970
        if seq <= lastAppliedSeq { lastAppliedSeq += 0.001 } else { lastAppliedSeq = seq }
        var payload: [String: Any] = ["seq": lastAppliedSeq, "action": action]
        if let id = id { payload["id"] = id }
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []) else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: commandURL, options: .atomic)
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
    print("usage: SessionHubMenuBar [--dir <dir>] [--host-pid <pid>] [--dump] [--version]")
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

if arguments.contains("--dump") {
    let state = (try? Data(contentsOf: statePath)).flatMap { try? JSONDecoder().decode(HubState.self, from: $0) }
    let header = headerLines(state, now: Date())
    print("STATUS \(statusSymbolName(state))\(statusTitle(state))")
    print("HEADER \(header.first)")
    print("HEADER2 \(header.second)")
    for session in state?.sessions ?? [] {
        let lines = sessionLines(session)
        print("SESSION \(lines.first)")
        print("SESSION2 \(lines.second)")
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
