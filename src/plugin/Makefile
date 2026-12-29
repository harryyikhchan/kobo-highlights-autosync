# Build inside the kobuild Qt6 SDK (ghcr.io/nicoverbruggen/kobuild:qt6-v0.5.3,
# digest-pinned in build.sh) or any environment with the
# arm-kobo-linux-gnueabihf toolchain + Qt 6.5.2 on PATH.
CROSS_COMPILE ?= arm-kobo-linux-gnueabihf-
CXX := $(CROSS_COMPILE)g++
STRIP := $(CROSS_COMPILE)strip
MOC ?= moc
PKG_CONFIG ?= pkg-config

QT_CFLAGS := $(shell $(PKG_CONFIG) --cflags Qt6Core Qt6Gui)
QT_LIBS := $(shell $(PKG_CONFIG) --libs Qt6Core Qt6Gui)

CXXFLAGS += -std=gnu++17 -O2 -fPIC -pthread -Wall -Wextra \
            -ffunction-sections -fdata-sections $(QT_CFLAGS) 
LDFLAGS += -shared -pthread -ldl -Wl,--no-undefined \
           -Wl,-rpath,/usr/local/Kobo -Wl,--gc-sections

all: libkoboautosync.so

plugin.moc: plugin.cc plugin.json
	$(MOC) $(QT_CFLAGS)  $< -o $@

libkoboautosync.so: plugin.cc logic.h plugin.moc
	$(CXX) $(CXXFLAGS) plugin.cc -o $@ $(LDFLAGS) $(QT_LIBS)

# Firmware 6.x: Kobo.tgz extracts under /usr/local/Kobo, plugin only.
Kobo.tgz: libkoboautosync.so
	$(STRIP) libkoboautosync.so
	tar czf Kobo.tgz --owner=root --group=root --mode="u=rwX,go=rX" \
	    --transform="s,libkoboautosync.so,imageformats/libkoboautosync.so," \
	    libkoboautosync.so

kobo: Kobo.tgz

clean:
	rm -f libkoboautosync.so Kobo.tgz plugin.moc

.PHONY: all kobo clean
