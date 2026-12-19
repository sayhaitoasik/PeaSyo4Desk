#pragma once

#include "libchiaking/detail/media/media_sink.hpp"

#include "libchiaking/detail/controllers/controller_feedback.hpp"
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <mutex>
#include <optional>
#include <span>
#include <string_view>
#include <utility>
#include <vector>

namespace peasyo_coop {

enum class MediaKind {
  description,
  video,
  video_gap,
  audio,
  feedback
};

struct MediaPacket {
  MediaKind kind{MediaKind::video};

  // Every byte stored here belongs to this packet.
  std::vector<std::byte> bytes;
  std::vector<std::byte> profile_header;

  std::optional<libchiaking::media::StreamDescription>
      description;

  std::uint32_t width{};
  std::uint32_t height{};
  std::uint16_t frame_index{};
  std::uint8_t codec{};
  std::int32_t frames_lost{};

  bool hevc{};
  bool recovered{};
  bool profile_changed{};
  bool is_profile_header{};
  bool suppress_presentation{};

  libchiaking::media::AudioFormat audio_format{};
  bool audio_format_change{};
  bool raw_pcm{};
  bool voice{};
};

class MediaBridge final : public libchiaking::media::MediaSink {
 public:
  explicit MediaBridge(
      std::size_t max_packets = 96,
      std::size_t max_bytes = 8 * 1024 * 1024)
      : max_packets_(max_packets),
        max_bytes_(max_bytes) {}

  void on_stream_description(
      const libchiaking::media::StreamDescription& d)
      override {
    MediaPacket packet;
    packet.kind = MediaKind::description;
    packet.description = d;

    std::size_t size = sizeof(d);
    for (const auto& profile : d.profiles)
      size += profile.header.size();

    if (!enqueue(std::move(packet), size))
      ++description_drops_;
  }

  auto on_video(const libchiaking::media::VideoUnit& unit)
      -> libchiaking::media::VideoResult override {
    const auto frame = unit.frame();

    if (frame.size() > max_bytes_) {
      ++video_drops_;
      ++video_byte_limit_;
      return {libchiaking::media::VideoVerdict::dropped};
    }

    MediaPacket packet;
    packet.kind = MediaKind::video;
    packet.width = unit.width();
    packet.height = unit.height();
    packet.frame_index = frame.frame_index();
    packet.codec = frame.codec();
    packet.frames_lost = frame.frames_lost();
    packet.hevc = unit.hevc();
    packet.recovered = frame.recovered();
    packet.profile_changed = unit.profile_changed();
    packet.is_profile_header = frame.profile_header();
    packet.suppress_presentation =
        frame.suppress_presentation();

    const auto bytes = frame.bytes();
    const auto header = unit.profile_header();

    const auto size = bytes.size() + header.size();

    if (size > max_bytes_) {
      ++video_drops_;
      ++video_byte_limit_;
      return {libchiaking::media::VideoVerdict::dropped};
    }

    packet.bytes.assign(bytes.begin(), bytes.end());
    packet.profile_header.assign(
        header.begin(), header.end());

    if (!enqueue(std::move(packet), size)) {
      ++video_drops_;
      return {libchiaking::media::VideoVerdict::dropped};
    }

    ++video_received_;
    return {libchiaking::media::VideoVerdict::accepted};
  }

  void on_video_gap() override {
    MediaPacket packet;
    packet.kind = MediaKind::video_gap;
    if (!enqueue(std::move(packet), 0))
      ++video_drops_;
  }

  auto on_audio(const libchiaking::media::AudioUnit& unit)
      -> libchiaking::media::AudioResult override {
    MediaPacket packet;
    packet.kind = MediaKind::audio;
    packet.audio_format = unit.format;
    packet.audio_format_change =
        unit.kind == libchiaking::media::AudioUnit::Kind::format;
    packet.raw_pcm = unit.raw_pcm;
    packet.voice = unit.voice;
    packet.bytes = unit.bytes;

    if (!enqueue(std::move(packet), unit.bytes.size())) {
      ++audio_drops_;
      return {libchiaking::media::AudioVerdict::failed};
    }

    ++audio_received_;
    return {libchiaking::media::AudioVerdict::accepted};
  }

  void on_feedback(
      const libchiaking::controllers::ControllerFeedback& feedback)
      override {
    ++feedback_received_;
    const auto seat = feedback.seat.index();
    if (seat >= motors_.size()) return;
    if (const auto* r = feedback.get<libchiaking::controllers::Rumble>()) {
      // Motor levels are state. Keep the latest per player independently
      // of video/audio locks. Bit 16 distinguishes an explicit stop from idle.
      motors_[seat].store(0x10000U | (unsigned(r->left) << 8) | r->right);
    }
  }

  unsigned take_rumble(unsigned seat) noexcept {
    return seat < motors_.size() ? motors_[seat].exchange(0) : 0U;
  }

  auto decoder_name() const -> std::string_view override {
    return "PeaSyo4Desk native media bridge";
  }

  // Called on the consumer thread, never the session thread.
  std::vector<MediaPacket> drain() {
    std::lock_guard<std::mutex> lock(mutex_);

    std::vector<MediaPacket> result;
    result.reserve(packets_.size());

    while (!packets_.empty()) {
      result.push_back(std::move(packets_.front()));
      packets_.pop_front();
    }

    queued_bytes_ = 0;
    return result;
  }

  std::uint64_t video_received() const {
    return video_received_.load();
  }

  std::uint64_t audio_received() const {
    return audio_received_.load();
  }

  std::uint64_t video_drops() const {
    return video_drops_.load();
  }

  std::uint64_t audio_drops() const {
    return audio_drops_.load();
  }

  std::uint64_t audio_lock_misses() const { return audio_lock_misses_.load(); }
  std::uint64_t video_lock_misses() const { return video_lock_misses_.load(); }
  std::uint64_t audio_packet_limit() const { return audio_packet_limit_.load(); }
  std::uint64_t video_packet_limit() const { return video_packet_limit_.load(); }
  std::uint64_t audio_byte_limit() const { return audio_byte_limit_.load(); }
  std::uint64_t video_byte_limit() const { return video_byte_limit_.load(); }

  std::uint64_t description_drops() const {
    return description_drops_.load();
  }

  std::uint64_t feedback_received() const {
    return feedback_received_.load();
  }

 private:
  bool enqueue(MediaPacket packet, std::size_t size) {
    // Never wait for Electron or a consumer holding the lock.
    std::unique_lock<std::mutex> lock(
        mutex_, std::try_to_lock);

    // Record the first failed condition only. A try_lock miss can be spurious.
    const bool video = packet.kind == MediaKind::video || packet.kind == MediaKind::video_gap;
    const bool audio = packet.kind == MediaKind::audio;
    if (!lock.owns_lock()) {
      if (audio) ++audio_lock_misses_;
      if (video) ++video_lock_misses_;
      return false;
    }
    if (packets_.size() >= max_packets_) {
      if (audio) ++audio_packet_limit_;
      if (video) ++video_packet_limit_;
      return false;
    }
    if (size > max_bytes_ || queued_bytes_ > max_bytes_ - size) {
      if (audio) ++audio_byte_limit_;
      if (video) ++video_byte_limit_;
      return false;
    }

    queued_bytes_ += size;
    packets_.push_back(std::move(packet));
    return true;
  }

  const std::size_t max_packets_;
  const std::size_t max_bytes_;

  std::array<std::atomic<unsigned>, 2> motors_{};
  std::mutex mutex_;
  std::deque<MediaPacket> packets_;
  std::size_t queued_bytes_{};

  std::atomic<std::uint64_t> video_received_{0};
  std::atomic<std::uint64_t> audio_received_{0};
  std::atomic<std::uint64_t> video_drops_{0};
  std::atomic<std::uint64_t> audio_drops_{0};
  std::atomic<std::uint64_t> audio_lock_misses_{0};
  std::atomic<std::uint64_t> video_lock_misses_{0};
  std::atomic<std::uint64_t> audio_packet_limit_{0};
  std::atomic<std::uint64_t> video_packet_limit_{0};
  std::atomic<std::uint64_t> audio_byte_limit_{0};
  std::atomic<std::uint64_t> video_byte_limit_{0};
  std::atomic<std::uint64_t> description_drops_{0};
  std::atomic<std::uint64_t> feedback_received_{0};
};

}  // namespace peasyo_coop
