#pragma once

#include "libchiaking/detail/consoles/console_store.hpp"
#include "libchiaking/detail/users/credential_store.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>

namespace peasyo_coop {

using Keys = libchiaking::consoles::PairingKeys;

struct RegistrationCandidate {
  std::string account_decimal;
  std::string player_name;
  std::string console_mac;
  std::string console_host;
  std::uint32_t key_type{};

  // V11.8 testing only: raw arrays are not secure
  // production credential containers.
  std::array<std::byte, Keys::registration_key_size>
      registration_key{};
  std::array<std::byte, Keys::remote_play_key_size>
      remote_play_key{};
};

enum class ImportResult {
  imported,
  invalid_account,
  invalid_player,
  invalid_console,
  invalid_host,
  invalid_keys,
  storage_failed
};

/*
 * Import an existing PS4 pairing into caller-owned stores.
 *
 * The stores must be isolated and initially empty.
 * This is not transactional: a failed write may leave
 * partial test records. Do not use on production stores.
 */
inline ImportResult import_registration(
    const RegistrationCandidate& input,
    libchiaking::users::CredentialStore& credentials,
    libchiaking::consoles::ConsoleStore& consoles) {

  using namespace libchiaking;

  auto account = AccountId::parse(input.account_decimal);
  if (!account || account->value() == 0)
    return ImportResult::invalid_account;

  if (input.player_name.empty() ||
      input.player_name.size() >
          users::PsUser::online_id_limit ||
      !consoles::ConsoleName::printable(input.player_name))
    return ImportResult::invalid_player;

  auto hardware =
      consoles::HardwareId::parse(input.console_mac);
  if (!hardware)
    return ImportResult::invalid_console;

  auto host = consoles::Host::create(
      input.console_host,
      consoles::Generation::ps4);
  if (!host)
    return ImportResult::invalid_host;

  auto keys = Keys::create(
      input.registration_key,
      input.remote_play_key,
      input.key_type);
  if (!keys)
    return ImportResult::invalid_keys;

  const users::SavedHomeUser user{
      *account, input.player_name
  };

  const consoles::SavedConsole console{
      *hardware,
      consoles::Firmware::newest(
          consoles::Generation::ps4),
      consoles::ConsoleName::of(
          consoles::Generation::ps4),
      std::move(host.value())
  };

  consoles::SavedPairing pairing{
      *account,
      *hardware,
      std::move(*keys),
      {}
  };

  if (!credentials.save(user))
    return ImportResult::storage_failed;

  if (!consoles.save(console))
    return ImportResult::storage_failed;

  if (!consoles.save(pairing))
    return ImportResult::storage_failed;

  return ImportResult::imported;
}

}  // namespace peasyo_coop
