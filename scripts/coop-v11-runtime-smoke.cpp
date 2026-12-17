#include "native/coop-session/runtime_stores.hpp"

#include <iostream>
#include <stdexcept>

using namespace peasyo_coop;
using namespace libchiaking;

static void require(bool condition, const char* message) {
  if (!condition)
    throw std::runtime_error(message);
}

int main() {
  RuntimeStores stores;

  // Verify independent in-memory user storage.
  users::SavedHomeUser sample{
      AccountId{41},
      "V11 Test Player"
  };

  require(
      static_cast<bool>(stores.credentials.save(sample)),
      "Cannot save test user");

  auto users = stores.credentials.load_home_users();

  require(users.has_value(), "Cannot load users");
  require(users->size() == 1, "Incorrect user count");

  auto saved = stores.consoles.load_saved_consoles();

  require(saved.has_value(), "Console store unavailable");
  require(saved->consoles.empty(), "Unexpected console");
  require(saved->pairings.empty(), "Unexpected pairing");

  std::cout << "V11_RUNTIME_STORES_PASS\n";
  std::cout << "TEST_USERS=1\n";
  std::cout << "SAVED_CONSOLES=0\n";
  std::cout << "SAVED_PAIRINGS=0\n";

  // Attempt opening the stock runtime.
  // Never start a PS4 connection here.
  auto opened = stores.open();

  if (!opened) {
    const auto missing = opened.error();

    if (missing == ChiakiNg::Missing::http) {
      std::cout << "RUNTIME_STATUS=MISSING_HTTP\n";
    } else if (missing == ChiakiNg::Missing::crypto) {
      std::cout << "RUNTIME_STATUS=MISSING_CRYPTO\n";
    } else {
      throw std::runtime_error(
          "Unexpected runtime initialization failure");
    }

    std::cout << "NATIVE_RUNTIME_OPEN=BLOCKED\n";
  } else {
    auto library = std::move(opened.value());

    require(
        library.play().live() == nullptr,
        "Unexpected active session");

    std::cout << "RUNTIME_STATUS=OPENED\n";
    std::cout << "NATIVE_RUNTIME_OPEN=PASS\n";
  }

  std::cout << "LIVE_CONNECTION=NOT_ATTEMPTED\n";
  std::cout << "V11_RUNTIME_PROBE_PASS\n";

  return 0;
}
