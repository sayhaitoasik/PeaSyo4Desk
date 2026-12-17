#include "native/coop-session/registration_import.hpp"
#include "native/coop-session/runtime_stores.hpp"
#include "native/coop-session/home_start.hpp"
#include "native/coop-session/media_bridge.hpp"

#include <algorithm>
#include <chrono>
#include <thread>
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

static int live_probe(const Record& bytes, const std::string& host) {
  using namespace std::chrono_literals;

  RuntimeStores stores;
  auto input = unpack(bytes);
  input.console_host = host;

  if (import_registration(
          input, stores.credentials, stores.consoles)
      != ImportResult::imported)
    return 3;

  const auto account = AccountId::parse(input.account_decimal);
  const auto hardware =
      consoles::HardwareId::parse(input.console_mac);
  if (!account || !hardware) return 3;

  auto opened = stores.open();
  if (!opened) return 3;
  auto library = std::move(opened.value());

  if (!library.users().welcome_back()) return 3;
  if (!library.consoles().remember_saved()) return 3;

  auto player = library.users().find(*account);
  auto console = library.consoles().find(*hardware);
  if (!player || !console ||
      !console->is_paired_with(*player))
    return 3;

  // Keep the sink and owner alive until session teardown is complete.
  MediaBridge media;
  SessionOwner owner;

  play::Preferences preferences;
  preferences.reconnect_after_drop = false;

  // Conservative first probe: verify authentication and connection
  // before requesting our eventual 1080p/60 streaming profile.
  auto picture = play::PictureRequest::create(
      720, 30, 6000, media::VideoCodec::h264);
  if (!picture) return 3;
  preferences.picture = *picture;

  std::cout << "V11_LIVE_PROBE_START\n" << std::flush;
  std::cout << "POWER_POLICY=DISCONNECT_ONLY\n" << std::flush;
  std::cout << "P2_JOIN=DISABLED\n" << std::flush;

  const auto start = HomeSessionLauncher::start(
      library.play(), owner, player, console,
      preferences, media);

  if (start != HomeStartResult::started) {
    std::cout << "SESSION_START=REFUSED\n";
    return 4;
  }

  std::cout << "SESSION_START=ACCEPTED\n" << std::flush;

  // Maximum observation period; a failed connection can end sooner.
  constexpr auto limit = 75s;
  const auto deadline = std::chrono::steady_clock::now() + limit;

  auto last = play::SessionState::connecting;
  bool playing = false;
  auto playing_at = std::chrono::steady_clock::time_point{};

  while (std::chrono::steady_clock::now() < deadline) {
    auto state = owner.phase();

    if (state != last) {
      switch (state) {
        case play::SessionState::connecting:
          std::cout << "SESSION_STATE=CONNECTING\n"; break;
        case play::SessionState::playing:
          std::cout << "SESSION_STATE=PLAYING\n"; break;
        case play::SessionState::leaving:
          std::cout << "SESSION_STATE=LEAVING\n"; break;
        case play::SessionState::ended:
          std::cout << "SESSION_STATE=ENDED\n"; break;
      }
      std::cout << std::flush;
      last = state;
    }

    if (state == play::SessionState::playing && !playing) {
      playing = true;
      playing_at = std::chrono::steady_clock::now();
    }

    // No renderer is attached to this short diagnostic probe.
    // Drain queued encoded media to bound the queue's memory use.
    static_cast<void>(media.drain());

    if (state == play::SessionState::ended) break;

    // Observe the active connection briefly, then disconnect.
    if (playing &&
        std::chrono::steady_clock::now() - playing_at >= 2s)
      break;

    std::this_thread::sleep_for(100ms);
  }

  std::cout << "PLAYING_REACHED="
            << (playing ? "YES" : "NO") << '\n'
            << std::flush;

  // The only leave mode used by this probe is disconnect.
  // Never send rest_console or any shutdown command.
  owner.shutdown();

  std::cout << "SESSION_CLEANUP=COMPLETE\n";
  std::cout << "POWER_COMMANDS=NONE\n";
  std::cout << "P2_JOIN=NOT_ATTEMPTED\n";
  std::cout << "V11_LIVE_PROBE_COMPLETE\n";

  return playing ? 0 : 2;
}

int main(int argc, char** argv) {
  Record bytes{};

  try {
    if (argc == 2 && std::string(argv[1]) == "--self-test") {
      bytes = synthetic_record();
      const bool valid = verify(bytes);
      bytes.fill(0);

      if (!valid) return 1;

      std::cout << "V11_LIVE_PROBE_SELF_TEST_PASS\n";
      std::cout << "LIVE_CONNECTION=NOT_ATTEMPTED\n";
      std::cout << "POWER_COMMANDS=NONE\n";
      return 0;
    }

    if (argc != 3 || std::string(argv[1]) != "--live")
      return 1;

    const std::string host(argv[2]);

    // The host is supplied explicitly. Never choose or connect
    // to an address merely because it appears in an export.
    if (!consoles::Host::create(
            host, consoles::Generation::ps4))
      return 1;

#ifdef _WIN32
    if (_setmode(_fileno(stdin), _O_BINARY) == -1)
      return 1;
#endif

    std::cin.read(
        reinterpret_cast<char*>(bytes.data()),
        static_cast<std::streamsize>(bytes.size()));

    if (std::cin.gcount() !=
        static_cast<std::streamsize>(bytes.size()))
      return 1;

    if (std::cin.peek() != std::char_traits<char>::eof())
      return 1;

    // Candidate keeps its own copies of the keys.
    // This zeroes the original input buffer after the call.
    const int result = live_probe(bytes, host);
    bytes.fill(0);
    return result;

  } catch (const std::exception&) {
    bytes.fill(0);
    std::cerr << "V11_LIVE_PROBE_FAILED\n";
    return 1;
  }
}
