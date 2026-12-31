import SwiftUI

// Unread mentions and conversations, the last messages of each, and an
// answer by dictation, Scribble or a quick reply. Conversations of
// end-to-end encrypted spaces never reach the watch (the instance leaves
// them out).

/// The quick replies offered under every answer field.
enum FWQuickReplies {
  static var all: [String] { [L("OK"), L("Thanks!"), L("On my way"), L("I'll get back to you later."), L("Sounds good")] }
}

struct FWChatView: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    let mentions = model.snapshot?.mentions?.items ?? []
    let conversations = model.snapshot?.chat?.conversations ?? []
    List {
      if mentions.isEmpty && conversations.isEmpty {
        Text(L("No unread messages."))
          .foregroundStyle(.secondary)
      }
      if !mentions.isEmpty {
        Section(L("Mentions")) {
          ForEach(mentions) { mention in
            NavigationLink {
              FWMentionView(mention: mention)
            } label: {
              VStack(alignment: .leading, spacing: 2) {
                Text(mention.title ?? "").font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                Text(mention.text ?? "").lineLimit(3)
              }
            }
          }
        }
      }
      if !conversations.isEmpty {
        Section(L("Conversations")) {
          ForEach(conversations) { conversation in
            NavigationLink {
              FWConversationView(id: conversation.id)
            } label: {
              VStack(alignment: .leading, spacing: 2) {
                Text(conversation.title ?? "").lineLimit(1)
                Text(conversation.messages?.last?.text ?? "")
                  .font(.footnote)
                  .foregroundStyle(.secondary)
                  .lineLimit(2)
              }
              .fwBadge(conversation.unread ?? 0)
            }
          }
        }
      }
    }
    .navigationTitle(L("Chat"))
    .refreshable { await model.refresh() }
  }
}

struct FWConversationView: View {
  @EnvironmentObject private var model: FWModel
  let id: String

  var body: some View {
    let conversation = model.snapshot?.chat?.conversations?.first { $0.id == id }
    List {
      ForEach(conversation?.messages ?? []) { message in
        VStack(alignment: message.mine == true ? .trailing : .leading, spacing: 2) {
          if message.mine != true, let author = message.author {
            Text(author).font(.footnote).foregroundStyle(.secondary)
          }
          Text(message.text ?? "")
        }
        .frame(maxWidth: .infinity, alignment: message.mine == true ? .trailing : .leading)
      }
      if conversation?.canReply != false {
        FWReplyField { text in model.reply(conversation: id, text: text) }
      }
    }
    .navigationTitle(conversation?.title ?? L("Chat"))
  }
}

struct FWMentionView: View {
  @EnvironmentObject private var model: FWModel
  @Environment(\.dismiss) private var dismiss
  let mention: FWMention

  var body: some View {
    List {
      VStack(alignment: .leading, spacing: 4) {
        Text(mention.title ?? "").font(.footnote).foregroundStyle(.secondary)
        Text(mention.text ?? "")
      }
      if mention.canReply != false {
        FWReplyField { text in
          model.reply(mention: mention, text: text)
          dismiss()
          return nil
        }
      }
      Button {
        model.read(mention: mention)
        dismiss()
      } label: {
        Label(L("Mark as read"), systemImage: "envelope.open")
      }
      FWOpenOnPhone(path: mention.url)
    }
  }
}

/// An answer: the text field (dictation, Scribble, keyboard) and the quick
/// replies. `send` returns the answer's clientId.
struct FWReplyField: View {
  let send: (String) -> String?
  @State private var text = ""
  // The last answer, until the next is written.
  @State private var sent: String?

  var body: some View {
    Section(L("Reply")) {
      TextField(L("Your answer"), text: $text, axis: .vertical)
        .lineLimit(1...4)
        .onSubmit(submit)
        .onChange(of: text) { _, now in
          if !now.isEmpty { sent = nil }
        }
      if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Button(action: submit) { Label(L("Send"), systemImage: "paperplane") }
          .fwPrimaryAction()
      }
      if let sent { FWOutcomeLine(clientId: sent, done: L("Sent.")) }
      ForEach(FWQuickReplies.all, id: \.self) { reply in
        Button(reply) { sent = send(reply) }
      }
    }
  }

  private func submit() {
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    sent = send(clean)
    text = ""
  }
}
