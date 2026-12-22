import CoreImage
import CoreImage.CIFilterBuiltins
import FlowplanCore
import SwiftUI

/// The pairing code and its QR code, or why there is none. Every state
/// tries again by itself; the buttons only make it faster or change the
/// server.
struct PairingView: View {
    let model: DisplayModel
    let screen: DisplayModel.PairingScreen

    var body: some View {
        HStack(alignment: .center, spacing: 100) {
            VStack(alignment: .leading, spacing: 32) {
                Logo(size: 80)
                content
                Spacer(minLength: 0)
                HStack(spacing: 40) { buttons }
                Text(L("Server: %@", model.server?.label ?? ""))
                    .font(TV.small)
                    .secondary()
            }
            if case .code(_, let url) = screen, let qr = QRCode.image(url) {
                Image(uiImage: qr)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 520, height: 520)
                    .padding(28)
                    .background(.white, in: RoundedRectangle(cornerRadius: 24))
                    .accessibilityLabel(L("QR code for pairing"))
            }
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    @ViewBuilder private var content: some View {
        switch screen {
        case .requesting:
            Text(L("Pair this display"))
                .font(TV.title)
            ProgressView(L("Requesting a code …"))
                .font(TV.body)
        case .code(let code, _):
            Text(L("Pair this display"))
                .font(TV.title)
            VStack(alignment: .leading, spacing: 16) {
                Text(L("Scan the QR code, or enter this code in Flowplan under Settings → Offline & devices."))
                    .font(TV.body)
                Text(L("Administrators pair displays for rooms under Settings → Instance → Displays."))
                    .font(TV.small)
                    .secondary()
            }
            .fixedSize(horizontal: false, vertical: true)
            Text(PairStart.group(code))
                .font(TV.code)
                .kerning(8)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .accessibilityLabel(L("Pairing code"))
                .accessibilityValue(code.map(String.init).joined(separator: " "))
        case .declined:
            notice(L("Pairing was declined"), L("This display was declined in Flowplan. If that was a mistake, get a new code."), icon: "hand.raised")
        case .displaysOff:
            notice(L("Displays are switched off"), L("The administration of this Flowplan server has switched displays off. This Apple TV tries again by itself."), icon: "tv.slash")
        case .serverTooOld:
            notice(L("This server is too old"), L("Displays need a newer Flowplan server. Ask the administration to update it. This Apple TV tries again by itself."), icon: "clock.arrow.circlepath")
        case .tooMany:
            notice(L("Too many attempts"), L("This Apple TV tries again in a moment."), icon: "hourglass")
        case .unreachable:
            notice(L("Server not reachable"), L("%@ does not answer. This Apple TV keeps trying.", model.server?.label ?? ""), icon: "wifi.exclamationmark")
        }
    }

    @ViewBuilder private var buttons: some View {
        switch screen {
        case .declined:
            Button(L("New code")) { model.newCode() }
        case .displaysOff, .serverTooOld, .unreachable, .tooMany:
            Button(L("Try again")) { model.newCode() }
        case .requesting, .code:
            EmptyView()
        }
        Button(L("Other address")) { model.changeServer() }
    }

    private func notice(_ title: String, _ text: String, icon: String) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            Label(title, systemImage: icon)
                .font(TV.title)
            Text(text)
                .font(TV.body)
                .secondary()
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: 1300, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

enum QRCode {
    /// Drawn on the device; small, scaled up without smoothing.
    static func image(_ text: String) -> UIImage? {
        guard !text.isEmpty else { return nil }
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)),
              let image = CIContext().createCGImage(output, from: output.extent)
        else { return nil }
        return UIImage(cgImage: image)
    }
}
