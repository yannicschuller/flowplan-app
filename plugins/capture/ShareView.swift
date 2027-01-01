import SwiftUI
import UIKit

/// The share sheet's state: what arrived, where it goes, saving.
@MainActor
final class FPSShareModel: ObservableObject {
  enum Phase: Equatable {
    case loading
    case signedOut
    case ready
    case saving
    case saved
  }

  @Published var phase: Phase = .loading
  @Published var title = ""
  @Published var text = ""
  @Published var link = ""
  @Published var files: [FPSFile] = []
  @Published var targets: [FPSTarget] = []
  @Published var target: FPSTarget?
  // The instance did not say where to: nothing can be saved until it does.
  @Published var targetsFailed = false
  @Published var loadingTargets = false
  // Below the form: VoiceOver says them as they appear.
  @Published var message = "" { didSet { announce(message) } }
  @Published var notice = "" { didSet { announce(notice) } }
  // How much of the files is out while saving, from 0 to 1.
  @Published var sent: Double?
  private var maxFiles = 10
  private var maxUploadMb: Double = 25
  private let session: FPSSession?
  private let done: @MainActor (Bool) -> Void
  private var folder: URL?
  // The share's Idempotency-Key, kept while the same content is saved again
  // after a failure (the first attempt may have arrived after all).
  private var saveKey: (fingerprint: String, key: String)?

  init(session: FPSSession?, done: @escaping @MainActor (Bool) -> Void) {
    self.session = session
    self.done = done
    if let lang = session?.lang, ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"].contains(lang) {
      FPSStrings.lang = lang
    }
  }

  func start(_ items: [NSExtensionItem]) async {
    guard let session = session, session.token != nil else {
      message = FPSStrings.t("signIn")
      phase = .signedOut
      return
    }
    let content: FPSContent = await FPSLoader.content(of: items)
    title = content.title
    text = content.text
    link = content.link
    files = content.files
    folder = content.folder
    if content.skipped > 0 { notice = FPSStrings.t("skipped") }
    await loadTargets()
  }

  /// Where to, as the sheet opens; without an answer again with "Try again".
  /// What was typed meanwhile stays.
  func loadTargets() async {
    guard let session = session, !loadingTargets else { return }
    loadingTargets = true
    message = ""
    defer { loadingTargets = false }
    do {
      let answer: FPSTargets = try await FPSAPI.targets(session: session)
      // Spaces take files only (a page per file).
      var found: [FPSTarget] = files.isEmpty ? answer.targets.filter { $0.kind != "space" } : answer.targets
      // Chat conversations (flowplan#955), with the share token.
      found += await FPSAPI.conversations(session: session)
      targets = found
      maxFiles = answer.maxFiles
      maxUploadMb = answer.maxUploadMb
      // The last target of this profile, else the inbox, else the first.
      let last: String? = FPSShared.defaults?.string(forKey: "flowplan.share.lastTarget." + session.profile)
      let remembered: FPSTarget? = targets.first { last != nil && ($0.inbox ? "inbox" : $0.id) == last }
      target = remembered ?? targets.first
      if text.isEmpty && link.isEmpty && files.isEmpty {
        message = FPSStrings.t("nothing")
      } else if targets.isEmpty {
        message = FPSStrings.t("noTargets")
      }
      targetsFailed = false
      phase = .ready
    } catch {
      show(error)
      if case FPSError.signedOut = error {
        phase = .signedOut
      } else {
        targetsFailed = true
        phase = .ready
      }
    }
  }

  var canSave: Bool {
    guard phase == .ready, let target = target else { return false }
    if target.kind == "space" { return !files.isEmpty }
    let hasText: Bool = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    let hasTitle: Bool = !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    return !files.isEmpty || !link.isEmpty || hasText || hasTitle
  }

  func save() async {
    guard let session = session, let target = target, canSave else { return }
    if files.count > maxFiles {
      message = FPSStrings.t("tooMany", ["count": String(maxFiles)])
      return
    }
    let maxBytes = Int(maxUploadMb * 1024 * 1024)
    if let large = files.first(where: { $0.size > maxBytes }) {
      message = FPSStrings.t("tooLarge", ["name": large.name, "mb": String(Int(maxUploadMb))])
      return
    }
    phase = .saving
    message = ""
    let cleanTitle: String = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanText: String = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let fileList: String = files.map { $0.name + ":" + String($0.size) }.joined(separator: "|")
    let fingerprint: String = [target.inbox ? "inbox" : target.id, cleanTitle, cleanText, link, fileList].joined(separator: "\n")
    let key: String
    if let previous = saveKey, previous.fingerprint == fingerprint {
      key = previous.key
    } else {
      key = UUID().uuidString
    }
    saveKey = (fingerprint: fingerprint, key: key)
    sent = nil
    let progress = FPSUploadProgress { part in
      Task { @MainActor [weak self] in self?.sent = part }
    }
    do {
      try await FPSAPI.save(session: session, target: target, title: cleanTitle, text: cleanText, link: link, files: files, key: key, progress: files.isEmpty ? nil : progress)
      phase = .saved
      UINotificationFeedbackGenerator().notificationOccurred(.success)
      announce(savedText)
      // The sheet stays until VoiceOver has said it.
      try? await Task.sleep(nanoseconds: UIAccessibility.isVoiceOverRunning ? 3_000_000_000 : 900_000_000)
      finish(true)
    } catch {
      phase = .ready
      UINotificationFeedbackGenerator().notificationOccurred(.error)
      show(error)
    }
  }

  func cancel() {
    finish(false)
  }

  private func finish(_ saved: Bool) {
    if let folder = folder { try? FileManager.default.removeItem(at: folder) }
    done(saved)
  }

  var savedText: String { FPSStrings.t("saved", ["target": target?.label ?? ""]) }

  /// Queued: what VoiceOver is reading comes first.
  private func announce(_ text: String) {
    guard !text.isEmpty else { return }
    UIAccessibility.post(notification: .announcement, argument: NSAttributedString(string: text, attributes: [.accessibilitySpeechQueueAnnouncement: true]))
  }

  private func show(_ error: Error) {
    switch error {
    case FPSError.signedOut:
      message = FPSStrings.t("signIn")
    case FPSError.offline:
      message = FPSStrings.t("failed", ["error": FPSStrings.t("offline")])
    case FPSError.server(let text):
      message = FPSStrings.t("failed", ["error": text])
    default:
      message = FPSStrings.t("failed", ["error": error.localizedDescription])
    }
  }
}

/// A compact sheet: title, text, link and files at the top, the target
/// below (a searchable list), Save in the corner.
struct FPSShareView: View {
  private enum Field { case title, text }

  @ObservedObject var model: FPSShareModel
  @FocusState private var field: Field?

  var body: some View {
    NavigationStack {
      content
        .navigationTitle(FPSStrings.t("heading"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(FPSStrings.t("cancel")) { model.cancel() }
          }
          ToolbarItem(placement: .confirmationAction) {
            if model.phase == .saving {
              ProgressView()
            } else if model.phase == .ready {
              Button(FPSStrings.t("save")) {
                Task { await model.save() }
              }
              .fontWeight(.semibold)
              .disabled(!model.canSave)
            }
          }
        }
    }
  }

  @ViewBuilder
  private var content: some View {
    switch model.phase {
    case .loading:
      VStack(spacing: 12) {
        ProgressView()
        Text(FPSStrings.t("loading")).foregroundStyle(.secondary)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    case .signedOut:
      VStack(spacing: 16) {
        Image(systemName: "person.crop.circle.badge.exclamationmark")
          .font(.system(size: 44))
          .foregroundStyle(.secondary)
        Text(FPSStrings.t("signIn"))
          .multilineTextAlignment(.center)
        Button(FPSStrings.t("close")) { model.cancel() }
          .buttonStyle(.borderedProminent)
      }
      .padding(24)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    case .saved:
      VStack(spacing: 12) {
        Image(systemName: "checkmark.circle.fill")
          .font(.system(size: 48))
          .foregroundStyle(.green)
        Text(model.savedText)
          .multilineTextAlignment(.center)
      }
      .padding(24)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    case .ready, .saving:
      form
    }
  }

  private var form: some View {
    Form {
      Section {
        TextField(FPSStrings.t("titleField"), text: $model.title)
          .focused($field, equals: .title)
        if !model.link.isEmpty {
          Label(model.link, systemImage: "link")
            .font(.callout)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        }
        TextField(FPSStrings.t("textField"), text: $model.text, axis: .vertical)
          .lineLimit(2...6)
          .focused($field, equals: .text)
        if !model.files.isEmpty {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(model.files) { file in
                FPSFileThumb(file: file)
              }
            }
            .padding(.vertical, 4)
          }
        }
      }
      Section(FPSStrings.t("target")) {
        NavigationLink {
          FPSTargetList(model: model)
        } label: {
          FPSTargetRow(target: model.target, selected: false)
        }
        .disabled(model.targets.isEmpty)
      }
      if model.phase == .saving, let sent = model.sent {
        Section { ProgressView(value: sent) }
      }
      if !formMessage.isEmpty || !model.notice.isEmpty {
        Section {
          if !formMessage.isEmpty {
            Text(formMessage).foregroundStyle(.red)
          }
          if !model.notice.isEmpty {
            Text(model.notice).foregroundStyle(.secondary)
          }
        }
        .font(.footnote)
      }
    }
    .disabled(model.phase == .saving)
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if model.targetsFailed { retryBar }
    }
  }

  /// Without the targets the bar says why, in place of the form.
  private var formMessage: String { model.targetsFailed ? "" : model.message }

  /// The targets are missing: why, and "Try again". At the sheet's lower edge,
  /// which the keyboard and its suggestions push up: in the form they were
  /// over it, with a picture between the fields and the target.
  private var retryBar: some View {
    HStack(spacing: 12) {
      Text(model.message)
        .font(.footnote)
        .foregroundStyle(.red)
        .frame(maxWidth: .infinity, alignment: .leading)
      Button {
        field = nil
        Task { await model.loadTargets() }
      } label: {
        if model.loadingTargets {
          ProgressView()
        } else {
          Text(FPSStrings.t("retry")).fontWeight(.semibold)
        }
      }
      .frame(minWidth: 44, minHeight: 44)
      .layoutPriority(1)
      .disabled(model.loadingTargets)
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 4)
    .background(.bar)
  }
}

struct FPSTargetRow: View {
  let target: FPSTarget?
  let selected: Bool

  var body: some View {
    HStack {
      VStack(alignment: .leading, spacing: 2) {
        Text(target?.label ?? "–")
          .foregroundStyle(.primary)
          .lineLimit(1)
        if let target = target {
          Text(target.detail)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      }
      Spacer()
      if selected {
        Image(systemName: "checkmark").foregroundStyle(.tint)
      }
    }
  }
}

struct FPSFileThumb: View {
  let file: FPSFile

  var body: some View {
    VStack(spacing: 4) {
      thumb
        .frame(width: 64, height: 64)
        .clipShape(RoundedRectangle(cornerRadius: 8))
      Text(file.name)
        .font(.caption2)
        .lineLimit(1)
        .frame(width: 64)
    }
  }

  @ViewBuilder
  private var thumb: some View {
    if let preview = file.preview {
      Image(uiImage: preview)
        .resizable()
        .scaledToFill()
    } else {
      Image(systemName: "doc.richtext")
        .font(.title)
        .foregroundStyle(.secondary)
        .frame(width: 64, height: 64)
        .background(Color(uiColor: .secondarySystemBackground))
    }
  }
}

struct FPSTargetList: View {
  @ObservedObject var model: FPSShareModel
  @Environment(\.dismiss) private var dismiss
  @State private var query = ""

  private var shown: [FPSTarget] {
    let q: String = query.trimmingCharacters(in: .whitespaces).lowercased()
    if q.isEmpty { return model.targets }
    return model.targets.filter { target in
      target.name.lowercased().contains(q) || target.place.lowercased().contains(q)
    }
  }

  var body: some View {
    List {
      ForEach(shown) { target in
        Button {
          model.target = target
          dismiss()
        } label: {
          FPSTargetRow(target: target, selected: model.target == target)
        }
      }
      if shown.isEmpty {
        Text(FPSStrings.t("nothingFound")).foregroundStyle(.secondary)
      }
    }
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: FPSStrings.t("search"))
    .navigationTitle(FPSStrings.t("target"))
  }
}
