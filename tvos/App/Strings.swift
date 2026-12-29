import Foundation
import Observation

/// The app's texts, keyed by the English text (tvos/locales). Before pairing
/// in the Apple TV's language, afterwards in the language the server names
/// for this display (`state.lang`), so a room speaks the language of its
/// house.
@MainActor
enum Strings {
    /// Server language → folder of the app's texts.
    private static let folders = ["de": "de", "en": "en", "es": "es", "fr": "fr", "hi": "hi", "pl": "pl", "pt": "pt-PT", "pt-br": "pt-BR", "ru": "ru", "zh": "zh-Hans", "zh-hans": "zh-Hans", "zh-hant": "zh-Hant", "zh-tw": "zh-Hant"]

    /// Observed, so every view with a text is drawn again when the language
    /// changes, also one whose own values stay the same.
    @Observable @MainActor
    final class Language {
        fileprivate(set) var bundle = Bundle.main
        fileprivate(set) var locale = Locale.current
    }

    private static let language = Language()
    static var bundle: Bundle { language.bundle }
    static var locale: Locale { language.locale }

    /// The contract's language code of the Apple TV's own language.
    nonisolated static var deviceLanguage: String {
        let preferred = Bundle.main.preferredLocalizations.first ?? "en"
        switch preferred {
        case "pt-PT": return "pt"
        case "zh-Hans": return "zh"
        default: return preferred
        }
    }

    /// nil: the Apple TV's language.
    static func use(_ code: String?) {
        guard let code, let folder = folders[code.lowercased()] ?? folders[String(code.lowercased().prefix(2))],
              let path = Bundle.main.path(forResource: folder, ofType: "lproj"), let bundle = Bundle(path: path)
        else {
            language.bundle = .main
            language.locale = .current
            return
        }
        language.bundle = bundle
        language.locale = Locale(identifier: folder)
    }
}

@MainActor
func L(_ key: String, _ arguments: CVarArg...) -> String {
    let text = Strings.bundle.localizedString(forKey: key, value: key, table: nil)
    return arguments.isEmpty ? text : String(format: text, locale: Strings.locale, arguments: arguments)
}
