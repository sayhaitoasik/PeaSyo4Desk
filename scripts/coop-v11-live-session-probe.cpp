#include "native/coop-session/registration_import.hpp"
#include "native/coop-session/runtime_stores.hpp"
#include "native/coop-session/home_start.hpp"
#include "native/coop-session/media_bridge.hpp"

#include "coop-v12-options.hpp"
#include "coop-v13-seats.hpp"
#include "coop-v14-pads.hpp"
#include "coop-v15-pipe.hpp"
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
#include <vector>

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


struct MediaProbeStats {
  std::uint64_t video_units{};
  std::uint64_t video_bytes{};
  std::uint64_t audio_units{};
  std::uint64_t audio_bytes{};
  std::uint64_t stream_descriptions{};
  std::uint64_t video_gaps{};
  std::uint64_t video_profile_headers{};
  std::uint64_t audio_format_changes{};

  void consume(const std::vector<MediaPacket>& packets) {
    for (const auto& packet : packets) {
      switch (packet.kind) {
        case MediaKind::description:
          ++stream_descriptions;
          break;

        case MediaKind::video:
          if (packet.is_profile_header) {
            ++video_profile_headers;
          } else if (!packet.bytes.empty()) {
            ++video_units;
            video_bytes += packet.bytes.size();
          }
          break;

        case MediaKind::video_gap:
          ++video_gaps;
          break;

        case MediaKind::audio:
          if (packet.audio_format_change) {
            ++audio_format_changes;
          } else if (!packet.voice &&
                     !packet.bytes.empty()) {
            ++audio_units;
            audio_bytes += packet.bytes.size();
          }
          break;

        case MediaKind::feedback:
          break;
      }
    }
  }

  bool payloads_received() const {
    return video_units > 0 && video_bytes > 0 &&
           audio_units > 0 && audio_bytes > 0;
  }
};

static bool media_stats_self_test() {
  std::vector<MediaPacket> packets(8);

  packets[0].kind = MediaKind::description;

  packets[1].kind = MediaKind::video;
  packets[1].bytes.resize(100);

  packets[2].kind = MediaKind::video;
  packets[2].is_profile_header = true;
  packets[2].bytes.resize(20);

  packets[3].kind = MediaKind::audio;
  packets[3].bytes.resize(30);

  packets[4].kind = MediaKind::audio;
  packets[4].audio_format_change = true;

  packets[5].kind = MediaKind::video_gap;

  packets[6].kind = MediaKind::audio;
  packets[6].voice = true;
  packets[6].bytes.resize(10);

  packets[7].kind = MediaKind::video;

  MediaProbeStats stats;
  stats.consume(packets);

  return stats.video_units == 1 &&
         stats.video_bytes == 100 &&
         stats.audio_units == 1 &&
         stats.audio_bytes == 30 &&
         stats.stream_descriptions == 1 &&
         stats.video_gaps == 1 &&
         stats.video_profile_headers == 1 &&
         stats.audio_format_changes == 1 &&
         stats.payloads_received();
}

static int live_probe(const Record& bytes, const std::string& host,
                      const coop12::Options& opt) {
  using namespace std::chrono_literals;

  const bool sticks=opt.mode=="sticks";
  coop14::Pair pair;
  coop14::Route route;
  if(sticks && !pair.assign()) { coop14::line("PAD_STEP=FAILED"); return 10; }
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
  MediaProbeStats stats;
  SessionOwner owner;

  play::Preferences preferences;
  preferences.reconnect_after_drop = false;

  // Conservative first probe: verify authentication and connection
  // before requesting our eventual 1080p/60 streaming profile.
  auto picture = play::PictureRequest::create(
      opt.height, opt.fps, opt.kbps, media::VideoCodec::h264);
  if (!picture) return 3;
  preferences.picture = *picture;

  if(opt.mode=="app") {
    if(HomeSessionLauncher::start(library.play(),owner,player,console,preferences,media)
        != HomeStartResult::started) return 4;
    return coop15::run<NativeState>(owner,media);
  }

  std::cout << "V11_LIVE_PROBE_START\n" << std::flush;
  std::cout << "POWER_POLICY=DISCONNECT_ONLY\n" << std::flush;
  const bool multi = opt.mode == "dual" || opt.mode == "cycle";
  coop13::Trial trial(opt.mode == "cycle");
  const bool p2 = sticks || multi || opt.mode == "p2";
  bool attempted = false, accepted = false, joined = false;
  std::cout << (p2 ? "P2_JOIN=ENABLED\n" : "P2_JOIN=DISABLED\n") << std::flush;

  const auto start = HomeSessionLauncher::start(
      library.play(), owner, player, console,
      preferences, media);

  if (start != HomeStartResult::started) {
    std::cout << "SESSION_START=REFUSED\n";
    return 4;
  }

  std::cout << "SESSION_START=ACCEPTED\n" << std::flush;

  // Allow 75 seconds to connect, then start the observation timer.
  constexpr auto limit = 75s;
  auto deadline = std::chrono::steady_clock::now() + limit;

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
      deadline = playing_at + std::chrono::seconds(opt.seconds);
    }

    if (state == play::SessionState::playing) {
      if (multi) {
        attempted = true;
        trial.tick(owner, std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - playing_at).count(), NativeState{});
        accepted = trial.requests > 0;
      } else if (!attempted && (p2 || opt.mode == "p1")) {
        attempted = true;
        accepted = p2 ? owner.request_p2() : owner.send(0, NativeState{});
      }
      if (p2 && owner.p2_joined()) joined = true;
      if (sticks) {
        if (!accepted || owner.refused_events() || (joined && !owner.p2_joined())) {
          route.failed=true;
          break;
        }
        if(joined) route.tick(owner,pair);
        else if(!pair.read()) route.failed=true;
        if(route.failed) break;
      }
    }

    // No renderer is attached to this short diagnostic probe.
    // Drain queued encoded media to bound the queue's memory use.
    stats.consume(media.drain());

    if (state == play::SessionState::ended) break;

    std::this_thread::sleep_for(sticks ? 10ms : 100ms);
  }

  std::cout << "PLAYING_REACHED="
            << (playing ? "YES" : "NO") << '\n'
            << std::flush;

  // The only leave mode used by this probe is disconnect.
  // Never send rest_console or any shutdown command.
  const auto observation_ms = playing
      ? std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - playing_at
        ).count()
      : 0;

  if(sticks && joined) {
    route.stop(owner);
    // Allow the session to drain before remove_p2 discards pending input.
    std::this_thread::sleep_for(100ms);
  }
  if (opt.mode == "p1")
    std::cout << "P1_NEUTRAL_ACCEPTED=" << (accepted ? "YES" : "NO") << '\n';
  if (multi) {
    trial.report();
    std::cout << "P2_LEFT_EVENTS=" << owner.left_events() << '\n';
  }
  if (p2) {
    std::cout << "P2_REQUEST_ACCEPTED=" << (accepted ? "YES" : "NO") << '\n';
    std::cout << "P2_JOIN_CONFIRMED=" << (joined ? "YES" : "NO") << '\n';
    std::cout << "P2_REFUSALS=" << owner.refused_events() << '\n';
    if (owner.phase() == play::SessionState::playing && owner.p2_joined())
      std::cout << "P2_REMOVE_REQUESTED=" << (owner.remove_p2() ? "YES" : "NO") << '\n';
  }
  owner.shutdown();

  // Account for any remaining queued packets.
  stats.consume(media.drain());

  std::cout << "===== V11.18 MEDIA STATISTICS =====\n";
  std::cout << "PLAYING_OBSERVATION_MS="
            << observation_ms << '\n';
  std::cout << "VIDEO_PAYLOAD_UNITS="
            << stats.video_units << '\n';
  std::cout << "VIDEO_PAYLOAD_BYTES="
            << stats.video_bytes << '\n';
  std::cout << "AUDIO_PAYLOAD_UNITS="
            << stats.audio_units << '\n';
  std::cout << "AUDIO_PAYLOAD_BYTES="
            << stats.audio_bytes << '\n';
  std::cout << "STREAM_DESCRIPTIONS="
            << stats.stream_descriptions << '\n';
  std::cout << "VIDEO_GAPS="
            << stats.video_gaps << '\n';
  std::cout << "VIDEO_PROFILE_HEADERS="
            << stats.video_profile_headers << '\n';
  std::cout << "AUDIO_FORMAT_CHANGES="
            << stats.audio_format_changes << '\n';
  std::cout << "BRIDGE_VIDEO_ACCEPTED="
            << media.video_received() << '\n';
  std::cout << "BRIDGE_AUDIO_ACCEPTED="
            << media.audio_received() << '\n';
  std::cout << "BRIDGE_VIDEO_DROPS="
            << media.video_drops() << '\n';
  std::cout << "BRIDGE_AUDIO_DROPS="
            << media.audio_drops() << '\n';
  std::cout << "VIDEO_LOCK_MISSES=" << media.video_lock_misses() << '\n';
  std::cout << "VIDEO_PACKET_LIMIT=" << media.video_packet_limit() << '\n';
  std::cout << "VIDEO_BYTE_LIMIT=" << media.video_byte_limit() << '\n';
  std::cout << "AUDIO_LOCK_MISSES=" << media.audio_lock_misses() << '\n';
  std::cout << "AUDIO_PACKET_LIMIT=" << media.audio_packet_limit() << '\n';
  std::cout << "AUDIO_BYTE_LIMIT=" << media.audio_byte_limit() << '\n';
  std::cout << "MEDIA_PAYLOADS_RECEIVED="
            << (stats.payloads_received() ? "YES" : "NO")
            << '\n';

  std::cout << "SESSION_CLEANUP=COMPLETE\n";
  std::cout << "POWER_COMMANDS=NONE\n";
  if (!p2 || !attempted) std::cout << "P2_JOIN=NOT_ATTEMPTED\n";
  std::cout << "V11_LIVE_PROBE_COMPLETE\n";

  if (!playing) return 2;
  if(sticks && (!route.passed() || !stats.payloads_received() || owner.refused_events())) return 11;
  if (observation_ms < opt.seconds * 1000LL) return 8;
  if (opt.mode == "media" && !stats.payloads_received()) return 5;
  if (opt.mode == "p1" && !accepted) return 6;
  if (multi && (!trial.passed() || owner.refused_events() || !stats.payloads_received())) return 9;
  if (p2 && (!accepted || !joined)) return 7;
  return 0;
}

int main(int argc, char** argv) {
  Record bytes{};

  try {
    if(argc==2 && std::string(argv[1])=="--app-session") {
#ifdef _WIN32
      if(_setmode(_fileno(stdin),_O_BINARY)==-1 ||
         _setmode(_fileno(stdout),_O_BINARY)==-1) return 1;
#endif
      std::array<unsigned char,20> header{};
      coop15::read_all(header.data(),20);
      if(std::memcmp(header.data(),"PS15",4)!=0) return 1;
      const auto address=std::to_string(header[4])+"."+std::to_string(header[5])+"."+
                         std::to_string(header[6])+"."+std::to_string(header[7]);
      auto opts=coop12::parse("media","10",std::to_string(coop15::word(header,8)),
          std::to_string(coop15::word(header,12)),std::to_string(coop15::word(header,16)));
      opts.mode="app";
      coop15::read_all(bytes.data(),static_cast<unsigned>(bytes.size()));
      const int status=live_probe(bytes,address,opts);
      bytes.fill(0);
      return status;
    }
    if (argc == 2 && std::string(argv[1]) == "--pads") {
      coop14::Pair pair;
      coop14::line("LIVE_CONNECTION=NOT_ATTEMPTED");
      coop14::line("POWER_COMMANDS=NONE");
      if(pair.local()) return 0;
      coop14::line("PAD_STEP=FAILED");
      return 10;
    }
    if (argc == 2 && std::string(argv[1]) == "--self-test") {
      bytes = synthetic_record();
      const bool valid =
          verify(bytes) && media_stats_self_test() && coop12::test() && coop13::test() && coop14::test();
      bytes.fill(0);

      if (!valid) return 1;

      coop15::Command sample{};
      coop15::put(sample.data()+8, 0x1234U);
      sample[13]=203;
      coop15::put(sample.data()+40, 0xbf400000U);
      const auto decoded=coop15::decode<NativeState>(sample);
      if(decoded.buttons!=0x1234U || decoded.r2!=203 || decoded.accel_y!=-0.75f) return 1;
      MediaBridge motor_test;
      libchiaking::controllers::ControllerFeedback effect{};
      effect.seat=*libchiaking::controllers::SeatNumber::create(1);
      effect.fact=libchiaking::controllers::Rumble{128, 42};
      motor_test.on_feedback(effect);
      if(motor_test.take_rumble(0) || motor_test.take_rumble(1)!=0x1802aU) return 1;
      std::cout << "V16_RUMBLE_HOST_PASS\n";
      std::cout << "V15_APP_HOST_SELF_TEST_PASS\n";
      std::cout << "V14_HOST_SELF_TEST_PASS\n";
      std::cout << "V11_MEDIA_STATS_SELF_TEST_PASS\n";
      std::cout << "V11_LIVE_PROBE_SELF_TEST_PASS\n";
      std::cout << "LIVE_CONNECTION=NOT_ATTEMPTED\n";
      std::cout << "POWER_COMMANDS=NONE\n";
      return 0;
    }

    coop12::Options options;
    if (argc == 8 && std::string(argv[1]) == "--test-live") {
      options = coop12::parse(argv[3], argv[4], argv[5], argv[6], argv[7]);
    } else if (argc != 3 || std::string(argv[1]) != "--live") {
      return 1;
    }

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
    const int result = live_probe(bytes, host, options);
    bytes.fill(0);
    return result;

  } catch (const std::exception&) {
    bytes.fill(0);
    std::cerr << "V11_LIVE_PROBE_FAILED\n";
    return 1;
  }
}
