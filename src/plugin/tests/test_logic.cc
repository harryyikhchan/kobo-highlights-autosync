// Host unit tests for logic.h. Build: g++ -std=c++17 -I../src test_logic.cc -o /tmp/test_logic && /tmp/test_logic
#include <cassert>
#include <cstdio>
#include "logic.h"
using namespace autosync;

static Inputs base() {
    Inputs in{};
    in.now = 100000;
    in.last_attempt = 0;
    in.db_mtime = 90000;
    in.last_db_seen = 80000;
    in.wifi_up = true;
    in.wake_event = false;
    in.enabled = true;
    return in;
}

int main() {
    assert(decide(base()) == Action::RunSync);
    { auto in = base(); in.enabled = false; assert(decide(in) == Action::None); }
    { auto in = base(); in.db_mtime = in.last_db_seen; assert(decide(in) == Action::None); }
    { auto in = base(); in.last_attempt = in.now - 60; assert(decide(in) == Action::None); }
    { auto in = base(); in.db_mtime = in.now - 30; assert(decide(in) == Action::None); }  // settle
    { auto in = base(); in.db_mtime = in.now - 30; in.wake_event = true;
      assert(decide(in) == Action::RunSync); }  // wake bypasses settle
    { auto in = base(); in.wifi_up = false; assert(decide(in) == Action::ConnectWifi); }
    { auto in = base(); in.db_mtime = 0; assert(decide(in) == Action::None); }
    assert(detect_wake(3600, 30));
    assert(!detect_wake(31, 30));
    assert(!detect_wake(30, 30));
    assert(boot_loop(3) && !boot_loop(2));
    std::printf("all logic tests passed\n");
    return 0;
}
