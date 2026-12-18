#pragma once
#include <charconv>
#include <string_view>
#include <stdexcept>
namespace coop12 {
struct Options {
  std::string_view mode = "media";
  int seconds = 10, height = 720, fps = 30, kbps = 6000;
};
inline int number(std::string_view s, int low, int high) {
  int n = 0;
  auto result = std::from_chars(s.data(), s.data()+s.size(), n);
  if (result.ec != std::errc{} || result.ptr != s.data()+s.size() ||
      n < low || n > high) throw std::invalid_argument("range");
  return n;
}
inline Options parse(std::string_view mode, std::string_view duration,
                     std::string_view height, std::string_view fps,
                     std::string_view kbps) {
  if (mode!="connection" && mode!="media" && mode!="p1" && mode!="p2" && mode!="dual" && mode!="cycle" && mode!="sticks")
    throw std::invalid_argument("mode");
  Options o{mode,number(duration,2,60),number(height,720,1080),
            number(fps,30,60),number(kbps,1000,30000)};
  if ((o.height!=720 && o.height!=1080) || (o.fps!=30 && o.fps!=60))
    throw std::invalid_argument("profile");
  if ((mode=="dual" && o.seconds<10) || (mode=="cycle" && o.seconds<20))
    throw std::invalid_argument("duration");
  if(mode=="sticks" && o.seconds<20) throw std::invalid_argument("sticks duration");
  return o;
}
inline bool test() {
  if (parse("media","10","720","30","6000").seconds!=10) return false;
  try { parse("p2","0","720","30","6000"); }
  catch (const std::invalid_argument&) { return true; }
  return false;
}
}
