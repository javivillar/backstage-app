"""Takes Debian packages out of the root of the image: their files and their records, both or none.

They are libraries that only optional modules of Python use (sqlite3, curses, readline, _uuid), or nothing. Debian has no
fix yet for their vulnerabilities, so the way to be without them is not to have them. Backstage has its own SQLite.
"""
import glob
import os
import sys

DROP = ["libsqlite3-0", "libncursesw6", "ncurses-bin", "ncurses-base", "libreadline8t64", "readline-common", "libtinfo6",
        "libuuid1", "libexpat1"]
MODULES = ["_sqlite3", "_curses", "_curses_panel", "readline", "_uuid"]
LIBS = [b"libsqlite3.so", b"libncursesw.so", b"libpanelw.so", b"libmenuw.so", b"libformw.so", b"libtic.so", b"libtinfo.so",
        b"libreadline.so", b"libhistory.so", b"libuuid.so", b"libexpat.so", b"libexpatw.so"]
INFO, STATUS = "/var/lib/dpkg/info/", "/var/lib/dpkg/status"


def users_of_the_libraries():
    for top in ("/usr", "/opt"):
        for folder, _, names in os.walk(top):
            for path in (os.path.join(folder, n) for n in names):
                if os.path.islink(path):
                    continue
                with open(path, "rb") as f:
                    data = f.read() if f.read(4) == b"\x7fELF" else b""
                for lib in LIBS:
                    if lib in data:
                        yield f"{path} needs {lib.decode()}"


for name in MODULES:
    found = glob.glob(f"/usr/lib/python3*/lib-dynload/{name}.cpython-*.so")
    if len(found) != 1:
        sys.exit(f"module {name}: {found}")
    os.remove(found[0])
for name in DROP:
    records = [p for p in glob.glob(INFO + "*") if os.path.basename(p).split(":")[0].rsplit(".", 1)[0] == name]
    lists = [p for p in records if p.endswith(".list")]
    if len(lists) != 1:
        sys.exit(f"package {name}: {lists}")
    for path in open(lists[0]).read().split("\n"):
        if path and (os.path.islink(path) or os.path.isfile(path)):
            os.remove(path)
    for path in records:
        os.remove(path)
    for path in glob.glob(f"/var/lib/dpkg/status.d/{name}*"):
        if os.path.basename(path).removesuffix(".md5sums") == name:
            os.remove(path)
blocks = open(STATUS).read().split("\n\n")
kept = [b for b in blocks if b.split("\n")[0].removeprefix("Package: ") not in DROP]
if len(blocks) - len(kept) != len(DROP):
    sys.exit("the packages of dpkg/status are not the ones expected")
with open(STATUS, "w") as f:
    f.write("\n\n".join(kept))
left = sorted(users_of_the_libraries())
if left:
    sys.exit("still used:\n" + "\n".join(left))
print("taken out:", ", ".join(DROP))
