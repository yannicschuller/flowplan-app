import Foundation
import HealthKit

// Focus sessions as Mindful Minutes in Apple Health (flowplan#1471): off
// until the person switches it on in the watch's settings; then only
// writing is asked for (never reading), and each focus phase that ended is
// written once, from its start to its end (or to when it was stopped).
enum FWHealth {
  private static let onKey = "flowplan.watch.health"
  private static let writtenKey = "flowplan.watch.health.written"
  private static let store = HKHealthStore()

  static var available: Bool { HKHealthStore.isHealthDataAvailable() }

  static var enabled: Bool {
    get { UserDefaults.standard.bool(forKey: onKey) }
    set { UserDefaults.standard.set(newValue, forKey: onKey) }
  }

  private static var mindful: HKCategoryType { HKCategoryType(.mindfulSession) }

  /// Switched on: asks for writing Mindful Minutes. false: Health refused or
  /// is not there; the switch stays off.
  static func switchOn() async -> Bool {
    guard available else { return false }
    do {
      try await store.requestAuthorization(toShare: [mindful], read: [])
    } catch {
      return false
    }
    let allowed = store.authorizationStatus(for: mindful) == .sharingAuthorized
    enabled = allowed
    return allowed
  }

  static func switchOff() {
    enabled = false
  }

  /// A focus phase from `start` that ended at `end`; written once per start.
  static func record(start: Date, end: Date) {
    guard enabled, available, store.authorizationStatus(for: mindful) == .sharingAuthorized else { return }
    let seconds = end.timeIntervalSince(start)
    // Less than a minute, or a clock that went wrong: nothing.
    guard seconds >= 60, seconds <= 4 * 3600 else { return }
    let mark = start.timeIntervalSince1970
    let written = (UserDefaults.standard.array(forKey: writtenKey) as? [Double]) ?? []
    guard !written.contains(mark) else { return }
    UserDefaults.standard.set(Array((written + [mark]).suffix(50)), forKey: writtenKey)
    let sample = HKCategorySample(type: mindful, value: HKCategoryValue.notApplicable.rawValue, start: start, end: end, metadata: [HKMetadataKeyWasUserEntered: false])
    store.save(sample) { _, _ in }
  }
}
