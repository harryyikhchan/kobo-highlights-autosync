// kobo-autosync: opportunistic auto-trigger for the v1 one-tap sync.
//
// How it loads: this is a Qt image-format plugin (QImageIOPlugin with no
// formats) installed to /usr/local/Kobo/imageformats/ via Kobo.tgz on
// firmware 6.x. Nickel (Qt) scans that directory at startup, which loads
// this .so; a library constructor then starts one detached poll thread.
// This is the same loading mechanism NickelHook-based mods use
// (pgaskin/NickelHook nhplugin.h; Qt6 port: nicoverbruggen/NickelHook
// branch qt6-support, used by the NickelMenu Qt6 fork already installed
// and proven on a Clara BW 6.1.286258). We deliberately do NOT
// hook any Nickel function and do NOT link libnickel: the only private
// symbols touched are the three WirelessWorkflowManager methods below,
// resolved with dlsym at runtime and treated as optional.
//
// Prior art checked 2026-12-26:
// - https://github.com/nicoverbruggen/NickelMenu (Qt6 fork; src/action_cc.cc
//   nickel_wifi action dlsyms WirelessWorkflowManager::sharedInstance /
//   connectWireless / connectWirelessSilently / isAirplaneMode; v1's
//   nickel_wifi autoconnect already works on this device, so these
//   symbols exist on firmware 6.1.286258)
// - https://github.com/open-source-arena/Nickelite (Qt6 NickelHook mod
//   with a 6.1.286258 package; tester success on physical Clara BW)
// - https://github.com/nicoverbruggen/NickelHome (standalone sibling mod
//   coexisting with Qt6 NickelMenu; Kobo.tgz packaging for 6.x)
// - NickelHook.mk (qt6-support): Kobo.tgz extracts under /usr/local/Kobo,
//   plugin at imageformats/<lib>.so, rpath /usr/local/Kobo.
//
// Triggers (poll every 30 s from the detached thread; thread is frozen
// during sleep, so the device is never woken by us):
// - wake/unlock: wall-vs-monotonic clock jump > 120 s between polls
// - Wi-Fi up: a wlan* interface gains an IPv4 address
// - leaving a book / finishing reading: KoboReader.sqlite mtime changed
//   and has been quiet for 3 minutes
// All gated by logic.h decide(): DB changed since last attempt, max one
// attempt per 20 minutes. If Wi-Fi is down (and not airplane mode) we
// ask Nickel to connect silently, at most once per debounce window;
// we never enable ForceWifiOn and never turn Wi-Fi off (Nickel manages
// its own radio lifecycle, same as the manual nickel_wifi autoconnect).
//
// Safety:
// - Opt-in marker: does nothing unless
//   /mnt/onboard/.adds/kobo-sync/auto.enabled exists.
// - Kill switch: /mnt/onboard/.adds/kobo-sync/auto.disabled stops it.
// - Uninstall flag: /mnt/onboard/kobo-autosync_uninstall makes the next
//   load delete this .so and the flag, then stay inert.
// - Boot-loop guard: loads that die before 120 s uptime are counted in
//   .adds/kobo-sync/.auto-boots; 3 within 15 min writes auto.disabled.
// - Overlap: run.sh takes an atomic mkdir lock, shared with the manual
//   Sync Highlights tap, so auto and manual can never run together.
// - The constructor does no I/O beyond flag checks and thread spawn;
//   all work happens in the thread, and sync itself is the proven v1
//   program via run.sh. A crash in our thread cannot corrupt the DB
//   (v1 opens it read-only); worst case Nickel restarts and the
//   boot-loop guard disables us.

#include <QCoreApplication>
#include <QImageIOHandler>
#include <QObject>
#include <QtPlugin>

#include <arpa/inet.h>
#include <dlfcn.h>
#include <ifaddrs.h>
#include <netinet/in.h>
#include <pthread.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "logic.h"

namespace {

const char* kDir = "/mnt/onboard/.adds/kobo-sync";
const char* kDb = "/mnt/onboard/.kobo/KoboReader.sqlite";
const char* kLog = "/mnt/onboard/.adds/kobo-sync/sync.log";

bool exists(const std::string& p) {
    struct stat st;
    return ::stat(p.c_str(), &st) == 0;
}
int64_t mtime_of(const std::string& p) {
    struct stat st;
    return ::stat(p.c_str(), &st) == 0 ? (int64_t)st.st_mtime : 0;
}
void log_line(const char* msg) {
    FILE* f = std::fopen(kLog, "a");
    if (!f) return;
    char ts[32];
    time_t t = time(nullptr);
    struct tm tmv;
    localtime_r(&t, &tmv);
    strftime(ts, sizeof ts, "%Y-%m-%d %H:%M:%S", &tmv);
    std::fprintf(f, "--- %s autosync: %s\n", ts, msg);
    std::fclose(f);
}

// --- persisted attempt state: "<last_attempt> <last_db_seen>" ---
std::string state_path() { return std::string(kDir) + "/.auto-state"; }
void load_state(int64_t& last_attempt, int64_t& last_db_seen) {
    last_attempt = last_db_seen = 0;
    FILE* f = std::fopen(state_path().c_str(), "r");
    if (!f) return;
    long long a = 0, b = 0;
    if (std::fscanf(f, "%lld %lld", &a, &b) == 2) {
        last_attempt = a;
        last_db_seen = b;
    }
    std::fclose(f);
}
void save_state(int64_t last_attempt, int64_t last_db_seen) {
    std::string tmp = state_path() + ".tmp";
    FILE* f = std::fopen(tmp.c_str(), "w");
    if (!f) return;
    std::fprintf(f, "%lld %lld\n", (long long)last_attempt,
                 (long long)last_db_seen);
    std::fclose(f);
    ::rename(tmp.c_str(), state_path().c_str());
}

bool wifi_up() {
    struct ifaddrs* ifa = nullptr;
    if (getifaddrs(&ifa) != 0) return false;
    bool up = false;
    for (struct ifaddrs* p = ifa; p; p = p->ifa_next) {
        if (!p->ifa_addr || p->ifa_addr->sa_family != AF_INET) continue;
        if (std::strncmp(p->ifa_name, "wlan", 4) != 0) continue;
        uint32_t addr = ntohl(((struct sockaddr_in*)p->ifa_addr)->sin_addr.s_addr);
        if (addr != 0 && (addr >> 24) != 127 && (addr >> 16) != 0xA9FE) up = true;
    }
    freeifaddrs(ifa);
    return up;
}

// --- optional Nickel Wi-Fi API, via dlsym, called on the GUI thread ---
// Symbols (mangled) as used by NickelMenu Qt6 fork action_cc.cc:
//   WirelessWorkflowManager::sharedInstance()
//   WirelessWorkflowManager::connectWirelessSilently()
//   WirelessWorkflowManager::isAirplaneMode()
void connect_wifi_silently_gui() {
    using SharedFn = void* (*)();
    using VoidFn = void (*)(void*);
    using BoolFn = bool (*)(void*);
    auto shared = (SharedFn)dlsym(RTLD_DEFAULT,
                                  "_ZN23WirelessWorkflowManager14sharedInstanceEv");
    auto connect = (VoidFn)dlsym(
        RTLD_DEFAULT, "_ZN23WirelessWorkflowManager23connectWirelessSilentlyEv");
    auto airplane = (BoolFn)dlsym(
        RTLD_DEFAULT, "_ZN23WirelessWorkflowManager14isAirplaneModeEv");
    if (!shared || !connect) {
        log_line("wifi symbols not found, skipping silent connect");
        return;
    }
    void* wfm = shared();
    if (!wfm) return;
    if (airplane && airplane(wfm)) {
        log_line("airplane mode on, not connecting wifi");
        return;
    }
    connect(wfm);
    log_line("asked Nickel to connect wifi silently");
}

void request_wifi_connect() {
    // Nickel objects belong to the GUI thread; queue onto qApp if it
    // exists yet, otherwise drop the request (next poll retries after
    // the debounce window, and Wi-Fi-up polling still catches manual
    // connections).
    QCoreApplication* app = QCoreApplication::instance();
    if (!app) return;
    QMetaObject::invokeMethod(app, [] { connect_wifi_silently_gui(); },
                              Qt::QueuedConnection);
}

void run_sync() {
    log_line("triggering run.sh");
    pid_t pid = fork();
    if (pid == 0) {
        // Detach from Nickel's process group so a Nickel restart does
        // not kill an in-flight upload; run.sh's lock prevents overlap.
        setsid();
        execl("/bin/sh", "sh", "/mnt/onboard/.adds/kobo-sync/run.sh",
              (char*)nullptr);
        _exit(127);
    }
    if (pid > 0) {
        int status = 0;
        while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {
        }
    }
}

// --- boot-loop guard ---
// .auto-boots holds one epoch per line for loads not yet proven stable;
// the thread truncates it after 120 s uptime.
bool boot_guard_tripped() {
    std::string path = std::string(kDir) + "/.auto-boots";
    int64_t now = (int64_t)time(nullptr);
    int recent = 0;
    FILE* f = std::fopen(path.c_str(), "r");
    if (f) {
        long long t;
        while (std::fscanf(f, "%lld", &t) == 1)
            if (now - t < 15 * 60) recent++;
        std::fclose(f);
    }
    f = std::fopen(path.c_str(), "a");
    if (f) {
        std::fprintf(f, "%lld\n", (long long)now);
        std::fclose(f);
    }
    return autosync::boot_loop(recent + 1);
}
void mark_stable() {
    std::string path = std::string(kDir) + "/.auto-boots";
    FILE* f = std::fopen(path.c_str(), "w");
    if (f) std::fclose(f);
}

void* poll_thread(void*) {
    // Let Nickel finish booting; also the boot-loop stability window.
    sleep(120);
    mark_stable();
    log_line("autosync active");

    int64_t last_attempt, last_db_seen;
    load_state(last_attempt, last_db_seen);
    struct timespec prev_wall, prev_mono;
    clock_gettime(CLOCK_REALTIME, &prev_wall);
    clock_gettime(CLOCK_MONOTONIC, &prev_mono);

    for (;;) {
        sleep(30);
        struct timespec wall, mono;
        clock_gettime(CLOCK_REALTIME, &wall);
        clock_gettime(CLOCK_MONOTONIC, &mono);
        bool wake = autosync::detect_wake(wall.tv_sec - prev_wall.tv_sec,
                                          mono.tv_sec - prev_mono.tv_sec);
        prev_wall = wall;
        prev_mono = mono;

        bool enabled = exists(std::string(kDir) + "/auto.enabled") &&
                       !exists(std::string(kDir) + "/auto.disabled") &&
                       exists(std::string(kDir) + "/config.json");
        int64_t db = mtime_of(kDb);
        int64_t wal = mtime_of(std::string(kDb) + "-wal");
        if (wal > db) db = wal;

        autosync::Inputs in;
        in.now = wall.tv_sec;
        in.last_attempt = last_attempt;
        in.db_mtime = db;
        in.last_db_seen = last_db_seen;
        in.wifi_up = wifi_up();
        in.wake_event = wake;
        in.enabled = enabled;

        switch (autosync::decide(in)) {
            case autosync::Action::RunSync:
                last_attempt = in.now;
                last_db_seen = db;
                save_state(last_attempt, last_db_seen);
                run_sync();
                break;
            case autosync::Action::ConnectWifi:
                // Stamp the attempt so we ask at most once per window;
                // do NOT stamp last_db_seen, so the poll that sees
                // Wi-Fi up still runs the sync. But decide() debounces
                // on last_attempt, so allow the follow-up by backdating
                // the stamp by (min_interval - 90s): connect gets ~90 s
                // to come up before RunSync becomes due.
                last_attempt = in.now - (20 * 60 - 90);
                save_state(last_attempt, last_db_seen);
                request_wifi_connect();
                break;
            case autosync::Action::None:
                break;
        }
    }
    return nullptr;
}

__attribute__((constructor)) void autosync_init() {
    // Uninstall flag: remove ourselves and stay inert.
    if (exists("/mnt/onboard/kobo-autosync_uninstall")) {
        Dl_info info;
        if (dladdr((void*)&autosync_init, &info) && info.dli_fname)
            ::unlink(info.dli_fname);
        ::unlink("/mnt/onboard/kobo-autosync_uninstall");
        return;
    }
    if (!exists(std::string(kDir) + "/auto.enabled")) return;
    if (exists(std::string(kDir) + "/auto.disabled")) return;
    if (boot_guard_tripped()) {
        FILE* f = std::fopen((std::string(kDir) + "/auto.disabled").c_str(), "w");
        if (f) std::fclose(f);
        log_line("boot-loop guard tripped, autosync disabled");
        return;
    }
    pthread_t th;
    if (pthread_create(&th, nullptr, poll_thread, nullptr) == 0)
        pthread_detach(th);
}

}  // namespace

// Fake image plugin: no formats, exists only so Qt loads the .so.
class KoboAutosyncPlugin : public QImageIOPlugin {
    Q_OBJECT
    Q_PLUGIN_METADATA(IID "org.qt-project.Qt.QImageIOHandlerFactoryInterface"
                      FILE "plugin.json")
public:
    Capabilities capabilities(QIODevice*, const QByteArray&) const override {
        return {};
    }
    QImageIOHandler* create(QIODevice*, const QByteArray& = QByteArray()) const override {
        return nullptr;
    }
};

#include "plugin.moc"
