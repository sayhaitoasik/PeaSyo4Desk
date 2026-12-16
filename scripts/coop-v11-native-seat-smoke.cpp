#include "native/coop-session/seat_port.hpp"

#include <cassert>
#include <iostream>

int main() {
  using namespace peasyo_coop;

  NativeState p1{};
  p1.buttons = 1;
  p1.left_x = -1000;
  p1.gyro_x = 0.125F;

  NativeState p2{};
  p2.buttons = 32;
  p2.left_x = 1040;
  p2.right_y = -254;

  const auto a = SeatPort::convert(p1);
  const auto b = SeatPort::convert(p2);

  assert(a.buttons == 1);
  assert(b.buttons == 32);
  assert(a.left_x == -1000);
  assert(b.left_x == 1040);
  assert(b.right_y == -254);
  assert(a.gyro_x == 0.125F);
  assert(b.gyro_x == 0.0F);

  // The adapter must reject transmission without
  // a session owned by the native backend.
  SeatPort port;
  assert(!port.available());
  assert(!port.request_p2());
  assert(!port.send(0, p1));
  assert(!port.send(1, p2));
  assert(!port.remove_p2());

  port.on_seat_joined(1);
  assert(!port.p2_joined());

  port.on_seat_refused(1);
  port.reset_p2();

  std::cout << "V11_NATIVE_SEAT_PORT_PASS\n";
  std::cout << "P1_BUTTONS=" << a.buttons << "\n";
  std::cout << "P2_BUTTONS=" << b.buttons << "\n";
  std::cout << "P1_GYRO_X=" << a.gyro_x << "\n";
  std::cout << "P2_LEFT_X=" << b.left_x << "\n";

  return 0;
}
