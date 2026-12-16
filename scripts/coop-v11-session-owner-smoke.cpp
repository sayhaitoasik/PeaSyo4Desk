#include "native/coop-session/session_owner.hpp"

#include <iostream>
#include <stdexcept>

using namespace peasyo_coop;
using namespace libchiaking;

static void require(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

int main() {
  SessionOwner owner;

  require(!owner.attached(), "Unexpected session");
  require(!owner.p2_joined(), "Unexpected P2");

  NativeState p1{};
  p1.buttons = 1;
  p1.gyro_x = 0.125F;

  NativeState p2{};
  p2.buttons = 32;
  p2.left_x = 1040;

  require(!owner.send(0, p1), "Sent P1 without session");
  require(!owner.send(1, p2), "Sent P2 without session");
  require(!owner.request_p2(), "Joined without session");

  owner.events().on_state(play::SessionState::playing);

  require(
      owner.phase() == play::SessionState::playing,
      "Playing event not recorded");

  require(!owner.send(0, p1), "Disconnected send accepted");

  const auto seat1 = *controllers::SeatNumber::create(1);
  const auto seat2 = *controllers::SeatNumber::create(2);

  owner.events().on_seat_joined(
      seat2, controllers::SeatLight{});

  require(owner.joined_events() == 0,
          "Wrong seat accepted");

  owner.events().on_seat_joined(
      seat1, controllers::SeatLight{});

  require(owner.joined_events() == 1,
          "Join event missing");

  // A synthetic callback must not bypass the missing session.
  require(!owner.p2_joined(),
          "Join without native session accepted");

  owner.events().on_seat_left(seat1);

  require(owner.left_events() == 1,
          "Leave event missing");

  owner.events().on_seat_refused(
      play::SeatRefusal::by_console(seat1, 5));

  require(owner.refused_events() == 1,
          "Refusal event missing");

  owner.events().on_state(
      play::SessionState::connecting);

  require(
      owner.phase() == play::SessionState::connecting,
      "Reconnect state missing");

  require(!owner.send(1, p2),
          "P2 sent during reconnect");

  owner.shutdown();

  std::cout << "V11_SESSION_OWNER_PASS\n";
  std::cout << "JOIN_EVENTS="
            << owner.joined_events() << "\n";
  std::cout << "LEFT_EVENTS="
            << owner.left_events() << "\n";
  std::cout << "REFUSED_EVENTS="
            << owner.refused_events() << "\n";

  return 0;
}
