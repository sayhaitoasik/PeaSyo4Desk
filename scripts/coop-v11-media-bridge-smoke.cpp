#include "native/coop-session/media_bridge.hpp"

#include <cstddef>
#include <iostream>
#include <stdexcept>

using namespace peasyo_coop;
using namespace libchiaking;

static void require(bool ok, const char* message) {
  if (!ok) throw std::runtime_error(message);
}

int main() {
  MediaBridge bridge(4, 1024);
  controllers::ControllerFeedback feedback{};
  feedback.fact = controllers::Rumble{255, 17};
  bridge.on_feedback(feedback);
  feedback.seat = *controllers::SeatNumber::create(1);
  feedback.fact = controllers::Rumble{0, 0};
  bridge.on_feedback(feedback);
  feedback.seat = *controllers::SeatNumber::create(2);
  feedback.fact = controllers::Rumble{22, 33};
  bridge.on_feedback(feedback);
  require(bridge.take_rumble(0)==0x1ff11U && bridge.take_rumble(1)==0x10000U &&
          !bridge.take_rumble(0) && !bridge.take_rumble(2), "seat rumble mismatch");
  std::cout << "V16_MOTOR_BRIDGE_PASS\n";

  media::StreamDescription description{};
  description.picture = media::GrantedPicture{};

  bridge.on_stream_description(description);

  media::AudioUnit audio{};
  audio.kind = media::AudioUnit::Kind::samples;
  audio.bytes = {
    std::byte{1}, std::byte{2}, std::byte{3}
  };

  auto result = bridge.on_audio(audio);

  require(
      result.verdict == media::AudioVerdict::accepted,
      "Audio rejected");

  bridge.on_video_gap();

  auto packets = bridge.drain();

  require(packets.size() == 3,
          "Incorrect packet count");

  require(
      packets[0].kind == MediaKind::description,
      "Description missing");

  require(packets[0].description.has_value(),
          "Description data missing");

  require(
      packets[1].kind == MediaKind::audio,
      "Audio packet missing");

  require(
      packets[1].bytes.size() == 3,
      "Audio bytes missing");

  require(
      packets[1].bytes[0] == std::byte{1},
      "Audio data corrupted");

  require(
      packets[2].kind == MediaKind::video_gap,
      "Video gap missing");

  require(bridge.drain().empty(),
          "Drain did not clear queue");

  // Test backpressure with one-packet capacity.
  MediaBridge limited(1, 16);

  require(
      limited.on_audio(audio).verdict ==
          media::AudioVerdict::accepted,
      "First packet rejected");

  require(
      limited.on_audio(audio).verdict ==
          media::AudioVerdict::failed,
      "Queue capacity not enforced");

  require(limited.audio_drops() == 1,
          "Drop counter incorrect");

  require(limited.audio_packet_limit() == 1 &&
          limited.audio_byte_limit() == 0 && limited.audio_lock_misses() == 0,
          "Incorrect packet limit classification");
  MediaBridge small(4, 5);
  require(small.on_audio(audio).verdict == media::AudioVerdict::accepted,
          "First audio payload did not fit");
  require(small.on_audio(audio).verdict == media::AudioVerdict::failed &&
          small.audio_byte_limit() == 1 && small.audio_packet_limit() == 0 &&
          small.audio_lock_misses() == 0 && small.audio_drops() == 1,
          "Incorrect byte limit classification");
  require(small.drain().size() == 1 &&
          small.on_audio(audio).verdict == media::AudioVerdict::accepted,
          "Draining did not restore byte capacity");
  std::cout << "V12_AUDIO_DROP_TEST_PASS\n";

  limited.on_video_gap();
  require(limited.video_drops() == 1 && limited.video_packet_limit() == 1 &&
          limited.video_lock_misses() == 0 && limited.video_byte_limit() == 0,
          "Incorrect video drop accounting");

  // Confirm decoder identity is accessible.
  require(!bridge.decoder_name().empty(),
          "Decoder name missing");

  std::cout << "V11_MEDIA_BRIDGE_PASS\n";
  std::cout << "PACKETS=3\n";
  std::cout << "AUDIO_BYTES=3\n";
  std::cout << "QUEUE_BACKPRESSURE=PASS\n";
  std::cout << "NATIVE_MEDIA_API=COMPILED\n";
  std::cout << "WEBCODEC_CONNECTION=NOT_IMPLEMENTED\n";

  return 0;
}
