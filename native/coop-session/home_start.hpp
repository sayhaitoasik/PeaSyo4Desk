#pragma once

#include "native/coop-session/session_owner.hpp"

#include "libchiaking/detail/play/play.hpp"
#include "libchiaking/detail/play/preferences.hpp"
#include "libchiaking/detail/media/media_sink.hpp"

#include <memory>
#include <utility>

namespace peasyo_coop {

enum class HomeStartResult {
  ready,
  missing_player,
  missing_console,
  already_active,
  refused_by_core,
  adoption_failed,
  started
};

/*
 * V11.4: Typed PS4 home-session startup bridge.
 *
 * The caller must own and keep alive:
 *   - ChiakiNg / Play
 *   - SessionOwner
 *   - MediaSink
 *   - Platform and persistent stores
 *
 * Start and shutdown are serialized on a control thread.
 * Never call this from a SessionEvents callback.
 */
class HomeSessionLauncher {
 public:
  using Play = libchiaking::play::Play;
  using Player = libchiaking::users::PsUser;
  using Console = libchiaking::consoles::Console;
  using Preferences = libchiaking::play::Preferences;
  using MediaSink = libchiaking::media::MediaSink;

  static constexpr HomeStartResult validate(
      bool has_player,
      bool has_console,
      bool already_active) noexcept {
    if (already_active)
      return HomeStartResult::already_active;

    if (!has_player)
      return HomeStartResult::missing_player;

    if (!has_console)
      return HomeStartResult::missing_console;

    return HomeStartResult::ready;
  }

  static HomeStartResult start(
      Play& play,
      SessionOwner& owner,
      std::shared_ptr<Player> player,
      std::shared_ptr<Console> console,
      Preferences preferences,
      MediaSink& media) {

    const auto validation = validate(
        static_cast<bool>(player),
        static_cast<bool>(console),
        owner.attached());

    if (validation != HomeStartResult::ready)
      return validation;

    /*
     * Actual libchiaking connection creation API.
     * This returns a session while it is connecting.
     * Console authentication and stream negotiation
     * occur asynchronously on its session thread.
     */
    auto result = play.start_on_console(
        std::move(player),
        std::move(console),
        std::move(preferences),
        media,
        owner.events());

    if (!result)
      return HomeStartResult::refused_by_core;

    auto session = std::move(result.value());

    if (!owner.adopt(session)) {
      // Never discard an active Session without an
      // orderly shutdown on the control thread.
      session->leave(
          libchiaking::play::Leave::disconnect);
      session->wait_until_ended();

      return HomeStartResult::adoption_failed;
    }

    return HomeStartResult::started;
  }
};

}  // namespace peasyo_coop
