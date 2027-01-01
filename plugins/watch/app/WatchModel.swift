import Foundation
import SwiftUI
import UserNotifications
import WatchKit
import WidgetKit

/// How the watch reaches the profile's instance right now.
enum FWLink: Equatable {
  case phone
  case direct
  case offline
  // The phone or the instance refused (signed out, token revoked).
  case signedOut
  // No profile connected yet (Settings → Widgets & Watch on the iPhone).
  case notPaired
}

/// Where something written on the watch stands.
enum FWOutcome {
  case waiting, done, refused(String)
}

/// The watch app's state: the profile shown, its snapshot, the actions on
/// their way. Every change goes through the queue with a clientId
/// (WatchStore.swift): through the phone while it is reachable (it uses its
/// own device token), otherwise straight to
/// the instance with the watch token; "Approve" and voice notes always
/// straight. What was tapped is drawn at once and corrected by the next
/// snapshot.
@MainActor
final class FWModel: ObservableObject {
  static let shared = FWModel()

  @Published private(set) var profiles: [FWProfile] = []
  @Published private(set) var profileId: String?
  @Published private(set) var snapshot: FWSnapshot?
  @Published private(set) var updatedAt: Date?
  @Published private(set) var link: FWLink = .notPaired
  @Published private(set) var loading = false
  @Published private(set) var pending = 0
  // The last thing that went wrong, shown once.
  @Published var notice: String?
  // Why the instance refused an action (its clientId), for the screen it came from.
  @Published private var refusals: [String: String] = [:]
  // The actions the instance took (their clientIds).
  @Published private var taken: Set<String> = []

  private var observer: NSObjectProtocol?
  private var refreshing: Task<Void, Never>?
  // How many actions this watch has performed: an answer asked for before
  // the latest one does not know it yet.
  private var performed = 0
  private var flushing: Task<Void, Never>?

  init() {
    observer = NotificationCenter.default.addObserver(forName: FWConnector.changed, object: nil, queue: .main) { [weak self] _ in
      Task { @MainActor in
        self?.reload()
        await self?.refresh()
      }
    }
  }

  func start() {
    FWConnector.shared.activate()
    reload()
    let waiting = Set(profiles.flatMap { FWQueue.all($0.id).compactMap(\.audio) })
    FWVoiceFiles.cleanUp(keeping: waiting)
    Task { await refresh() }
  }

  /// Profiles and the kept snapshot, without asking anyone.
  func reload() {
    profiles = FWCache.profiles()
    profileId = FWCache.current
    guard let id = profileId else {
      snapshot = nil
      link = .notPaired
      return
    }
    snapshot = FWCache.snapshot(id)
    updatedAt = FWCache.savedAt(id)
    pending = FWQueue.count(id)
    if FWKeychain.credential(id) == nil && !FWConnector.shared.reachable { link = .notPaired }
  }

  func select(_ id: String) {
    FWCache.current = id
    reload()
    WidgetCenter.shared.reloadAllTimelines()
    Task { await refresh() }
  }

  var profile: FWProfile? { profiles.first { $0.id == profileId } }
  var canApprove: Bool { profileId.flatMap(FWKeychain.approvalSecret) != nil }

  // MARK: Snapshot

  func refresh() async {
    if let running = refreshing { return await running.value }
    let task = Task<Void, Never> {
      await self.load()
      // Before anyone who waited goes on: who refreshes then asks anew.
      self.refreshing = nil
    }
    refreshing = task
    await task.value
  }

  private func load() async {
    // Before anything that can fail or take long: a night out of reach, or
    // watchOS stopping the app while it waits, must not end the refreshes.
    // A later plan replaces this one.
    FWBackground.schedule()
    guard let id = profileId else { return }
    loading = true
    defer { loading = false }
    let known = performed
    await flush()
    let etag = FWCache.etag(id)
    var answer: FWAnswer?
    var via: FWLink = .offline
    if let reply = await FWConnector.shared.ask([
      FPWatchKey.kind: FPWatchKind.snapshot, FPWatchKey.profile: id, FPWatchKey.etag: etag ?? "",
      FPWatchKey.today: FWFormat.today(), FPWatchKey.zone: TimeZone.current.identifier,
    ]), let status = reply[FPWatchKey.status] as? Int, status != 0 {
      answer = FWAnswer(status: status, data: reply[FPWatchKey.body] as? Data, etag: reply[FPWatchKey.etag] as? String)
      via = .phone
    }
    // The phone signed out of the profile, or is not there: the watch's own token.
    if answer == nil || answer?.status == 401, let credential = FWKeychain.credential(id) {
      let own = await FWAPI.snapshot(credential, etag: etag)
      if own.status != 0 {
        answer = own
        via = .direct
      }
    }
    guard let answer, id == profileId else {
      if FWKeychain.credential(id) == nil && !FWConnector.shared.reachable { link = .notPaired } else { link = .offline }
      return
    }
    switch answer.status {
    case 200:
      guard let data = answer.data, let next = FWSnapshot.decode(data) else { return }
      // Something was tapped meanwhile: this may be from before, and would
      // bring the task back. perform() asks once more.
      guard known == performed else {
        link = via
        break
      }
      FWCache.save(data, etag: answer.etag, profile: id)
      apply(next)
      link = via
    case 304:
      FWCache.touch(id)
      updatedAt = Date()
      link = via
      // Unchanged and nothing on its way: what a refused action drew goes.
      if known == performed, pending == 0, let kept = FWCache.snapshot(id), kept != snapshot { apply(kept) }
    case 401:
      // The watch token was revoked or ended with the phone's session.
      if via == .direct {
        FWKeychain.forget(id)
        FWCache.clear(id)
        FWConnector.shared.report()
        snapshot = nil
      }
      link = .signedOut
    default:
      link = via
      notice = Self.message(answer)
    }
    WidgetCenter.shared.reloadAllTimelines()
  }

  private func apply(_ next: FWSnapshot) {
    let previous = snapshot?.focus
    snapshot = next
    updatedAt = Date()
    focusEnded(previous: previous, now: next.focus)
    FWFocusAlerts.schedule(next.focus)
  }

  private static func message(_ answer: FWAnswer) -> String {
    if let data = answer.data, let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let error = json["error"] as? String, !error.isEmpty { return error }
    return String(format: L("Flowplan answered %d"), answer.status)
  }

  // MARK: Actions

  /// Queued, drawn at once, sent now (or when there is a connection).
  /// Returns the clientId that `outcome` follows.
  @discardableResult
  func perform(_ action: FWAction, change: ((inout FWSnapshot) -> Void)? = nil) -> String? {
    guard let id = profileId else { return nil }
    FWQueue.add(action, profile: id)
    pending = FWQueue.count(id)
    performed += 1
    if let change, var current = snapshot {
      change(&current)
      snapshot = current
    }
    WKInterfaceDevice.current().play(.click)
    Task {
      await flush()
      // One that was running may have asked before this action: once more after it.
      if let running = refreshing { await running.value }
      await refresh()
    }
    return action.clientId
  }

  /// Done only once the instance said that it took it. It waits in the queue
  /// of the profile it was written for, also when another one is shown by
  /// now. In neither: the iPhone disconnected that profile meanwhile and its
  /// queue went with it (FWConnector), so it will never be sent.
  func outcome(_ clientId: String) -> FWOutcome {
    if taken.contains(clientId) { return .done }
    if let reason = refusals[clientId] { return .refused(reason) }
    let waits = profiles.map(\.id).contains { FWQueue.all($0).contains { $0.clientId == clientId } }
    return waits ? .waiting : .refused(L("Connect the watch in Flowplan on your iPhone first."))
  }

  /// `outcome` as soon as the instance has answered, at the latest after a
  /// few seconds: Siri wants an answer (WatchIntents.swift). What still
  /// waits then is sent later.
  func settled(_ clientId: String, within seconds: TimeInterval = 5) async -> FWOutcome {
    let end = Date().addingTimeInterval(seconds)
    while case .waiting = outcome(clientId), Date() < end, !Task.isCancelled {
      try? await Task.sleep(nanoseconds: 200_000_000)
    }
    return outcome(clientId)
  }

  /// Sends the queue. One send at a time; a caller that comes while one
  /// runs waits for it and sends what was queued since, so a snapshot asked
  /// for after flush() never predates an action of this watch.
  func flush() async {
    while let running = flushing { await running.value }
    // The send ends the wait itself: whoever waits for it may go on before
    // the one who started it, and would ask a finished send again and again
    // without giving the main actor back.
    let task = Task {
      await self.send()
      self.flushing = nil
    }
    flushing = task
    await task.value
  }

  private func send() async {
    guard let id = profileId else { return }
    defer { pending = FWQueue.count(id) }
    let credential = FWKeychain.credential(id)
    // Voice notes first: their audio goes up, the capture follows with its id.
    for action in FWQueue.all(id) where action.audio != nil {
      guard let credential, let name = action.audio else { break }
      let file = FWVoiceFiles.url(name)
      guard FileManager.default.fileExists(atPath: file.path) else {
        FWQueue.remove([action.clientId], profile: id)
        continue
      }
      let upload = await FWAPI.upload(credential, file: file)
      if let audioId = upload.audioId {
        var next = action
        next.fields["audioId"] = audioId
        next.audio = nil
        FWQueue.replace(next, profile: id)
        FWVoiceFiles.remove(name)
      } else if Self.isFinal(upload.status) {
        FWQueue.remove([action.clientId], profile: id)
        FWVoiceFiles.remove(name)
        notice = L("The voice note was not saved.")
      }
    }
    let ready = FWQueue.all(id).filter { $0.audio == nil }
    guard !ready.isEmpty else { return }
    for start in stride(from: 0, to: ready.count, by: 25) {
      let batch = Array(ready[start..<min(ready.count, start + 25)])
      let body: [String: Any] = ["today": FWFormat.today(), "zone": TimeZone.current.identifier, "actions": batch.map(\.json)]
      guard let data = try? JSONSerialization.data(withJSONObject: body) else { continue }
      var answer: FWAnswer?
      if !batch.contains(where: \.direct), let reply = await FWConnector.shared.ask([FPWatchKey.kind: FPWatchKind.actions, FPWatchKey.profile: id, FPWatchKey.body: data]),
         let status = reply[FPWatchKey.status] as? Int, status != 0, status != 401 {
        answer = FWAnswer(status: status, data: reply[FPWatchKey.body] as? Data)
      }
      if answer == nil, let credential {
        answer = await FWAPI.actions(credential, body: data)
      }
      guard let answer, answer.status == 200, let json = answer.data.flatMap({ try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any],
            let results = json["results"] as? [[String: Any]] else {
        // 400: the batch cannot be read – it would never be; the rest waits.
        if let answer, answer.status == 400 {
          for action in batch { refusals[action.clientId] = Self.message(answer) }
          FWQueue.remove(Set(batch.map(\.clientId)), profile: id)
        }
        continue
      }
      var settled = Set<String>()
      var failed = false
      for result in results {
        guard let clientId = result["clientId"] as? String else { continue }
        let ok = (result["ok"] as? Bool) == true
        let status = (result["status"] as? Int) ?? (ok ? 200 : 0)
        if ok { taken.insert(clientId) }
        if ok || Self.isFinal(status) { settled.insert(clientId) }
        if !ok {
          failed = true
          let error = (result["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
          if let error { notice = error }
          if Self.isFinal(status) { refusals[clientId] = error ?? String(format: L("Flowplan answered %d"), status) }
        }
      }
      FWQueue.remove(settled, profile: id)
      WKInterfaceDevice.current().play(failed ? .failure : .success)
    }
  }

  /// A refusal that a retry would not change (not offline, busy or limited).
  private static func isFinal(_ status: Int) -> Bool {
    (400..<500).contains(status) && status != 408 && status != 423 && status != 429
  }

  // MARK: What the screens do
  // Those Siri has too return the action's clientId, for its answer
  // (WatchIntents.swift).

  @discardableResult
  func done(_ task: FWTask) -> String? {
    return perform(.make("task.done", ["task": task.id])) { snapshot in
      snapshot.tasks?.items?.removeAll { $0.id == task.id }
      let overdue = snapshot.tasks?.overdue ?? 1, dueToday = snapshot.tasks?.dueToday ?? 1
      if task.group == "overdue" { snapshot.tasks?.overdue = max(0, overdue - 1) }
      if task.group == "today" { snapshot.tasks?.dueToday = max(0, dueToday - 1) }
    }
  }

  /// "tomorrow", "nextWeek" or a day.
  func postpone(_ task: FWTask, until: String) {
    perform(.make("task.postpone", ["task": task.id, "until": until])) { snapshot in
      snapshot.tasks?.items?.removeAll { $0.id == task.id }
      let overdue = snapshot.tasks?.overdue ?? 1, dueToday = snapshot.tasks?.dueToday ?? 1
      if task.group == "overdue" { snapshot.tasks?.overdue = max(0, overdue - 1) }
      if task.group == "today" { snapshot.tasks?.dueToday = max(0, dueToday - 1) }
    }
  }

  /// The next task of today ticked off (Siri, Action button).
  func doneNext() -> (task: FWTask, clientId: String)? {
    guard let task = snapshot?.nextTask, task.canEdit != false, let clientId = done(task) else { return nil }
    return (task: task, clientId: clientId)
  }

  /// "inbox" or "task"; a task reads "tomorrow 3pm" and #tags.
  @discardableResult
  func capture(_ text: String, target: String) -> String? {
    let clean = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
    guard !clean.isEmpty else { return nil }
    // A task's text is read like "Add task" reads it ("tomorrow 3pm", #tag).
    return perform(.make("capture", ["text": clean, "target": target]))
  }

  func captureVoice(_ file: URL, text: String) {
    var fields: [String: Any] = ["target": "inbox"]
    let clean = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
    if !clean.isEmpty { fields["text"] = clean }
    perform(.make("capture", fields, audio: file.lastPathComponent))
  }

  @discardableResult
  func startTimer(_ recent: FWRecentTimer) -> String? {
    return perform(.make("timer.start", ["pageId": recent.pageId, "rowId": recent.rowId, "fieldId": recent.fieldId])) { snapshot in
      snapshot.timer = FWTimer(start: Date().timeIntervalSince1970 * 1000, pageId: recent.pageId, rowId: recent.rowId, fieldId: recent.fieldId, title: recent.title, database: recent.database, url: nil)
    }
  }

  @discardableResult
  func stopTimer() -> String? {
    return perform(.make("timer.stop")) { snapshot in snapshot.timer = nil }
  }

  @discardableResult
  func startFocus(minutes: Int, breakMinutes: Int = 5) -> String? {
    let now = Date().timeIntervalSince1970 * 1000
    let focus = FWFocus(phase: "focus", startedAt: now, focusEndsAt: now + Double(minutes) * 60_000, breakEndsAt: now + Double(minutes + breakMinutes) * 60_000)
    FWFocusAlerts.ask()
    let clientId = perform(.make("focus.start", ["minutes": minutes, "breakMinutes": breakMinutes])) { snapshot in snapshot.focus = focus }
    FWFocusAlerts.schedule(focus)
    return clientId
  }

  func stopFocus() {
    let previous = snapshot?.focus
    perform(.make("focus.stop")) { snapshot in snapshot.focus = FWFocus(phase: "idle") }
    focusEnded(previous: previous, now: nil)
    FWFocusAlerts.schedule(nil)
  }

  func reply(conversation: String, text: String) -> String? {
    let clean = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
    guard !clean.isEmpty else { return nil }
    return perform(.make("chat.reply", ["conversation": conversation, "text": clean])) { snapshot in
      guard let index = snapshot.chat?.conversations?.firstIndex(where: { $0.id == conversation }) else { return }
      snapshot.chat?.conversations?[index].messages?.append(FWMessage(id: UUID().uuidString, author: nil, text: clean, at: Date().timeIntervalSince1970 * 1000, mine: true))
      snapshot.chat?.conversations?[index].unread = 0
    }
  }

  func reply(mention: FWMention, text: String) {
    let clean = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
    guard !clean.isEmpty else { return }
    perform(.make("mention.reply", ["notification": mention.id, "text": clean])) { snapshot in
      snapshot.mentions?.items?.removeAll { $0.id == mention.id }
    }
  }

  func read(mention: FWMention) {
    perform(.make("mention.read", ["notification": mention.id])) { snapshot in
      snapshot.mentions?.items?.removeAll { $0.id == mention.id }
      let unread = snapshot.mentions?.unread ?? 1
      snapshot.mentions?.unread = max(0, unread - 1)
    }
  }

  /// false: approving needs the iPhone (no key on this watch).
  @discardableResult
  func answer(_ approval: FWApproval, approve: Bool) -> Bool {
    var fields: [String: Any] = ["id": approval.id, "approve": approve]
    if approve {
      guard let id = profileId, let secret = FWKeychain.approvalSecret(id) else { return false }
      fields["confirmation"] = secret
    }
    perform(.make("approval.answer", fields)) { snapshot in snapshot.approvals?.removeAll { $0.id == approval.id } }
    return true
  }

  func journal(mood: Int?, text: String) {
    guard let journal = snapshot?.journal else { return }
    var fields: [String: Any] = [:]
    if let id = journal.id { fields["journalId"] = id }
    if let mood { fields["mood"] = mood }
    let clean = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
    if !clean.isEmpty { fields["text"] = clean }
    if let question = journal.question?.id { fields["questionId"] = question }
    guard fields["mood"] != nil || fields["text"] != nil else { return }
    perform(.make("journal.answer", fields)) { snapshot in
      snapshot.journal?.written = true
      if let mood { snapshot.journal?.mood = mood }
    }
  }

  func tick(habits: FWHabits, habit: FWHabit) {
    let done = !(habit.done ?? false)
    perform(.make("habit.tick", ["pageId": habits.pageId, "fieldId": habit.fieldId, "done": done])) { snapshot in
      guard let list = snapshot.habits?.firstIndex(where: { $0.pageId == habits.pageId }),
            let item = snapshot.habits?[list].items?.firstIndex(where: { $0.fieldId == habit.fieldId }) else { return }
      snapshot.habits?[list].items?[item].done = done
      let count = snapshot.habits?[list].done ?? 0
      snapshot.habits?[list].done = max(0, count + (done ? 1 : -1))
    }
  }

  /// A quick action: a new value, or for numbers a step (delta).
  func set(_ quick: FWQuick, value: FWValue? = nil, delta: Double? = nil) {
    var fields: [String: Any] = ["pinId": quick.pinId, "rowId": quick.rowId]
    if let delta { fields["delta"] = delta } else { fields["value"] = (value ?? .null).json }
    perform(.make("quick.set", fields)) { snapshot in
      guard let index = snapshot.quick?.firstIndex(where: { $0.id == quick.id }) else { return }
      if let delta, case .number(let current) = snapshot.quick?[index].value ?? .number(0) {
        snapshot.quick?[index].value = .number(current + delta)
      } else if let delta {
        snapshot.quick?[index].value = .number(delta)
      } else {
        snapshot.quick?[index].value = value ?? .null
      }
    }
  }

  /// Signs the watch out of the shown profile (the phone can connect it again).
  func signOut() async {
    guard let id = profileId else { return }
    if let credential = FWKeychain.credential(id) { await FWAPI.signOut(credential) }
    FWKeychain.forget(id)
    FWCache.clear(id)
    FWQueue.clear(id)
    FWConnector.shared.report()
    reload()
    WidgetCenter.shared.reloadAllTimelines()
  }

  // MARK: Focus → Apple Health

  /// A focus phase that ended (stopped, turned into the break, or over) is
  /// written as Mindful Minutes when the person switched that on.
  private func focusEnded(previous: FWFocus?, now current: FWFocus?) {
    guard let previous, previous.phase == "focus", let started = previous.startedAt else { return }
    let start = Date(timeIntervalSince1970: started / 1000)
    let planned = previous.focusEndsAt.map { Date(timeIntervalSince1970: $0 / 1000) } ?? Date()
    let same = current?.startedAt == previous.startedAt && current?.phase == "focus"
    if same && planned > Date() { return }
    FWHealth.record(start: start, end: min(planned, Date()))
  }
}

/// The wrist taps when a focus phase or its break is over (a local
/// notification at its end; a running timer on the instance stays the
/// instance's).
enum FWFocusAlerts {
  private static let ids = ["flowplan.focus.end", "flowplan.focus.break"]

  static func ask() {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
  }

  static func schedule(_ focus: FWFocus?) {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: ids)
    guard let focus, focus.active else { return }
    let now = Date()
    var plan: [(String, Date, String)] = []
    if focus.phase == "focus", let end = focus.focusEndsAt.map({ Date(timeIntervalSince1970: $0 / 1000) }), end > now {
      plan.append((ids[0], end, L("Focus done. Time for a break.")))
    }
    if let end = focus.breakEndsAt.map({ Date(timeIntervalSince1970: $0 / 1000) }), end > now, (focus.breakEndsAt ?? 0) > (focus.focusEndsAt ?? 0) {
      plan.append((ids[1], end, L("Break over.")))
    }
    for (id, date, text) in plan {
      let content = UNMutableNotificationContent()
      content.title = L("Focus")
      content.body = text
      content.sound = .default
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, date.timeIntervalSinceNow), repeats: false)
      center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
    }
  }
}

/// The snapshot is asked for again in the background about every 15
/// minutes (watchOS decides), so complications stay current.
enum FWBackground {
  static let task = "flowplan.snapshot"

  static func schedule() {
    // The userInfo names the task the scene's .backgroundTask(.appRefresh) runs.
    WKApplication.shared().scheduleBackgroundRefresh(withPreferredDate: Date(timeIntervalSinceNow: 15 * 60), userInfo: task as NSString) { _ in }
  }
}
