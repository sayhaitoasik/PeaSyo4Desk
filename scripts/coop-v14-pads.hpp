#pragma once
#define SDL_MAIN_HANDLED
#include <SDL.h>
#include <chrono>
#include <iostream>
#include <thread>
#include <utility>
#include <cstdint>

namespace coop14 {
using State = peasyo_coop::NativeState;
using Clock = std::chrono::steady_clock;
inline void line(const char* label) { std::cout << label << std::endl; }
inline int direction(int x) { return x < -18000 ? -1 : x > 18000 ? 1 : 0; }

// Two separate full states. No button or motion data can cross the live boundary.
inline State horizontal(int x) {
  State s{};
  if (x < -9000 || x > 9000) s.left_x = static_cast<std::int16_t>(x);
  return s;
}

struct Pair {
  SDL_GameController* pads[2]{};
  bool started{};
  int x[2]{}, buttons[2]{};
  Pair() = default;
  Pair(const Pair&) = delete;
  Pair& operator=(const Pair&) = delete;
  ~Pair() {
    for (auto* p : pads) if (p) SDL_GameControllerClose(p);
    if (started) SDL_Quit();
  }
  bool read() {
    SDL_PumpEvents();
    SDL_FlushEvents(SDL_FIRSTEVENT, SDL_LASTEVENT);
    for (int i=0;i<2;++i) {
      auto* p=pads[i];
      if (!SDL_GameControllerGetAttached(p)) return false;
      x[i]=SDL_GameControllerGetAxis(p, SDL_CONTROLLER_AXIS_LEFTX);
      buttons[i]=(SDL_GameControllerGetButton(p, SDL_CONTROLLER_BUTTON_A)?1:0) |
                 (SDL_GameControllerGetButton(p, SDL_CONTROLLER_BUTTON_B)?2:0);
    }
    return true;
  }
  bool centered() const {
    return !buttons[0] && !buttons[1] && !horizontal(x[0]).left_x && !horizontal(x[1]).left_x;
  }
  bool wait(int step) {
    using namespace std::chrono_literals;
    const auto until=Clock::now()+15s;
    int stable=0, previous=-1;
    while(Clock::now()<until) {
      if(!read()) return false;
      int first=0;
      bool ok=centered();
      if(step==1) {
        first=buttons[0]==1?0:1;
        ok=buttons[first]==1 && buttons[1-first]==2 &&
           !horizontal(x[0]).left_x && !horizontal(x[1]).left_x;
      } else if(step==2 || step==3) {
        const int expected=step==2?-1:1;
        ok=direction(x[0])==expected && direction(x[1])==-expected &&
           !buttons[0] && !buttons[1];
      }
      if(!ok || first!=previous) stable=0;
      previous=first;
      if(ok && ++stable>=40) {
        if(step==1 && first==1) std::swap(pads[0],pads[1]);
        return true;
      }
      std::this_thread::sleep_for(10ms);
    }
    return false;
  }
  bool assign() {
    SDL_SetMainReady();
    SDL_SetHint("SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS","1");
    SDL_SetHint("SDL_JOYSTICK_HIDAPI_PS4","1");
    if(SDL_Init(SDL_INIT_GAMECONTROLLER)!=0) return false;
    started=true;
    int count=0;
    for(int i=0;i<SDL_NumJoysticks();++i) {
      if(!SDL_IsGameController(i)) continue;
      auto* pad=SDL_GameControllerOpen(i);
      if(!pad) continue;
      const auto pid=SDL_GameControllerGetProduct(pad);
      if(SDL_GameControllerGetVendor(pad)!=0x054c ||
         (pid!=0x09cc && pid!=0x05c4 && pid!=0x0ba0)) {
        SDL_GameControllerClose(pad);
        continue;
      }
      if(count>=2) { SDL_GameControllerClose(pad); return false; }
      pads[count++]=pad;
    }
    if(count!=2) return false;
    const auto a=SDL_JoystickInstanceID(SDL_GameControllerGetJoystick(pads[0]));
    const auto b=SDL_JoystickInstanceID(SDL_GameControllerGetJoystick(pads[1]));
    if(a<0 || b<0 || a==b) return false;
    line("PAD_STEP=RELEASE");
    if(!wait(0)) return false;
    line("PAD_STEP=P1_CROSS_P2_CIRCLE");
    if(!wait(1)) return false;
    line("PAD_STEP=RELEASE");
    if(!wait(0)) return false;
    line("PAD_STEP=ASSIGNED");
    return true;
  }
  bool local() {
    if(!assign()) return false;
    for(int step=2;step<=3;++step) {
      line(step==2?"PAD_STEP=P1_LEFT_P2_RIGHT":"PAD_STEP=P1_RIGHT_P2_LEFT");
      if(!wait(step)) return false;
      line("PAD_STEP=RELEASE");
      if(!wait(0)) return false;
    }
    line("V14_LOCAL_PADS_PASS");
    return true;
  }
};

struct Route {
  int previous[2]{};
  unsigned sent[2]{}, neutral{}, opposite{};
  bool ready{}, failed{};
  template<class Owner> void tick(Owner& owner, Pair& pair) {
    if(!pair.read()) { failed=true; return; }
    if(!ready && !pair.centered()) return;
    for(unsigned i=0;i<2;++i) {
      const auto s=horizontal(pair.x[i]);
      if(ready && s.left_x==previous[i]) continue;
      if(!owner.send(i,s)) { failed=true; return; }
      previous[i]=s.left_x;
      if(s.left_x) ++sent[i];
    }
    if(!ready) line("PAD_STEP=STICKS_LIVE");
    ready=true;
    const int d=direction(previous[0]);
    if(d && direction(previous[1])==-d) opposite |= d<0 ? 1u : 2u;
  }
  template<class Owner> void stop(Owner& owner) {
    for(unsigned i=0;i<2;++i) if(owner.send(i,State{})) ++neutral;
    std::cout << "P1_AXIS_SENDS=" << sent[0] << "\nP2_AXIS_SENDS=" << sent[1]
              << "\nOPPOSITE_MASK=" << opposite << "\nFINAL_NEUTRALS=" << neutral << std::endl;
  }
  bool passed() const { return ready && !failed && opposite==3 && neutral==2 && sent[0] && sent[1]; }
};

inline bool test() {
  const auto a=horizontal(-32768), b=horizontal(32767);
  return a.left_x==-32768 && b.left_x==32767 && !a.buttons && !b.buttons &&
         horizontal(9000).left_x==0 && horizontal(-9000).left_x==0 &&
         direction(a.left_x)==-1 && direction(b.left_x)==1;
}
}
