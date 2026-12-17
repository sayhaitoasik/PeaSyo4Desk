#include "native/coop-session/registration_import.hpp"
#include "native/coop-session/runtime_stores.hpp"

#include <algorithm>
#include <cstddef>
#include <iostream>
#include <stdexcept>
#include <utility>

using namespace peasyo_coop;
using namespace libchiaking;

static void require(bool valid, const char* message) {
  if (!valid)
    throw std::runtime_error(message);
}

int main() {
  RuntimeStores stores;

  RegistrationCandidate input;
  input.account_decimal = "41";
  input.player_name = "Synthetic Test Player";
  input.console_mac = "02:00:00:00:00:01";
  input.console_host = "192.0.2.10";
  input.key_type = 1;

  for (std::size_t i = 0;
       i < input.registration_key.size(); ++i) {
    input.registration_key[i] =
        std::byte{static_cast<unsigned char>(i + 1)};
  }

  for (std::size_t i = 0;
       i < input.remote_play_key.size(); ++i) {
    input.remote_play_key[i] =
        std::byte{static_cast<unsigned char>(i + 17)};
  }

  // Reject missing account before any write.
  auto invalid = input;
  invalid.account_decimal = "0";

  require(
      import_registration(
          invalid, stores.credentials, stores.consoles)
          == ImportResult::invalid_account,
      "Zero account accepted");

  require(
      stores.consoles.console_count() == 0,
      "Invalid import modified console store");

  // Test actual libchiaking storage structures.
  require(
      import_registration(
          input, stores.credentials, stores.consoles)
          == ImportResult::imported,
      "Registration import failed");

  auto account = AccountId::parse(input.account_decimal);
  auto hardware =
      consoles::HardwareId::parse(input.console_mac);

  require(account.has_value(), "Account parse failed");
  require(hardware.has_value(), "Hardware parse failed");

  auto pairing = stores.consoles.pairing(
      *account, *hardware);

  require(pairing.has_value(), "Pairing not stored");

  require(
      pairing->keys.key_type() == input.key_type,
      "Key type was lost");

  require(
      std::equal(
          pairing->keys.registration_key().begin(),
          pairing->keys.registration_key().end(),
          input.registration_key.begin()),
      "Registration key bytes changed");

  require(
      std::equal(
          pairing->keys.remote_play_key().begin(),
          pairing->keys.remote_play_key().end(),
          input.remote_play_key.begin()),
      "Remote Play key bytes changed");

  // Start a completely isolated runtime and reload
  // the imported synthetic registration.
  auto opened = stores.open();
  require(opened.has_value(), "Runtime failed to open");

  auto library = std::move(opened.value());

  auto loaded_users = library.users().welcome_back();
  require(loaded_users.has_value(), "User reload failed");

  auto loaded_consoles =
      library.consoles().remember_saved();
  require(loaded_consoles.has_value(),
          "Console reload failed");

  auto user = library.users().find(*account);
  auto console = library.consoles().find(*hardware);

  require(static_cast<bool>(user),
          "Imported user not recognized");

  require(static_cast<bool>(console),
          "Imported PS4 not recognized");

  require(
      console->is_paired_with(*user),
      "Imported PS4 pairing not recognized");

  require(library.play().live() == nullptr,
          "Unexpected active session");

  std::cout << "V11_REGISTRATION_IMPORT_PASS\n";
  std::cout << "SYNTHETIC_USER=RECOGNIZED\n";
  std::cout << "SYNTHETIC_CONSOLE=RECOGNIZED\n";
  std::cout << "PAIRING_KEYS=ROUNDTRIP_PASS\n";
  std::cout << "PAIRING_RELATION=VERIFIED\n";
  std::cout << "REAL_SECRETS=NOT_USED\n";
  std::cout << "LIVE_CONNECTION=NOT_ATTEMPTED\n";

  return 0;
}
