#pragma once

#include "libchiaking/detail/play/session.hpp"

#include <atomic>
#include <cstdint>
#include <memory>
#include <utility>

namespace peasyo_coop {

struct NativeState {
  std::uint32_t buttons{};
  std::uint8_t l2{}, r2{};
  std::int16_t left_x{}, left_y{}, right_x{}, right_y{};
  float gyro_x{}, gyro_y{}, gyro_z{};
  float accel_x{}, accel_y{1.0F}, accel_z{};
  float orient_x{}, orient_y{}, orient_z{}, orient_w{1.0F};
};

class SeatPort {
 public:
  using Session = libchiaking::play::Session;
  using Seat = libchiaking::controllers::SeatNumber;

  explicit SeatPort(std::shared_ptr<Session> session = {})
      : session_(std::move(session)) {}

  bool available() const noexcept {
    return static_cast<bool>(session_);
  }

  bool request_p2() {
    if (!session_ || refused_.load()) return false;
    if (requested_.exchange(true)) return false;

    const auto seat = Seat::create(1);
    if (!seat) {
      requested_ = false;
      return false;
    }

    auto result = session_->seats().add_player(
        *seat,
        libchiaking::controllers::ControllerKind::dualshock4);

    if (!result) {
      requested_ = false;
      return false;
    }
    return true;
  }

  bool remove_p2() {
    if (!session_) return false;
    if (!requested_.exchange(false)) return false;

    joined_ = false;
    session_->controllers().discard_pending(*Seat::create(1));

    return static_cast<bool>(
        session_->seats().remove_player(*Seat::create(1)));
  }

  void on_seat_joined(unsigned seat) noexcept {
    if (seat == 1 && session_ && requested_ && !refused_)
      joined_ = true;
  }

  void on_seat_left(unsigned seat) noexcept {
    if (seat == 1) {
      joined_ = false;
      requested_ = false;
    }
  }

  void on_seat_refused(unsigned seat) noexcept {
    if (seat == 1) {
      joined_ = false;
      requested_ = false;
      refused_ = true;
    }
  }

  void reset_p2() noexcept {
    joined_ = false;
    requested_ = false;
    refused_ = false;
  }

  bool p2_joined() const noexcept {
    return joined_.load();
  }

  static libchiaking::controllers::ControllerState
  convert(const NativeState& input) {
    libchiaking::controllers::ControllerState s{};
    s.buttons = input.buttons & 0xffffU;
    s.l2 = input.l2;
    s.r2 = input.r2;
    s.left_x = input.left_x;
    s.left_y = input.left_y;
    s.right_x = input.right_x;
    s.right_y = input.right_y;
    s.gyro_x = input.gyro_x;
    s.gyro_y = input.gyro_y;
    s.gyro_z = input.gyro_z;
    s.accel_x = input.accel_x;
    s.accel_y = input.accel_y;
    s.accel_z = input.accel_z;
    s.orient_x = input.orient_x;
    s.orient_y = input.orient_y;
    s.orient_z = input.orient_z;
    s.orient_w = input.orient_w;
    return s;
  }

  bool send(unsigned seat, const NativeState& input) {
    if (!session_ || seat > 1) return false;
    if (seat == 1 && !joined_) return false;

    const auto number = Seat::create(
        static_cast<std::uint8_t>(seat));
    if (!number) return false;

    return static_cast<bool>(
        session_->controllers().send(*number, convert(input)));
  }

 private:
  std::shared_ptr<Session> session_;
  std::atomic<bool> requested_{false};
  std::atomic<bool> joined_{false};
  std::atomic<bool> refused_{false};
};

}  // namespace peasyo_coop
