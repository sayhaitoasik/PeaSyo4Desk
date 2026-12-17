#pragma once

#include "native/coop-session/seat_port.hpp"
#include "libchiaking/detail/play/session_events.hpp"

#include <atomic>
#include <memory>
#include <mutex>
#include <utility>

namespace peasyo_coop {

/*
 * V11.3: Own the session returned by libchiaking::play::Play.
 *
 * The Play factory, media sink and PS4 authentication are
 * intentionally outside this class.
 *
 * The owner must outlive all callbacks.
 * shutdown() must run on a control thread, never a callback.
 * Session attachment and shutdown must be serialized by caller.
 */
class SessionOwner {
 public:
  using Session = libchiaking::play::Session;
  using SessionState = libchiaking::play::SessionState;
  using Seat = libchiaking::controllers::SeatNumber;

  class Events final : public libchiaking::play::SessionEvents {
   public:
    explicit Events(SessionOwner& owner) : owner_(owner) {}

    void on_state(SessionState state) override {
      owner_.phase_.store(state);

      // Added seats do not survive stream reconnection.
      if (state == SessionState::connecting ||
          state == SessionState::leaving ||
          state == SessionState::ended) {
        if (auto port = owner_.port_snapshot()) port->reset_p2();
      }
    }

    void on_ended(
        const libchiaking::play::Outcome&) override {
      owner_.phase_.store(SessionState::ended);
      if (auto port = owner_.port_snapshot()) port->reset_p2();

      // Never destroy Session here. This is its own thread.
    }

    void on_seat_joined(
        Seat seat,
        libchiaking::controllers::SeatLight) override {
      if (seat.index() != 1) return;
      ++owner_.joined_events_;
      if (auto port = owner_.port_snapshot()) {
        port->on_seat_joined(1);
      }
    }

    void on_seat_left(Seat seat) override {
      if (seat.index() != 1) return;
      ++owner_.left_events_;
      if (auto port = owner_.port_snapshot()) {
        port->on_seat_left(1);
      }
    }

    void on_seat_refused(
        const libchiaking::play::SeatRefusal& refusal) override {
      const auto seat = refusal.seat();
      if (!seat || seat->index() != 1) return;

      ++owner_.refused_events_;
      if (auto port = owner_.port_snapshot()) {
        port->on_seat_refused(1);
      }
    }

   private:
    SessionOwner& owner_;
  };

  SessionOwner() : events_(*this) {}

  SessionOwner(const SessionOwner&) = delete;
  SessionOwner& operator=(const SessionOwner&) = delete;

  ~SessionOwner() {
    shutdown();
  }

  Events& events() noexcept {
    return events_;
  }

  /*
   * Called after Play successfully creates a session.
   * The returned shared_ptr keeps it alive.
   *
   * Play::start_on_console() must receive events() as
   * its SessionEvents argument.
   */
  auto port_snapshot() const -> std::shared_ptr<SeatPort> {
    std::lock_guard<std::mutex> lock(mutex_);
    return port_;
  }

  bool adopt(std::shared_ptr<Session> session) {
    if (!session) return false;

    std::lock_guard<std::mutex> lock(mutex_);
    if (session_) return false;

    auto port = std::make_shared<SeatPort>(session);
    phase_.store(session->state());
    port_ = std::move(port);
    session_ = std::move(session);
    return true;
  }

  bool attached() const noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    return static_cast<bool>(session_);
  }

  SessionState phase() const noexcept {
    return phase_.load();
  }

  bool request_p2() {
    if (phase() != SessionState::playing) return false;
    auto port = port_snapshot();
    return port && port->request_p2();
  }

  bool remove_p2() {
    auto port = port_snapshot();
    return port && port->remove_p2();
  }

  bool send(unsigned seat, const NativeState& input) {
    if (phase() != SessionState::playing) return false;
    auto port = port_snapshot();
    return port && port->send(seat, input);
  }

  bool p2_joined() const noexcept {
    auto port = port_snapshot();
    return port && port->p2_joined();
  }

  unsigned joined_events() const noexcept {
    return joined_events_.load();
  }

  unsigned left_events() const noexcept {
    return left_events_.load();
  }

  unsigned refused_events() const noexcept {
    return refused_events_.load();
  }

  // The caller must serialize shutdown with start/adopt.
  // Never run shutdown from a session callback.
  void shutdown() {
    std::shared_ptr<Session> session;

    {
      std::lock_guard<std::mutex> lock(mutex_);
      session = session_;
    }

    if (!session) return;

    static_cast<void>(
        session->leave(libchiaking::play::Leave::disconnect));

    // Do not hold the mutex while waiting for callbacks.
    static_cast<void>(session->wait_until_ended());

    {
      std::lock_guard<std::mutex> lock(mutex_);
      port_.reset();
      session_.reset();
      phase_.store(SessionState::ended);
    }
  }

 private:
  // Declare event receiver first so it is destroyed last.
  Events events_;
  mutable std::mutex mutex_;
  std::shared_ptr<Session> session_;
  std::shared_ptr<SeatPort> port_;

  std::atomic<SessionState> phase_{
      SessionState::connecting
  };

  std::atomic<unsigned> joined_events_{0};
  std::atomic<unsigned> left_events_{0};
  std::atomic<unsigned> refused_events_{0};
};

}  // namespace peasyo_coop
