"""Makes plugins/mailbox-common/src/cases.json: files of a mailbox, and which of them the real library refuses.

    python3 -I scripts/mailbox-cases.py <path to mailboxlib.py>

The console has the rules of mailboxlib.py again in TypeScript, and its tests must answer the same for every case. Run it
again when the library changes. Every key is made up here from a label: nobody has a private half.

A case: texts {part: the file, as text}, refused [parts]. In a text, @FILL@ stands for `fill` letters A. A part is refused
when load() refuses it, or when check() does with the parts that load() accepted. `defaults` is what a field is when a
file does not have it. Every case says here which reason it is about, and the script stops if the library gives another."""
import base64
import copy
import hashlib
import importlib.util
import json
import struct
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "plugins/mailbox-common/src/cases.json"
PRIVATE = "PRIVATE" + " KEY"        # in two pieces, so that nobody takes this file for one that has a key


def library(path):
    sys.dont_write_bytecode = True      # nothing is written next to the library
    spec = importlib.util.spec_from_file_location("mailboxlib", path)
    lib = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(lib)
    return lib


# ---- keys

def octets(label, size):
    return b"".join(hashlib.sha256(f"{label} {i}".encode()).digest() for i in range(size // 32 + 1))[:size]


def ssh(ktype, *fields, inside=None, tail=b"", comment=" made@up"):
    fields = [(inside or ktype).encode(), *fields]
    blob = b"".join(struct.pack(">I", len(f)) + f for f in fields) + tail
    return f"{ktype} {base64.b64encode(blob).decode()}{comment}"


def ed(label, **more):
    return ssh("ssh-ed25519", octets(label, 32), **more)


def ecdsa(size, label="ecdsa", first=b"\4", curve=None, short=0):
    length = {256: 64, 384: 96, 521: 132}[size]
    return ssh(f"ecdsa-sha2-nistp{size}", (curve or f"nistp{size}").encode(), first + octets(label, length - short))


def number(value):
    return value.to_bytes(value.bit_length() // 8 + 1, "big")


def rsa(bits, exponent=65537, label="rsa"):
    n = int.from_bytes(octets(label, bits // 8 + 1), "big") % (1 << (bits - 1)) | 1 << (bits - 1) | 1
    return ssh("ssh-rsa", number(exponent), number(n))


def pgp(body="bWFkZSB1cA==\n=AAAA", head="", kind="PUBLIC KEY BLOCK", end="\n"):
    return f"-----BEGIN PGP {kind}-----\n{head}\n{body}\n-----END PGP {kind}-----{end}"


# ---- files

NAME = {"zone": "nato", "program": "landing", "name": "sftpgo-0"}
ZONE = {"part": "zone", **NAME, "limits_mb": {"sirtap": 40000, "cistest": 20000}}
SIRTAP = {"part": "sirtap", **NAME,
          "users": {"jperez": {"keys": [ed("jperez")]}, "app-orders": {"keys": [ed("app-orders")]}},
          "channels": {"orders": {"quota_mb": 10000, "keep_hours": 72, "members": {"jperez": "w", "app-orders": "r"}}},
          "archive": {"public_key": pgp(), "collector_key": ed("collector"), "outbox_mb": 20000, "keep_days": 1825,
                      "limit_gb": 100}}
CISTEST = {"part": "cistest", **NAME, "users": {"mlopez": {"keys": [ed("mlopez")]}}}
GONE = object()
CASES = []


def case(name, parts, refused=(), fill=0):
    """refused: {part: a piece of the only reason}, or several pieces."""
    texts = {part: data if isinstance(data, str) else json.dumps(data) for part, data in parts.items()}
    CASES.append((name, texts, dict(refused), fill))


def change(data, path, value):
    data = copy.deepcopy(data)
    *way, last = path
    place = data
    for step in way:
        place = place[step]
    if value is GONE:
        del place[last]
    else:
        place[last] = value
    return data


def sirtap(name, path, value, reason=None, fill=0):
    """The file of sirtap with one change, beside a good zone.json."""
    case(name, {"zone": ZONE, "sirtap": change(SIRTAP, path, value)}, {"sirtap": reason} if reason else {}, fill)


def zone(name, path, value, reason=None):
    case(name, {"zone": change(ZONE, path, value)}, {"zone": reason} if reason else {})


def text(name, old, new, reason="not JSON"):
    """The file of sirtap with a piece of its text changed."""
    raw = json.dumps(SIRTAP)
    assert raw.count(old) == 1, name
    case(name, {"zone": ZONE, "sirtap": raw.replace(old, new)}, {"sirtap": reason} if reason else {})


def the_text():
    raw = json.dumps(SIRTAP)
    good, bad = {}, {"sirtap": "not JSON"}
    for name, data, refused in (
            ("nothing", "", bad), ("cut", raw[:-1], bad), ("something after it", raw + "x", bad),
            ("two objects", raw + raw, bad), ("a byte order mark", "\ufeff" + raw, bad),
            ("spaces and line breaks around it", " \r\n\t" + raw + "\n\n", good),
            ("a space that JSON does not know", "\u00a0" + raw, bad), ("a comment", "// x\n" + raw, bad),
            ("with indents", json.dumps(SIRTAP, indent=2), good),
            ("a list", "[]", {"sirtap": "an object"}), ("null", "null", {"sirtap": "an object"}),
            ("a text", '"zone"', {"sirtap": "an object"}), ("no part", "{}", {"sirtap": "an object"}),
            ("part is a number", '{"part": 1}', {"sirtap": "an object"})):
        case(f"text: {name}", {"zone": ZONE, "sirtap": data}, refused)
    text("text: a field twice", '"keep_hours": 72', '"keep_hours": 72, "keep_hours": 72')
    text("text: a field twice, once with an escape", '"keep_hours": 72', '"keep_hours": 72, "keep\\u005fhours": 72')
    text("text: a user twice", '"users": {', '"users": {"jperez": {"keys": []}, ')
    text("text: a comma too many", '"keep_hours": 72,', '"keep_hours": 72,,')
    text("text: a comma at the end", '"limit_gb": 100', '"limit_gb": 100,')
    text("text: single quotes", '"keep_hours"', "'keep_hours'")
    text("text: a tab in a string", '"jperez": "w"', '"jper\tez": "w"')
    text("text: an escape that does not exist", '"jperez": "w"', '"jper\\xez": "w"')
    text("text: a name with an escape is the same name", '"jperez": "w"', '"\\u006aperez": "w"', None)
    for value, reason in (("72.0", "keep_hours"), ("7e1", "keep_hours"), ("72.5", "keep_hours"), ("1e400", "not JSON"),
                          ("NaN", "not JSON"), ("Infinity", "not JSON"), ("072", "not JSON"), ("+72", "not JSON"),
                          ("72.", "not JSON"), (".5", "not JSON"), ("-0", "keep_hours"), ("0x48", "not JSON"),
                          ("9" * 400, "keep_hours"), ("9007199254740993", "keep_hours"), ("[" * 200 + "]" * 200, "keep_hours")):
        shown = value if len(value) < 20 else f"{value[0]}... with {len(value)} letters"
        text(f"text: a number written {shown}", '"keep_hours": 72', f'"keep_hours": {value}', reason)
    text("text: a quota of 10000.0", '"quota_mb": 10000', '"quota_mb": 10000.0', "quota_mb: a quota")
    text("text: a quota of 1e4", '"quota_mb": 10000', '"quota_mb": 1e4', "quota_mb: a quota")
    case("text: a limit of 40000.0", {"zone": json.dumps(ZONE).replace("40000", "40000.0")}, {"zone": "a quota"})


def the_shape(most):
    case("the example", {"zone": ZONE, "sirtap": SIRTAP, "cistest": CISTEST})
    case("nothing at all", {})
    for field in ("zone", "program", "name"):
        zone(f"no {field}", [field], GONE, f"{field}: missing")
        sirtap(f"{field} with a dot", [field], "a.b", f"{field}: missing")
    zone("name of 2 letters", ["name"], "ab")
    zone("name of 32 letters", ["name"], "a" * 32)
    zone("name of 33 letters", ["name"], "a" * 33, "name: missing")
    zone("name that ends in a dash", ["name"], "a-", "name: missing")
    zone("name with a line break at the end", ["name"], "a\n", "name: missing")
    zone("name that is a number", ["name"], 1, "name: missing")
    case("part with a capital", {"Sirtap": {**SIRTAP, "part": "Sirtap"}}, {"Sirtap": "is not a programme name"})
    for field in ("extra", "__proto__", "constructor", "toString", ""):
        zone(f"unknown field {field!r} in zone.json", [field], 1, "unknown field")
        sirtap(f"unknown field {field!r} in a programme", [field], {}, "unknown field")
        sirtap(f"unknown field {field!r} in a user", ["users", "jperez", field], 1, "unknown field")
        sirtap(f"unknown field {field!r} in a channel", ["channels", "orders", field], 1, "unknown field")
        sirtap(f"unknown field {field!r} in the archive", ["archive", field], 1, "unknown field")
    for field in ("users", "channels", "archive"):
        zone(f"{field} in zone.json", [field], {}, "only in the file of a programme")
        for value in (None, [], "x", 0, False):
            sirtap(f"{field} is {value!r}", [field], value,
                   [f"{field}: not an object"] + (["is not a user"] * 2 if field == "users" else []))
    sirtap("limits_mb in a programme", ["limits_mb"], {}, "only in zone.json")
    zone("default_quota_mb in zone.json", ["default_quota_mb"], 1, "homes do not exist")
    sirtap("default_quota_mb in a programme", ["default_quota_mb"], 1, "homes do not exist")
    zone("no limits_mb", ["limits_mb"], GONE, "limits_mb is missing")
    zone("limits_mb is null", ["limits_mb"], None, "not an object")
    zone("limits_mb is a list", ["limits_mb"], [], "not an object")
    zone("no programme", ["limits_mb"], {})
    for value, reason in ((1, None), (0, "a quota"), (-1, "a quota"), (most, None), (most + 1, "a quota"),
                          (True, "a quota"), (None, "a quota"), ("1", "a quota"), ([1], "a quota")):
        zone(f"limit {value!r}", ["limits_mb", "cistest"], value, reason)
    for name in ("zone", "a.b", "", "A", "-a", "__proto__", "a" * 33):
        zone(f"limit of {name!r}", ["limits_mb", name], 1, "is not a programme name")
    zone("limit of 'constructor'", ["limits_mb", "constructor"], 1)


def the_users():
    for name, good in (("a", 1), ("a" * 64, 1), ("a" * 65, 0), ("a.b_c-d", 1), ("a..b", 0), ("..", 0), (".a", 0),
                       ("a.", 0), ("Ana", 0), ("a/b", 0), ("a b", 0), ("a\n", 0), ("\u00f1", 0), ("", 0), ("7", 1),
                       ("constructor", 1), ("__proto__", 0), ("zone", 1), ("../../etc", 0), ("\u202eabc", 0)):
        sirtap(f"user {name!r}", ["users", name], {"keys": [ed("new")]}, None if good else "not a valid user name")
        sirtap(f"channel {name!r}", ["channels", name], {"quota_mb": 1, "members": {}},
               None if good else "not a valid channel name")
    sirtap("user archive-collector", ["users", "archive-collector"], {"keys": [ed("new")]}, "reserved")
    sirtap("channel archive-collector", ["channels", "archive-collector"], {"quota_mb": 1, "members": {}})
    for value in (None, [], "x"):
        sirtap(f"user is {value!r}", ["users", "jperez"], value, "not an object")
        sirtap(f"keys is {value!r}", ["users", "jperez", "keys"], value,
               "has no key" if value == [] else "not a list of keys")
    sirtap("user without keys", ["users", "jperez"], {}, "has no key")
    sirtap("user with quota_mb", ["users", "jperez", "quota_mb"], 1, "homes do not exist")
    sirtap("10 keys", ["users", "jperez", "keys"], [ed(f"k{i}") for i in range(10)])
    sirtap("11 keys", ["users", "jperez", "keys"], [ed(f"k{i}") for i in range(11)], "at most 10 keys")
    case("a programme with nothing", {"zone": ZONE, "sirtap": {"part": "sirtap", **NAME}})


def the_keys():
    x = octets("x", 32)
    long = number(int.from_bytes(octets("rsa", 384), "big") | 1 << 3071)
    b64 = ed("x").split(" ")[1]
    odd = ssh("ssh-ed25519", octets("odd", 32), comment="")      # 51 octets, so it has no padding
    padded = ecdsa(256)
    end = padded.split(" ")[1][-2:]     # the last letter before the "=" has two bits that count for nothing
    other_end = padded.replace(end, chr(ord(end[0]) + 1) + "=")
    keys = [
        ("ed25519", ed("x"), None), ("ecdsa 256", ecdsa(256), None), ("ecdsa 384", ecdsa(384), None),
        ("ecdsa 521", ecdsa(521), None), ("rsa 3072", rsa(3072), None), ("rsa 3071", rsa(3071), "from 3072"),
        ("rsa 2048", rsa(2048), "from 3072"), ("rsa 4096", rsa(4096), None), ("rsa 16384", rsa(16384), None),
        ("rsa 16385", rsa(16385), "from 3072"),
        ("exponent 3", rsa(3072, 3), None), ("exponent 1", rsa(3072, 1), "exponent"),
        ("exponent 4", rsa(3072, 4), "exponent"), ("exponent 2^24 - 1", rsa(3072, 2 ** 24 - 1), None),
        ("exponent 2^24 + 1", rsa(3072, 2 ** 24 + 1), "exponent"),
        ("exponent 2^64 + 1", rsa(3072, 2 ** 64 + 1), "exponent"),
        ("exponent with a zero too many", ssh("ssh-rsa", b"\0\1\0\1", long), "malformed"),
        ("negative exponent", ssh("ssh-rsa", b"\x81", long), "malformed"),
        ("negative exponent of two octets", ssh("ssh-rsa", b"\x80\1", long), "malformed"),
        ("empty exponent", ssh("ssh-rsa", b"", long), "malformed"),
        ("exponent zero", ssh("ssh-rsa", b"\0", long), "malformed"),
        ("negative modulus", ssh("ssh-rsa", b"\3", long[1:]), "malformed"),
        ("rsa with a field too many", ssh("ssh-rsa", b"\3", long, b""), "malformed"),
        ("ed25519 of 31", ssh("ssh-ed25519", x[:31]), "malformed"),
        ("ed25519 of 33", ssh("ssh-ed25519", x + b"x"), "malformed"),
        ("ed25519 with a field too many", ssh("ssh-ed25519", x, b""), "malformed"),
        ("ed25519 with no field", ssh("ssh-ed25519"), "malformed"),
        ("compressed point", ecdsa(256, first=b"\2"), "malformed"), ("short point", ecdsa(256, short=1), "malformed"),
        ("another curve inside", ecdsa(256, curve="nistp384"), "malformed"),
        ("another type inside", ssh("ssh-ed25519", x, inside="ssh-rsa"), "type written"),
        ("cut in a length", ssh("ssh-ed25519", x, tail=b"\0\0"), "truncated"),
        ("cut in a field", ssh("ssh-ed25519", x, tail=b"\0\0\0\5ab"), "truncated"),
        ("a length of 4 GB", ssh("ssh-ed25519", x, tail=b"\xff\xff\xff\xff"), "truncated"),
        ("no comment", ed("x", comment=""), None), ("a comment with spaces", ed("x", comment=" a b  c "), None),
        ("a comment with accents", ed("x", comment=" \u00f1 \U0001f600"), None),
        ("two spaces after the type", ed("x").replace(" ", "  ", 1), "type written"),
        ("a tab after the type", ed("x").replace(" ", "\t", 1), "not an ed25519"),
        ("a space before", " " + ed("x"), "not an ed25519"), ("options before", "restrict " + ed("x"), "not an ed25519"),
        ("a dss key", "ssh-dss " + b64, "not an ed25519"),
        ("a certificate", "ssh-ed25519-cert-v01@openssh.com " + b64, "not an ed25519"),
        ("only the type", "ssh-ed25519", "not an ed25519"), ("empty", "", "not an ed25519"),
        ("empty base64", "ssh-ed25519 ", "type written"),
        ("a line break at the end", ed("x") + "\n", "line break"), ("a carriage return", ed("x") + "\r", "line break"),
        ("a zero", ed("x") + "\0", "line break"), ("two keys", ed("x") + "\n" + ed("y"), "line break"),
        ("a letter that is not base64", "ssh-ed25519 " + b64[:-1] + "_", "not base64"),
        ("a letter that is not ASCII", "ssh-ed25519 " + b64[:-1] + "\u00e9", "not base64"),
        ("a letter too few", "ssh-ed25519 " + b64[:-1], "not base64"),
        ("padding too much", odd + "=", "not base64"), ("a whole group of padding", odd + "====", "not base64"),
        ("three signs of padding", "ssh-ed25519 A===", "not base64"),
        ("no padding", padded.replace("=", ""), "not base64"),
        ("something after the padding", padded.replace("=", "=A"), "not base64"),
        ("the last bits are not zero", other_end, None),
        ("a private key", f"-----BEGIN OPENSSH {PRIVATE}-----\n", "private key"),
        ("a private key in small letters", f"x {PRIVATE.lower()}", "private key"),
        ("a private key of PuTTY", "PuTTY-User-Key-File-3: ssh-ed25519", "private key"),
        ("a comment that says it", ed("x", comment=f" my {PRIVATE.title()}"), "private key"),
        ("a number", 1, "not text"), ("null", None, "not text"), ("a list", [ed("x")], "not text")]
    for name, key, reason in keys:
        sirtap(f"key: {name}", ["users", "jperez", "keys"], [key], reason)
    for name, key, reason in (keys[0], keys[3], keys[5], keys[-2], ("the one of a user", ed("jperez"), "the same key as"),
                              ("the one of a user, with another comment", ed("jperez", comment=""), "the same key as")):
        sirtap(f"collector_key: {name}", ["archive", "collector_key"], key, reason)
    sirtap("the same key twice in a user", ["users", "jperez", "keys"], [ed("x"), ed("x", comment="")], "the same key as")
    sirtap("the same key in two users", ["users", "app-orders", "keys"], [ed("jperez", comment=" other")], "the same key as")
    sirtap("the same key with other last bits", ["users", "jperez", "keys"],
           [padded, other_end], "the same key as")


def the_archive(most, biggest):
    sirtap("no archive with channels", ["archive"], GONE, "archive is mandatory")
    bare = change(SIRTAP, ["archive"], GONE)
    case("no archive, and no channel in channels", {"zone": ZONE, "sirtap": {**bare, "channels": {}}})
    case("an archive and no channels", {"zone": ZONE, "sirtap": change(SIRTAP, ["channels"], GONE)})
    for field, reason in (("public_key", "exactly one"), ("collector_key", "not text"), ("outbox_mb", "a whole number"),
                          ("limit_gb", "a whole number"), ("keep_days", None)):
        sirtap(f"archive without {field}", ["archive", field], GONE, reason)
        sirtap(f"archive with {field} null", ["archive", field], None, reason or "a whole number")
    for field, top in (("keep_days", 3650), ("limit_gb", most // 1024)):
        for value in (1, 0, top, top + 1, True, "1"):
            sirtap(f"{field} {value!r}", ["archive", field], value,
                   None if type(value) is int and 0 < value <= top else "a whole number")
    sirtap("outbox_mb 0", ["archive", "outbox_mb"], 0, "a whole number")
    sirtap("outbox_mb 1", ["archive", "outbox_mb"], 1)
    sirtap("outbox_mb over the most", ["archive", "outbox_mb"], most + 1, "a whole number")
    no_channel = change(change(SIRTAP, ["channels"], GONE), ["archive", "outbox_mb"], most)
    case("outbox_mb at the most", {"zone": change(ZONE, ["limits_mb", "sirtap"], most), "sirtap": no_channel})
    whole = pgp()
    for name, block, reason in (
            ("empty", "", 1), ("not a block", "x", 1), ("spaces around", " \n\t" + whole + "\n ", 0),
            ("spaces that only Unicode knows around", "\u2003\u0085\x1c" + whole + "\u3000", 0),
            ("a byte order mark before", "\ufeff" + whole, 1), ("no line break at the end", pgp(end=""), 0),
            ("line breaks of Windows", whole.replace("\n", "\r\n"), 0),
            ("a comment", pgp(head="Comment: made up\n"), 0),
            ("a comment with accents", pgp(head="Comment: \u00f1\n"), 1), ("two blocks", whole + whole, 1),
            ("another block inside", pgp(body="-----BEGIN X"), 1), ("two ends", whole + "-----END PGP PUBLIC KEY BLOCK-----", 0),
            ("no end", whole.split("-----END")[0], 1), ("text before", "x" + whole, 1), ("text after", whole + "x", 1),
            ("spaces after the first line", whole.replace("BLOCK-----\n", "BLOCK----- \t\n", 1), 0),
            ("spaces before the last line", whole.replace("\n-----END", "\n -----END"), 1),
            ("on one line", whole.replace("\n", " "), 1), ("a message", pgp(kind="MESSAGE"), 1),
            ("nothing in it", "-----BEGIN PGP PUBLIC KEY BLOCK-----\n-----END PGP PUBLIC KEY BLOCK-----", 1),
            ("a list", [whole], 1), ("a control character", pgp(body="a\x07"), 1)):
        sirtap(f"public_key: {name}", ["archive", "public_key"], block, "exactly one" if reason else None)
    for name, block in (("a private block", pgp(kind=f"{PRIVATE} BLOCK")), ("both halves", whole + pgp(kind=f"{PRIVATE} BLOCK"))):
        sirtap(f"public_key: {name}", ["archive", "public_key"], block, "private key")
    room = biggest - len(pgp(body=""))
    sirtap("public_key: 64 KB", ["archive", "public_key"], pgp(body="@FILL@"), fill=room)
    sirtap("public_key: one letter over 64 KB", ["archive", "public_key"], pgp(body="@FILL@"), "exactly one", fill=room + 1)


def the_channels(most):
    orders = ["channels", "orders"]
    for value in (1, 0, -1, most + 1, True, None, "1", [1]):
        sirtap(f"quota_mb {value!r}", [*orders, "quota_mb"], value,
               None if value == 1 and value is not True else "a quota")
    sirtap("no quota_mb", [*orders, "quota_mb"], GONE, "a quota")
    for value in (1, 0, 168, 169, True, None, "72"):
        sirtap(f"keep_hours {value!r}", [*orders, "keep_hours"], value,
               None if type(value) is int and 0 < value < 169 else "a whole number")
    sirtap("no keep_hours", [*orders, "keep_hours"], GONE)
    for value in (100, 99, 1024, 1025, 0, True, None, "100"):
        sirtap(f"max_file_mb {value!r}", [*orders, "max_file_mb"], value,
               None if type(value) is int and 100 <= value <= 1024 else "a whole number")

    def large(name, largest, quota, outbox, reason=None):
        data = change(change(SIRTAP, [*orders, "max_file_mb"], largest), [*orders, "quota_mb"], quota)
        case(f"large files: {name}", {"zone": ZONE, "sirtap": change(data, ["archive", "outbox_mb"], outbox)},
             {"sirtap": reason} if reason else {})
    large("just enough", 1024, 2112, 1088)
    large("quota one short", 1024, 2111, 1088, "at least 2112")
    large("outbox one short", 1024, 2112, 1087, "at least 1088")
    large("both one short", 1024, 2111, 1087, ["at least 2112", "at least 1088"])
    large("101, just enough", 101, 266, 165)
    large("101, quota one short", 101, 265, 165, "at least 266")
    large("101, outbox one short", 101, 266, 164, "at least 165")
    large("100 needs nothing", 100, 1, 1)
    large("the quota is wrong already", 1024, 0, 1088, "a quota")
    large("the outbox is wrong already", 1024, 2112, 0, "a whole number")
    many = {f"c{i}": {"quota_mb": 1, "members": {}} for i in range(101)}
    sirtap("101 channels", ["channels"], many, "at most 100 channels")
    del many["c100"]
    sirtap("100 channels", ["channels"], many)
    for value in (None, [], "x"):
        sirtap(f"channel is {value!r}", orders, value, "not an object")
        sirtap(f"members is {value!r}", [*orders, "members"], value, "members is not an object")
    sirtap("no members", [*orders, "members"], GONE, "members is not an object")
    sirtap("members with nobody", [*orders, "members"], {})
    for name in ("nobody", "constructor", "__proto__", "archive-collector", ""):
        sirtap(f"member {name!r} is not a user", [*orders, "members", name], "r", "is not a user")
    for value, good in (("r", 1), ("w", 1), ("rw", 1), ("wr", 0), ("", 0), ("R", 0), (None, 0), (1, 0), (["r"], 0)):
        sirtap(f"permission {value!r}", [*orders, "members", "jperez"], value, None if good else "is r, w or rw")


def all_together(most):
    case("a programme without its file", {"zone": ZONE})
    case("a programme that is not in zone.json", {"zone": change(ZONE, ["limits_mb", "sirtap"], GONE), "sirtap": SIRTAP},
         {"sirtap": "has no limit"})
    case("a programme called constructor that is not in zone.json",
         {"zone": ZONE, "constructor": {**CISTEST, "part": "constructor"}}, {"constructor": "has no limit"})
    case("no zone.json", {"sirtap": SIRTAP, "cistest": CISTEST}, {"sirtap": "has no limit", "cistest": "has no limit"})
    case("zone.json is refused", {"zone": change(ZONE, ["extra"], 1), "sirtap": SIRTAP},
         {"zone": "unknown field", "sirtap": "has no limit"})
    case("a refused programme does not stop the other", {"zone": ZONE, "sirtap": "{", "cistest": CISTEST},
         {"sirtap": "not JSON"})
    for limit, reason in ((30000, None), (29999, "over its limit")):
        case(f"30000 MB in a limit of {limit}",
             {"zone": change(ZONE, ["limits_mb", "sirtap"], limit), "sirtap": SIRTAP}, {"sirtap": reason} if reason else {})
    two = change(SIRTAP, ["channels", "more"], {"quota_mb": 10000, "members": {}})
    case("two channels at the limit", {"zone": ZONE, "sirtap": two})
    case("two channels, one MB over", {"zone": change(ZONE, ["limits_mb", "sirtap"], 39999), "sirtap": two},
         {"sirtap": "over its limit"})
    full = change(SIRTAP, ["channels"], {f"c{i}": {"quota_mb": most, "members": {}} for i in range(100)})
    case("100 channels at the most", {"zone": change(ZONE, ["limits_mb", "sirtap"], most), "sirtap": full},
         {"sirtap": "over its limit"})
    for field in ("zone", "program", "name"):
        case(f"{field} is another in a programme", {"zone": ZONE, "sirtap": {**SIRTAP, field: "other"}, "cistest": CISTEST},
             {"sirtap": f"{field} is not the one"})
    case("the names differ and there is no zone.json", {"sirtap": {**SIRTAP, "name": "other"}, "cistest": CISTEST},
         {"sirtap": ["name is not", "has no limit"], "cistest": ["name is not", "has no limit"]})
    case("the file of another programme", {"zone": ZONE, "cistest": {**SIRTAP, "channels": {}}},
         {"cistest": "this is the file of"})
    case("a programme in the place of zone.json", {"zone": CISTEST, "sirtap": SIRTAP},
         {"zone": "this is the file of", "sirtap": "has no limit"})
    case("zone.json in the place of a programme", {"zone": ZONE, "sirtap": ZONE}, {"sirtap": "this is the file of"})
    same = {"cistest": change(CISTEST, ["users", "mlopez", "keys"], [ed("own"), ed("jperez", comment="")])}
    clash = "the same key is in another programme"
    case("the same key in two programmes", {"zone": ZONE, "sirtap": SIRTAP, **same}, {"sirtap": clash, "cistest": clash})
    collector = change(CISTEST, ["users", "mlopez", "keys"], [ed("collector")])
    case("the key of a collector in another programme", {"zone": ZONE, "sirtap": SIRTAP, "cistest": collector},
         {"sirtap": clash, "cistest": clash})
    case("the same key in two programmes, one of them refused",
         {"zone": ZONE, "sirtap": change(SIRTAP, ["extra"], 1), **same}, {"sirtap": "unknown field"})
    case("two programmes with the same names of users and channels",
         {"zone": ZONE, "sirtap": SIRTAP, "cistest": {**CISTEST, "users": {"jperez": {"keys": [ed("another")]}}}})


def answer(lib, texts):
    """{part: [reasons]} of the library."""
    good, refused = {}, {}
    for part, raw in texts.items():
        try:
            good[part] = lib.load(raw.encode())
        except lib.MailboxError as e:
            refused[part] = e.problems
    return {**refused, **lib.check(good)}


def main():
    path = Path(sys.argv[1])
    lib = library(path)
    the_text()
    the_shape(lib.MAX_MB)
    the_users()
    the_keys()
    the_archive(lib.MAX_MB, lib.MAX_PGP)
    the_channels(lib.MAX_MB)
    all_together(lib.MAX_MB)
    out, names, wrong, bad = [], set(), [], 0
    for name, texts, expected, fill in CASES:
        found = answer(lib, {part: raw.replace("@FILL@", "A" * fill) for part, raw in texts.items()})
        expected = {part: [e] if isinstance(e, str) else e for part, e in expected.items()}
        if name in names or found.keys() != expected.keys() or any(
                len(found[p]) != len(expected[p]) or not all(any(e in f for f in found[p]) for e in expected[p])
                for p in found):
            wrong.append(f"{name}: expected {expected}, the library says {found}")
        names.add(name)
        bad += bool(found)
        lines = [f'    "name": {json.dumps(name)}']
        if fill:
            lines.append(f'    "fill": {fill}')
        inside = ",\n".join(f"      {json.dumps(part)}: {json.dumps(raw)}" for part, raw in texts.items())
        lines.append(f'    "texts": {{\n{inside}\n    }}' if texts else '    "texts": {}')
        lines.append(f'    "refused": {json.dumps(sorted(found))}')
        out.append("  {\n  " + ",\n  ".join(line.replace("\n", "\n  ") for line in lines) + "\n    }")
    if wrong:
        sys.exit("\n".join(wrong))
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    defaults = {"keep_hours": lib.KEEP_HOURS, "keep_days": lib.KEEP_DAYS, "max_file_mb": lib.FILE_MB}
    shown = json.dumps(defaults).replace("{", "{ ").replace("}", " }")
    OUT.write_text(f'{{\n  "library": "{sha}",\n  "defaults": {shown},\n  "cases": [\n  ' + ",\n  ".join(out) + "\n  ]\n}\n")
    print(f"{len(out)} cases, {bad} with a refused part, in {OUT}")


if __name__ == "__main__":
    main()
