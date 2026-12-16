#include "libchiaking/detail/controllers/controller_state.hpp"
#include "libchiaking/detail/controllers/seat_number.hpp"
#include "libchiaking/detail/kakusan/values.hpp"

#include <cstdint>
#include <iostream>

int main() {
    using namespace libchiaking;

    const auto seat0 = controllers::SeatNumber::create(0);
    const auto seat1 = controllers::SeatNumber::create(1);

    if (!seat0 || !seat1 ||
        seat0->index() != 0 ||
        seat1->index() != 1) {
        std::cerr << "FAIL: independent seat identifiers\n";
        return 1;
    }

    controllers::ControllerInput p1;
    controllers::ControllerInput p2;

    p1.state().buttons =
        static_cast<std::uint32_t>(
            controllers::ControllerButton::cross);

    p1.state().gyro_x = 0.125F;
    p1.state().left_x = -1000;

    p2.state().buttons =
        static_cast<std::uint32_t>(
            controllers::ControllerButton::moon);

    p2.state().left_x = 1040;
    p2.state().right_y = -254;

    auto touch = p2.start_touch(100, 200);

    if (!touch) {
        std::cerr << "FAIL: native touch API\n";
        return 2;
    }

    if (p1.state().buttons == p2.state().buttons ||
        p1.state().left_x == p2.state().left_x ||
        p1.state().gyro_x != 0.125F ||
        p2.state().right_y != -254) {
        std::cerr << "FAIL: independent controller data\n";
        return 3;
    }

    p2.stop_touch(*touch);

    kakusan::Refusal refusal{
        kakusan::Refusal::Kind::no_free_seat
    };

    if (refusal.code() != 10) {
        std::cerr << "FAIL: Kakusan refusal model\n";
        return 4;
    }

    std::cout << "V10_NATIVE_SMOKE_PASS\n";
    std::cout << "P1_SEAT=" << int(seat0->index()) << "\n";
    std::cout << "P2_SEAT=" << int(seat1->index()) << "\n";
    std::cout << "P1_BUTTONS=" << p1.state().buttons << "\n";
    std::cout << "P2_BUTTONS=" << p2.state().buttons << "\n";
    std::cout << "KAKUSAN_REFUSAL=" << refusal.name() << "\n";

    return 0;
}
