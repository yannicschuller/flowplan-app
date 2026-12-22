import Foundation

/// The app's texts, keyed by the English text (tvos/locales). Before pairing
/// in the Apple TV's language, afterwards in the language the server names
/// for this display (`state.lang`), so a room speaks the language of its
/// house.
@MainActor
enum Strings {
    /// Server language → folder of the app's texts.
    private static let folders = ["de": "de", "en": "en", "es": "es", "fr": "fr", "hi": "hi", "pl": "pl", "pt": "pt-PT", "ru": "ru", "zh": "zh-Hans", "zh-hans": "zh-Hans", "zh-hant": "zh-Hant", "zh-tw": "zh-Hant"]

    private(set) static var bundle = Bundle.main
    private(set) static var locale = Locale.current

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
    static func use(_ language: String?) {
        guard let language, let folder = folders[language.lowercased()] ?? folders[String(language.lowercased().prefix(2))],
              let path = Bundle.main.path(forResource: folder, ofType: "lproj"), let bundle = Bundle(path: path)
        else {
            self.bundle = .main
            locale = .current
            return
        }
        self.bundle = bundle
        locale = Locale(identifier: folder)
    }
}

@MainActor
func L(_ key: String, _ arguments: CVarArg...) -> String {
    let text = Strings.bundle.localizedString(forKey: key, value: key, table: nil)
    return arguments.isEmpty ? text : String(format: text, locale: Strings.locale, arguments: arguments)
}
