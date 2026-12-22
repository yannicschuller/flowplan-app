import FlowplanCore
import SwiftUI

/// First start: the address of the server, filled in with app.flowplan.org.
/// tvOS offers the iPhone's keyboard by itself for the text field.
struct SetupView: View {
    let model: DisplayModel
    @State private var address: String
    let problem: ServerAddress.Problem?
    @FocusState private var focus: Field?

    enum Field { case address, next }

    init(model: DisplayModel, address: String, problem: ServerAddress.Problem?) {
        self.model = model
        _address = State(initialValue: address)
        self.problem = problem
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 36) {
            Logo()
            Text(L("Flowplan on Apple TV"))
                .font(TV.title)
            Text(L("Connect this Apple TV to your Flowplan server. It then shows rooms, dashboards and announcements."))
                .font(TV.body)
                .secondary()
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 16) {
                Text(L("Server address"))
                    .font(TV.small)
                    .secondary()
                TextField(L("Server address"), text: $address)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .focused($focus, equals: .address)
                    .onSubmit { model.submit(address: address) }
                    .accessibilityLabel(L("Server address"))
                    .accessibilityHint(L("You can also type with your iPhone."))
                if let problem {
                    Label(text(for: problem), systemImage: "exclamationmark.circle")
                        .font(TV.small)
                        .foregroundStyle(.orange)
                        .accessibilityElement(children: .combine)
                }
                Text(L("You can also type with your iPhone."))
                    .font(TV.small)
                    .secondary()
            }
            .frame(maxWidth: 1100, alignment: .leading)
            Button(L("Continue")) { model.submit(address: address) }
                .focused($focus, equals: .next)
                .accessibilityHint(L("Asks the server for a pairing code."))
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .defaultFocus($focus, .next)
        .onExitCommand(perform: model.server == nil ? nil : { model.newCode() })
    }

    private func text(for problem: ServerAddress.Problem) -> String {
        switch problem {
        case .empty: L("Enter the address of your Flowplan server.")
        case .invalid: L("This is not a valid address.")
        case .needsHTTPS: model.allowLocalHTTP ? L("Without HTTPS only an address in the local network works.") : L("The address needs HTTPS.")
        }
    }
}

struct Logo: View {
    var size: CGFloat = 96

    var body: some View {
        HStack(spacing: size * 0.3) {
            Image(systemName: "square.stack.3d.up.fill")
                .font(.system(size: size * 0.55, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .background(LinearGradient(colors: [TV.brand, Color(red: 0x6A / 255, green: 0x3F / 255, blue: 0xE0 / 255)], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: size * 0.28))
            Text("Flowplan")
                .font(.system(size: size * 0.5, weight: .semibold))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Flowplan")
    }
}
