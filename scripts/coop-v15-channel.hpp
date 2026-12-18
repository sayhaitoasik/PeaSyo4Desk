#pragma once
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <span>
#include <vector>

// V15: parent sends fixed 64-byte commands, child sends tag + LE32 length + payload.
// No raw C++ object layouts, text logs, registration or host values on stdout.
namespace coop15 {
using Bytes = std::span<const unsigned char>;
using Command = std::array<unsigned char,64>;
inline std::uint32_t word(Bytes bytes, unsigned off=0) {
  std::uint32_t n=0;
  for(unsigned i=0;i<4;i++) n|=std::uint32_t(bytes[off+i])<<(8*i);
  return n;
}
inline void put(unsigned char* p,std::uint32_t n) {
  for(unsigned i=0;i<4;i++) p[i]=static_cast<unsigned char>(n>>(8*i));
}
template<class State> State decode(const Command& c) {
  State s{};
  s.buttons=word(c,8)&0xffffU;
  s.l2=c[12]; s.r2=c[13];
  auto axis=[&](unsigned off) {
    return static_cast<std::int16_t>(unsigned(c[off]) | (unsigned(c[off+1])<<8));
  };
  s.left_x=axis(14); s.left_y=axis(16);
  s.right_x=axis(18); s.right_y=axis(20);
  float* fields[]={&s.gyro_x,&s.gyro_y,&s.gyro_z,&s.accel_x,&s.accel_y,&s.accel_z,
                   &s.orient_x,&s.orient_y,&s.orient_z,&s.orient_w};
  static_assert(sizeof(float)==4);
  for(unsigned i=0;i<10;i++){
    auto bits=word(c,24+4*i);
    std::memcpy(fields[i],&bits,4);
    if(!std::isfinite(*fields[i])) throw std::runtime_error("invalid motion");
  }
  return s;
}

template<class State> struct Seats {
  std::uint32_t token{};
  unsigned refusals{}, left{}, joins{};
  bool joined{};
  template<class Owner,class Emit> void poll(Owner& o,Emit emit) {
    if(!token) return;
    if(o.refused_events()!=refusals || o.left_events()!=left) {
      emit(o.refused_events()!=refusals?'R':'L',token);
      token=0; joined=false;
    } else if(!joined && o.joined_events()!=joins && o.p2_joined()) {
      joined=true; emit('J',token);
    }
  }
  template<class Owner,class Emit> void command(const Command& c, Owner& o,Emit emit) {
    auto id=word(c,4);
    if(c[0]=='J' && id) {
      if(token) {emit('R',id);return;}
      // Only a new physical attachment can reach this branch after refusal.
      // The old native port latches refusal until reset. Do not retry on a timer.
      if(o.refused_events()!=0) {
        if(auto port=o.port_snapshot()) port->reset_p2();
      }
      refusals=o.refused_events(); left=o.left_events(); joins=o.joined_events();
      if(o.request_p2()) token=id;
      else emit('R',id);
    } else if(c[0]=='L' && id) {
      if(id!=token) return;
      if(joined) o.send(1,State{});
      o.remove_p2(); token=0; joined=false;
      // Local cancellation is not a console acknowledgement.
    } else if(c[0]=='I' && c[1]<=1) {
      if(c[1]==1 && (!joined || id!=token)) return;
      if(c[1]==0 && id) throw std::runtime_error("invalid P1 token");
      if(!o.send(c[1],decode<State>(c))) throw std::runtime_error("controller refused");
    } else throw std::runtime_error("invalid command");
  }
};
}
