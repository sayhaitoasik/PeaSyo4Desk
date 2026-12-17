#include "native/coop-session/runtime_stores.hpp"

#include <iostream>
#include <stdexcept>
#include <utility>

using namespace peasyo_coop;
using namespace libchiaking;

static void require(bool ok, const char* message) {
  if (!ok) throw std::runtime_error(message);
}

int main() {
  RuntimeStores stores;

  // Empty, isolated runtime: no real PSN credentials.
  auto opened = stores.open();

  if (!opened) {
    std::cerr << "RUNTIME_OPEN_FAILURE="
              << static_cast<int>(opened.error()) << "\n";
    throw std::runtime_error(
        "Stock ChiakiNg runtime did not initialize");
  }

  auto library = std::move(opened.value());

  require(library.play().live() == nullptr,
          "Unexpected active session");

  auto users = library.users().welcome_back();
  require(users.has_value(), "User store load failed");
  require(users->users.empty(),
          "Unexpected persisted user");

  auto consoles = library.consoles().remember_saved();
  require(consoles.has_value(),
          "Console store load failed");

  require(library.consoles().everything().empty(),
          "Unexpected saved console");

  std::cout << "V11_RUNTIME_OPEN_PASS\n";
  std::cout << "PLATFORM_HTTP=AVAILABLE\n";
  std::cout << "PLATFORM_CRYPTO=AVAILABLE\n";
  std::cout << "USERS=0\n";
  std::cout << "CONSOLES=0\n";
  std::cout << "LIVE_CONNECTION=NOT_ATTEMPTED\n";
  return 0;
}
