#include "native/coop-session/registration_import.hpp"
#include "native/coop-session/runtime_stores.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using namespace peasyo_coop;
using namespace libchiaking;

namespace {

// Fixed-size binary record. The real credential bridge will
// produce this locally; GitHub never receives real records.
//
//  0..3    signature "P4R1"
//  4..11   account ID, little-endian uint64
// 12..17   six MAC bytes
// 18..21   key type, little-endian uint32
// 22..37   registration key
// 38..53   Remote Play key
constexpr std::size_t record_size = 54;

using Record = std::array<unsigned char, record_size>;

auto read32(const Record& bytes, std::size_t offset)
    -> std::uint32_t {
  std::uint32_t value = 0;
  for (std::size_t i = 0; i < 4; ++i)
    value |= std::uint32_t(bytes[offset + i]) << (8 * i);
  return value;
}

auto read64(const Record& bytes, std::size_t offset)
    -> std::uint64_t {
  std::uint64_t value = 0;
  for (std::size_t i = 0; i < 8; ++i)
    value |= std::uint64_t(bytes[offset + i]) << (8 * i);
  return value;
}

auto hex_digit(unsigned int value) -> char {
  return "0123456789abcdef"[value & 15];
}

auto unpack(const Record& bytes) -> RegistrationCandidate {
  if (bytes[0] != 'P' || bytes[1] != '4' ||
      bytes[2] != 'R' || bytes[3] != '1')
    throw std::runtime_error("Invalid record version");

  auto account = read64(bytes, 4);
  if (!account)
    throw std::runtime_error("Invalid account");

  RegistrationCandidate candidate;
  candidate.account_decimal = std::to_string(account);
  candidate.player_name = "Imported PS4 Player";

  candidate.console_mac.reserve(12);
  for (std::size_t i = 12; i < 18; ++i) {
    candidate.console_mac += hex_digit(bytes[i] >> 4);
    candidate.console_mac += hex_digit(bytes[i]);
  }

  // This placeholder is never contacted in this test.
  // Actual host selection belongs to the live-session stage.
  candidate.console_host = "192.0.2.10";
  candidate.key_type = read32(bytes, 18);

  static_assert(Keys::registration_key_size == 16);
  static_assert(Keys::remote_play_key_size == 16);

  for (std::size_t i = 0; i < 16; ++i) {
    candidate.registration_key[i] =
        static_cast<std::byte>(bytes[22 + i]);
    candidate.remote_play_key[i] =
        static_cast<std::byte>(bytes[38 + i]);
  }

  return candidate;
}

auto verify(const Record& record) -> bool {
  RuntimeStores stores;
  auto candidate = unpack(record);

  if (import_registration(
          candidate, stores.credentials, stores.consoles)
      != ImportResult::imported)
    return false;

  auto account = AccountId::parse(candidate.account_decimal);
  auto hardware =
      consoles::HardwareId::parse(candidate.console_mac);

  if (!account || !hardware)
    return false;

  auto opened = stores.open();
  if (!opened)
    return false;

  auto library = std::move(opened.value());

  if (!library.users().welcome_back())
    return false;

  if (!library.consoles().remember_saved())
    return false;

  auto user = library.users().find(*account);
  auto console = library.consoles().find(*hardware);

  if (!user || !console)
    return false;

  if (!console->is_paired_with(*user))
    return false;

  if (library.play().live() != nullptr)
    return false;

  return true;
}

auto synthetic_record() -> Record {
  Record bytes{};

  bytes[0] = 'P';
  bytes[1] = '4';
  bytes[2] = 'R';
  bytes[3] = '1';
  bytes[4] = 41;

  bytes[12] = 0x02;
  bytes[17] = 0x01;
  bytes[18] = 0x01;

  for (std::size_t i = 0; i < 16; ++i) {
    bytes[22 + i] = static_cast<unsigned char>(i + 1);
    bytes[38 + i] = static_cast<unsigned char>(i + 17);
  }

  return bytes;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc != 2)
      throw std::runtime_error("Expected one mode");

    const std::string mode = argv[1];
    Record bytes{};

    if (mode == "--self-test") {
      bytes = synthetic_record();
    } else if (mode == "--stdin") {
#ifdef _WIN32
      if (_setmode(_fileno(stdin), _O_BINARY) == -1)
        throw std::runtime_error("Binary stdin unavailable");
#endif

      std::cin.read(
          reinterpret_cast<char*>(bytes.data()),
          static_cast<std::streamsize>(bytes.size()));

      if (std::cin.gcount() !=
          static_cast<std::streamsize>(bytes.size()))
        throw std::runtime_error("Incomplete record");

      if (std::cin.peek() != std::char_traits<char>::eof())
        throw std::runtime_error("Unexpected extra data");
    } else {
      throw std::runtime_error("Unsupported mode");
    }

    bool valid = verify(bytes);
    std::fill(bytes.begin(), bytes.end(), 0);

    if (!valid)
      throw std::runtime_error("Registration not recognized");

    std::cout << "V11_NATIVE_REGISTRATION_PASS\n";
    std::cout << "ACCOUNT=RECOGNIZED\n";
    std::cout << "CONSOLE=RECOGNIZED\n";
    std::cout << "PAIRING=RECOGNIZED\n";
    std::cout << "INPUT_MODE="
              << (mode == "--self-test"
                      ? "SYNTHETIC"
                      : "LOCAL_STDIN")
              << '\n';
    std::cout << "LIVE_CONNECTION=NOT_ATTEMPTED\n";
    return 0;

  } catch (const std::exception&) {
    // Deliberately never print raw exception contents.
    std::cerr << "V11_NATIVE_REGISTRATION_FAILED\n";
    return 1;
  }
}
