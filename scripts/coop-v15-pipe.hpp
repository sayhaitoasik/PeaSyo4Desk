#pragma once
#include "coop-v15-channel.hpp"
#include <chrono>
#include <thread>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#else
#include <poll.h>
#include <unistd.h>
#endif

namespace coop15 {
inline void read_all(unsigned char* data, unsigned size) {
  while(size) {
#ifdef _WIN32
    int n=_read(0,data,size);
#else
    auto n=::read(0,data,size);
#endif
    if(n<=0) throw std::runtime_error("parent closed");
    data+=n; size-=static_cast<unsigned>(n);
  }
}
inline bool available() {
#ifdef _WIN32
  DWORD n=0;
  if(!PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE),nullptr,0,nullptr,&n,nullptr))
    throw std::runtime_error("parent closed");
  return n>0;
#else
  pollfd fd{0,POLLIN,0};
  return ::poll(&fd,1,0)>0;
#endif
}
inline void write_all(Bytes data) {
  while(!data.empty()) {
#ifdef _WIN32
    auto n=_write(1,data.data(),static_cast<unsigned>(data.size()));
#else
    auto n=::write(1,data.data(),data.size());
#endif
    if(n<=0) throw std::runtime_error("output closed");
    data=data.subspan(static_cast<std::size_t>(n));
  }
}
inline void frame(unsigned char tag, Bytes payload={}) {
  if(payload.size()>9*1024*1024) throw std::runtime_error("oversize frame");
  unsigned char header[5]{tag};
  put(header+1,static_cast<std::uint32_t>(payload.size()));
  write_all(header);write_all(payload);
}
inline void event(unsigned char tag,std::uint32_t token) {
  unsigned char data[4];put(data,token);frame(tag,data);
}
inline Bytes view(const std::vector<std::byte>& data) {
  return {reinterpret_cast<const unsigned char*>(data.data()),data.size()};
}

template<class State,class Owner,class Bridge>
int run(Owner& owner, Bridge& media) {
  using namespace std::chrono_literals;
  using Phase=typename Owner::SessionState;
  const auto timeout=std::chrono::steady_clock::now()+75s;
  Seats<State> seats;
  bool connected=false,stopped=false;
  std::array<unsigned char,16> previous{};
  auto format=[&](const auto& a) {
    if(!a.channels || !a.rate || !a.frame_size) return;
    std::array<unsigned char,16> data{};
    put(data.data(),a.channels);put(data.data()+4,a.bits);
    put(data.data()+8,a.rate);put(data.data()+12,a.frame_size);
    if(previous!=data) {frame('H',data);previous=data;}
  };
  while(!stopped) {
    const auto phase=owner.phase();
    if(phase==Phase::ended || phase==Phase::leaving) break;
    if(!connected && phase==Phase::playing) {connected=true;frame('C');}
    if(!connected && std::chrono::steady_clock::now()>=timeout) break;
    seats.poll(owner,event);
    // Drain before accepting a new join. A queued P2 frame must carry the
    // old join token or be discarded while the seat is vacant.
    for(unsigned seat=0;seat<2;++seat) {
      const auto v=media.take_rumble(seat);
      if(!v || !connected || (seat && !seats.joined)) continue;
      std::array<unsigned char,7> motors{};
      put(motors.data(),seat ? seats.token : 0U);
      motors[4]=static_cast<unsigned char>(seat);
      motors[5]=static_cast<unsigned char>((v>>8)&255U);
      motors[6]=static_cast<unsigned char>(v&255U);
      frame('M',motors);
    }
    for(int i=0;i<32 && available();++i) {
      Command c{};read_all(c.data(),64);
      if(c[0]=='Q') {stopped=true;break;}
      if(!connected) throw std::runtime_error("early command");
      seats.command(c,owner,event);
    }
    if(stopped) break;
    for(const auto& p:media.drain()) {
      using Kind=decltype(p.kind);
      if(p.kind==Kind::description && p.description) format(p.description->audio);
      if(p.kind==Kind::video_gap) frame('G');
      if(p.kind==Kind::video) {
        if(p.hevc) throw std::runtime_error("unexpected codec");
        if(p.profile_changed && !p.is_profile_header && !p.profile_header.empty())
          frame('V',view(p.profile_header));
        if(!p.bytes.empty()) frame('V',view(p.bytes));
      }
      if(p.kind==Kind::audio && !p.voice) {
        format(p.audio_format);
        if(!p.audio_format_change && !p.bytes.empty()) {
          if(p.raw_pcm) throw std::runtime_error("expected Opus");
          frame('A',view(p.bytes));
        }
      }
    }
    std::this_thread::sleep_for(2ms);
  }
  if(connected && owner.phase()==Phase::playing) {
    owner.send(0,State{});
    if(seats.joined) owner.send(1,State{});
    if(seats.token) owner.remove_p2();
  }
  owner.shutdown();
  frame('Q');
  return stopped?0:12;
}
}
