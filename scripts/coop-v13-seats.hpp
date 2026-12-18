#pragma once
#include <iostream>

namespace coop13 {
// A new join must be backed by a new callback. Removing a local seat
// clears the port immediately, so that alone cannot prove a leave.
struct Trial {
  unsigned target, requests{}, joins{}, p1{}, p2{}, removals{}, leaves{};
  unsigned join_base{}, leave_base{};
  long long since{};
  enum class Phase { start, waiting, holding, settling, done, failed };
  Phase phase{Phase::start};
  explicit Trial(bool cycle) : target(cycle ? 2u : 1u) {}

  template<class Owner, class State>
  void tick(Owner& owner, long long ms, const State& neutral) {
    if (owner.refused_events()) phase = Phase::failed;
    switch (phase) {
      case Phase::start:
        if (owner.p2_joined()) { phase = Phase::failed; return; }
        join_base = owner.joined_events();
        if (!owner.request_p2()) { phase = Phase::failed; return; }
        ++requests;
        phase = Phase::waiting;
        break;
      case Phase::waiting:
        if (owner.joined_events() <= join_base || !owner.p2_joined()) return;
        ++joins;
        if (owner.send(0, neutral)) ++p1;
        if (owner.send(1, neutral)) ++p2;
        since = ms;
        phase = Phase::holding;
        break;
      case Phase::holding:
        if (!owner.p2_joined()) { phase = Phase::failed; return; }
        if (ms - since < 1500) return;
        leave_base = owner.left_events();
        if (!owner.remove_p2()) { phase = Phase::failed; return; }
        ++removals;
        since = ms;
        phase = Phase::settling;
        break;
      case Phase::settling:
        if (ms - since < 2500) return;
        if (owner.left_events() > leave_base) ++leaves;
        if (p1 != joins || p2 != joins || owner.p2_joined()) phase = Phase::failed;
        else phase = joins == target ? Phase::done : Phase::start;
        break;
      default: break;
    }
  }

  bool passed() const { return phase == Phase::done; }
  void report() const {
    std::cout << "P2_REQUESTS_ACCEPTED=" << requests
              << "\nP2_JOIN_ROUNDS=" << joins
              << "\nP1_NEUTRAL_SENDS=" << p1
              << "\nP2_NEUTRAL_SENDS=" << p2
              << "\nP2_REMOVALS_REQUESTED=" << removals
              << "\nP2_LEAVE_WINDOWS_WITH_EVENT=" << leaves
              << "\nSEAT_TRIAL_COMPLETE=" << (passed() ? "YES" : "NO") << '\n';
  }
};

inline bool test() {
  struct Fake {
    unsigned joins{}, leaves{}, routes{}, refused{};
    bool up{};
    unsigned joined_events() const { return joins; }
    unsigned left_events() const { return leaves; }
    unsigned refused_events() const { return refused; }
    bool p2_joined() const { return up; }
    bool request_p2() { return true; }
    bool remove_p2() { up = false; return true; }
    bool send(unsigned seat, int) { routes = routes * 10 + seat + 1; return up; }
  } fake;
  Trial trial(true);
  for (int i = 0; i < 2; ++i) {
    trial.tick(fake, 0, 0);
    fake.up = true;
    trial.tick(fake, 50, 0);
    if (trial.joins != static_cast<unsigned>(i)) return false;
    ++fake.joins;
    trial.tick(fake, 100, 0);
    trial.tick(fake, 1600, 0);
    if (i == 1) ++fake.leaves;
    trial.tick(fake, 4100, 0);
  }
  Trial denied(false);
  fake.refused = 1;
  denied.tick(fake, 0, 0);
  return trial.passed() && trial.leaves == 1 && trial.removals == 2 &&
         fake.routes == 1212 && denied.phase == Trial::Phase::failed;
}
}  // namespace coop13
