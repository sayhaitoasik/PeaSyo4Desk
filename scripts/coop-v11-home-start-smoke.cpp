#include "native/coop-session/home_start.hpp"

#include <iostream>
#include <stdexcept>
#include <type_traits>

using namespace peasyo_coop;

static void require(bool condition, const char* message) {
  if (!condition)
    throw std::runtime_error(message);
}

int main() {
  using Result = HomeStartResult;
  using Launcher = HomeSessionLauncher;

  require(
      Launcher::validate(false, false, false)
          == Result::missing_player,
      "Missing player not detected");

  require(
      Launcher::validate(true, false, false)
          == Result::missing_console,
      "Missing console not detected");

  require(
      Launcher::validate(true, true, true)
          == Result::already_active,
      "Duplicate session not blocked");

  require(
      Launcher::validate(true, true, false)
          == Result::ready,
      "Valid startup requirements rejected");

  // Verify that the real native owner is still
  // disconnected when startup is not requested.
  SessionOwner owner;

  require(!owner.attached(), "Unexpected session");
  require(!owner.p2_joined(), "Unexpected P2");

  owner.shutdown();

  std::cout << "V11_HOME_START_PASS\n";
  std::cout << "PLAYER_VALIDATION=PASS\n";
  std::cout << "CONSOLE_VALIDATION=PASS\n";
  std::cout << "DUPLICATE_GUARD=PASS\n";
  std::cout << "NATIVE_START_API=COMPILED\n";
  std::cout << "LIVE_CONNECTION=NOT_ATTEMPTED\n";

  return 0;
}
