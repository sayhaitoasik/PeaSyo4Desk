// In-memory fake console for the real pipe loop. No networking or credential files.
#include "coop-v15-pipe.hpp"
#include <optional>
#include <cstdlib>
struct State {
  std::uint32_t buttons{};
  std::uint8_t l2{},r2{};
  std::int16_t left_x{},left_y{},right_x{},right_y{};
  float gyro_x{},gyro_y{},gyro_z{},accel_x{},accel_y{},accel_z{},orient_x{},orient_y{},orient_z{},orient_w{1};
};
struct Audio {unsigned channels=2,bits=16,rate=48000,frame_size=480;};
struct Description {Audio audio;};
struct Packet {
  enum class Kind{description,video,video_gap,audio} kind{};
  std::optional<Description> description;
  bool hevc{},profile_changed{},is_profile_header{},voice{},raw_pcm{},audio_format_change{};
  std::vector<std::byte> bytes,profile_header;
  Audio audio_format;
};
template<std::size_t N> std::vector<std::byte> bytes(const char (&buf)[N]) {
  auto p=reinterpret_cast<const std::byte*>(buf);
  return {p,p+N-1};
}
struct Bridge {
  bool sent{};
  unsigned joined{}, delivered{}, first{};
  unsigned take_rumble(unsigned seat) {
    if(!seat && !first++) return 0x1ff11U;
    if(seat && joined!=delivered){ delivered=joined; return 0x10000U|joined; }
    return 0;
  }
  std::vector<Packet> drain(){
    if(sent) return {};
    sent=true;
    Packet h,g,v,a;
    h.description.emplace();
    g.kind=Packet::Kind::video_gap;
    v.kind=Packet::Kind::video;
    // Generated blue 64x48 H.264 keyframe and 10 ms stereo Opus test tone.
    v.profile_changed=true;
    v.profile_header=bytes(
      "\x00\x00\x00\x01\x67\x42\xc0\x0a\xda\x11\xec\x04\x40\x00\x00\x03"
      "\x00\x40\x00\x00\x0f\x23\xc4\x89\xa8\x00\x00\x00\x01\x68\xce\x0f"
      "\xc8");
    v.bytes=bytes(
      "\x00\x00\x01\x65\x88\x84\x3a\x11\x8a\x00\x02\x31\x71\xc0\x00\x43"
      "\xca\x38\x00\x08\x05\xc9\xc9\xc9\xd7\x5d\x75\xd7\x5d\x75\xe0");
    a.kind=Packet::Kind::audio;
    a.bytes=bytes(
      "\xf4\xb5\x29\x7e\x60\x48\x47\xcf\xe1\xe4\xa4\x30\x9c\x79\x7d\x2c"
      "\x68\x9f\x1e\x3b\x4b\x77\x07\x6d\x06\x62\x96\x30\xa6\x69\x75\xe1"
      "\x1b\x5f\xde\x9a\xee\x81\x9f\xd4\x46\xbb\x7c\xac\x77\x47\xc7\xdd"
      "\xa5\xe9\xbd\x3d\x25\x05\x9e\x89\xb3\x26\xfa\xf9\xef\xc8\x69\x12"
      "\xe1\xeb\x33\x36\x9a\x82\x67\x6d\xf9\xf5\xe0\x67\xfe\x01\xe7\x2c");
    Packet voice=a;
    voice.voice=true;
    return {h,g,v,voice,a,a,a,a};
  }
};
struct Owner {
  enum class SessionState {playing,leaving,ended};
  Bridge* media{};
  unsigned joins{},removals{};
  bool up{},one{};
  unsigned verified{};
  SessionState phase(){return SessionState::playing;}
  bool request_p2(){if(up) return false;up=true;++joins;if(media)media->joined=joins;return true;}
  bool remove_p2(){if(!up)return false;up=false;++removals;return true;}
  bool p2_joined(){return up;}
  unsigned joined_events(){return joins;}
  unsigned refused{},resets{};
  Owner* port_snapshot(){return this;}
  void reset_p2(){++resets;up=false;}
  unsigned refused_events(){return refused;}
  unsigned left_events(){return 0;}
  bool send(unsigned seat,State s){
    if(!seat && s.left_x==-32768 && s.gyro_z==1.25f && s.l2==42) one=true;
    if(seat==1 && up && s.left_x==32767 && s.left_y==-2345 &&
       s.right_x==4567 && s.right_y==-32768 && s.buttons==0xffff &&
       s.l2==77 && s.r2==203 && s.gyro_x==-1.5f && s.gyro_y==2 &&
       s.gyro_z==-3.25f && s.accel_x==0.25f && s.accel_y==-0.75f &&
       s.accel_z==0.5f && s.orient_w==1 && joins==verified+1) ++verified;
    return !seat || up;
  }
  void shutdown(){
    if(!one || verified!=2 || joins!=2 || removals!=2 || up) std::exit(19);
    coop15::frame('G');
    coop15::frame('V',std::array<unsigned char,1>{42});
  }
};
int main(int argc,char** argv){
  if(argc!=2 || std::strcmp(argv[1],"--app-session")) return 21;
  std::array<unsigned char,74> start{};
  coop15::read_all(start.data(),74);
  if(std::memcmp(start.data(),"PS15",4) || std::memcmp(start.data()+20,"P4R1",4) ||
     start[4]!=192 || start[7]!=10 || coop15::word(start,8)!=720 ||
     coop15::word(start,12)!=30 || coop15::word(start,16)!=6000) return 22;
  Owner rejected;
  coop15::Seats<State> seats;
  coop15::Command request{};
  request[0]='J';request[4]=1;
  unsigned seen=0;
  auto emit=[&](char tag,unsigned token) {
    if(tag=='R' && token==1) seen|=1;
    if(tag=='J' && token==2) seen|=2;
  };
  seats.command(request,rejected,emit);
  ++rejected.refused;
  seats.poll(rejected,emit);
  seats.poll(rejected,emit);
  if(seen!=1 || rejected.joins!=1) return 23;
  request[4]=2;
  seats.command(request,rejected,emit);
  seats.poll(rejected,emit);
  if(seen!=3 || rejected.resets!=1 || rejected.joins!=2) return 24;
  Owner owner;
  Bridge bridge;
  owner.media=&bridge;
  return coop15::run<State>(owner,bridge);
}
