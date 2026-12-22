import Foundation

// The room buttons (displays.md §4): book now, check in, extend, end. The
// screen changes only with the server's answer; a conflict shows the state
// that came with it. One press at a time: a second quick press while the
// first is on its way does nothing.

extension DisplayModel {
    /// How long the room view stays after a press on the playlist.
    public static let roomAskedFor: TimeInterval = 60

    public func book(minutes: Int) { press(.book, RoomActionBody(minutes: minutes)) }
    public func checkIn(_ booking: Booking) { press(.checkin, RoomActionBody(booking: booking.id)) }
    public func extend(_ booking: Booking, minutes: Int) { press(.extend, RoomActionBody(booking: booking.id, minutes: minutes)) }
    public func end(_ booking: Booking) { press(.end, RoomActionBody(booking: booking.id)) }

    /// True while a press is on its way.
    public var isPressing: Bool { roomPress != nil }

    /// The sentence after the last press, while it is shown.
    public func notice(at local: Date? = nil) -> RoomNotice? {
        guard let roomNotice, let until = roomNoticeUntil, until > (local ?? now()) else { return nil }
        return roomNotice
    }

    /// A press with a new Idempotency-Key. Returns the press, or nil when
    /// another one is still on its way.
    @discardableResult
    public func press(_ action: RoomAction, _ body: RoomActionBody) -> RoomPress? {
        guard roomPress == nil, phase == .display, api != nil else { return nil }
        let press = RoomPress(action: action, body: body)
        roomPress = press
        roomNotice = nil
        roomNoticeUntil = nil
        touchRoom()
        Task { await self.send(press) }
        return press
    }

    /// Sends a press until it has an answer; after a network failure again
    /// with the same key, so that it counts once.
    func send(_ press: RoomPress) async {
        var attempt = 0
        while true {
            guard let api, phase == .display else { return finish(press, nil) }
            do {
                let answer = try await api.room(press.action, press.body, key: press.key)
                if let fresh = answer.state {
                    apply(fresh, etag: nil)
                } else {
                    trigger.fire()
                }
                return finish(press, nil)
            } catch let error as APIError {
                log.error("room \(press.action.rawValue, privacy: .public): \(error.code, privacy: .public)")
                if case .conflict(_, let fresh) = error { apply(fresh, etag: nil) }
                switch RoomRetry.decide(error, attempt: attempt) {
                case .retry(let after):
                    attempt += 1
                    do { try await sleep(after) } catch { return finish(press, nil) }
                case .stop(let notice):
                    // The press may have happened after all: read the state.
                    if notice != .conflict { trigger.fire() }
                    return finish(press, notice)
                case .unpaired:
                    finish(press, nil)
                    return lostPairing()
                }
            } catch {
                return finish(press, nil)
            }
        }
    }

    private func finish(_ press: RoomPress, _ notice: RoomNotice?) {
        guard roomPress == press else { return }
        roomPress = nil
        roomNotice = notice
        roomNoticeUntil = notice.map { _ in now().addingTimeInterval(RoomNotice.shownFor) }
        touchRoom()
    }

    // MARK: The room view on demand

    /// A press on the playlist of a room display: the room view comes for a
    /// minute, so that the room can be booked.
    public func askRoom() {
        roomAskedUntil = now().addingTimeInterval(Self.roomAskedFor)
    }

    /// Every press in the room view keeps it a minute longer.
    public func touchRoom() {
        if roomAskedUntil != nil { askRoom() }
    }

    /// "Back" in the room view that was asked for: the playlist again.
    public func leaveRoom() {
        roomAskedUntil = nil
    }

    public func roomAsked(at local: Date? = nil) -> Bool {
        guard let roomAskedUntil else { return false }
        return roomAskedUntil > (local ?? now())
    }
}

// MARK: - Joining from a covered screen (§3)

extension DisplayModel {
    /// The booking whose call can be joined while a presentation or a
    /// laptop's screen covers the room, whether the corner shows it now or not.
    public func joinOfferBooking(at local: Date? = nil) -> Booking? {
        guard let state, let screen = screen(at: local) else { return nil }
        return JoinOffer.booking(state, screen: screen, now: serverNow(local), callIdle: !call.isActive)
    }

    /// The booking the corner offers to join now (20 seconds after the
    /// offer came or after the last press), or nil.
    public func joinOffer(at local: Date? = nil) -> Booking? {
        guard JoinOffer.visible(since: joinOfferSince, now: local ?? now()) else { return nil }
        return joinOfferBooking(at: local)
    }

    /// The offer came, or a press on the covered screen: 20 seconds more.
    public func showJoinOffer() {
        joinOfferSince = now()
    }

    /// "Join" in the corner: the lobby, over the presentation or the screen.
    public func joinFromOffer(at local: Date? = nil) {
        guard let booking = joinOffer(at: local) ?? joinOfferBooking(at: local) else { return }
        joinOfferSince = nil
        call.openLobby(booking: booking)
    }
}

// MARK: - Sharing a laptop screen (§8)

extension DisplayModel {
    /// The remote ends a laptop's screen sharing. The screen changes with
    /// the next state.
    public func stopShare() {
        guard let api, phase == .display else { return }
        Task {
            do {
                try await api.stopShare()
            } catch let error as APIError {
                log.error("share stop: \(error.code, privacy: .public)")
                if error == .unauthorized { return self.lostPairing() }
            } catch {}
            self.trigger.fire()
        }
    }
}
