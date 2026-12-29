// Pure decision logic for kobo-autosync, kept free of Qt/POSIX so it can
// be unit-tested on the host (tests/test_logic.cc).
#pragma once
#include <cstdint>

namespace autosync {

enum class Action { None, ConnectWifi, RunSync };

struct Inputs {
    int64_t now;              // epoch seconds
    int64_t last_attempt;     // epoch of last auto attempt, 0 = never
    int64_t db_mtime;         // mtime of KoboReader.sqlite (+wal), 0 = unknown
    int64_t last_db_seen;     // db_mtime at last attempt, 0 = never
    bool wifi_up;             // a wlan interface has an IPv4 address
    bool wake_event;          // clock jump detected since previous poll
    bool enabled;             // auto.enabled marker present, no disable flag
};

struct Config {
    int64_t min_interval = 20 * 60;  // debounce: at most one attempt / 20 min
    int64_t settle = 3 * 60;         // DB must be quiet this long (finished reading)
};

// Decide what to do on one poll tick.
//
// Rationale:
// - Only act when the DB changed since the last attempt: highlights are
//   written to KoboReader.sqlite, so an unchanged DB means nothing new
//   to upload. (Nickel also writes reading position there; the sync
//   program itself no-ops when there are no new highlights, and the
//   debounce below bounds how often that can happen.)
// - Wake events bypass the settle wait: after sleep the DB is by
//   definition settled, and wake is the moment catch-up is wanted.
// - Without Wi-Fi we ask Nickel to connect silently (once per debounce
//   window, because last_attempt is stamped on ConnectWifi too); the
//   next poll that sees Wi-Fi up will RunSync if still due.
inline Action decide(const Inputs& in, const Config& cfg = Config{}) {
    if (!in.enabled) return Action::None;
    if (in.db_mtime == 0) return Action::None;
    if (in.db_mtime <= in.last_db_seen) return Action::None;  // nothing new
    if (in.now - in.last_attempt < cfg.min_interval) return Action::None;
    if (!in.wake_event && in.now - in.db_mtime < cfg.settle) return Action::None;
    return in.wifi_up ? Action::RunSync : Action::ConnectWifi;
}

// Wake detection: our poll thread is frozen while the device sleeps, so
// wall-clock advancing much more than monotonic time means we slept.
inline bool detect_wake(int64_t wall_delta, int64_t mono_delta) {
    return wall_delta - mono_delta > 120;
}

// Boot-loop guard: count plugin loads that never reached the "stable"
// mark (120 s uptime). Three such loads inside 15 minutes => disable.
inline bool boot_loop(int recent_unstable_boots) {
    return recent_unstable_boots >= 3;
}

}  // namespace autosync
