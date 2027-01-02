# Administration of the servers of a cluster, phase 2 (backup server): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the buckets of the backup server and the copies it keeps are changed by pull request, and the server says what it applied.

**Architecture:** the host checks `configuration/server-config/<zone>-<programme>/backup.json` and publishes it in the https service of the gateways, only for the fixed address of that server. The server asks for it every 5 minutes, checks it again, applies it and sends a report by POST. The key of a new bucket is made on the server and written to OpenBao with the certificate of the server, which cannot read anything there.

**Tech Stack:** Python 3 (standard library) and bash in `opennebula` and `refresquito-images`; TypeScript, React and MUI in `backstage-app`.

**Spec:** `docs/superpowers/specs/2026-12-31-cluster-servers-admin-design.md` (sections 1, 2, 3, 5, 5b and 7).

## What the reading and the spike changed in the design

1. **OpenBao, tried on 2026-12-31** (`docs/superpowers/spikes/2026-12-31-openbao-write-only.sh`, OpenBao 2.7.3): with the certificate sign-in, limited to the name of the backup server, and a policy with `create` and `update` only, it writes a key and gets 403 to read, list or delete it, and to touch any other secret. Another server is refused. With OpenBao sealed the sign-in fails. The certificates of the core CA carry the client use that this needs (seen on nato/cistest).
2. The mount is `platform/`, not `refresquito/`. The keys go to `platform/data/backup-clients/<bucket>`, which the cluster already may read (policy `eso`).
3. **The core image changes too**: `openbao-setup` makes that sign-in. A core server already set up needs `core-secrets` run again by a person with the token. Until then the change is `waiting` and says why.
4. **Fewer copies is not a harmless setting.** The vault exists so that whoever takes the cluster cannot delete the copies, and `main` of `opennebula` is not protected. So the server has a floor and a delay that git cannot lower (Global Constraints).
5. A report does not fit in headers: it is a POST with a JSON body, as the mailbox does.

## Split with the SFTPGo mailbox work (agreed 2026-12-31)

One backup image, 0.1.3, and one channel. **This plan**: pull, check, apply, report, buckets, copies kept, kind programme on the host. **The mailbox plan**: the command `refresquito-backup mailbox report`, its ceilings, `archive*.py`, the Secret with the records, the disk that grows. The host part starts from the branch `mailbox-host` **once it is merged**.

## Global Constraints

- No file, or a host that does not answer: the server stays as it is. Only what the file names is managed. The buckets `velero`, `core`, `secrets` and `mailbox-archive` are of the platform: refused in a file, shown as such.
- Bucket name: `^[a-z0-9][a-z0-9-]{2,40}$`, not `admin` nor `anonymous`. 32 buckets at most.
- `lock_days`: none, or 1 to 1825, always compliance; `vault`: true or false, and false only with a lock. Both are chosen at creation: another value for a bucket that exists is refused.
- A bucket out of the file: its key stops, **its data stays**. In the file again: it gets a new key.
- Copies kept: `daily` 7 to 90, `weekly` 4 to 52. **More applies at once; fewer applies 7 days later**, with the date in the report. The floor and the delay are in the image, not in git nor in the context.
- A key is never in git, a report, the journal, a command line or a file of the server. No key: the bucket is `waiting`, never "ok".
- Report: 256 KiB at most. Unknown fields are dropped. Texts are cut to 500 printable ASCII characters.
- Files: 64 KiB at most. Code, comments and docs in English; texts of the console in English and Spanish.
- Nothing is merged, published, registered or deployed by this plan: each is asked for.

## Review Focus

1. OpenBao fails between making the bucket and saving its key: the next run gives the bucket a new key; nobody is left with a bucket without a key and an "ok".
2. A file goes back to an older version that lacks a bucket: only its key stops, and the title of the pull request says so.
3. The clock of the server jumps: the 7 days of a reduction are not shortened (they are counted from the first run that saw it, and a clock that goes forward more than a day between two runs starts them again).
4. Two runs at once (timer and a person): one waits for the lock; no bucket is made twice.
5. The server is recreated on its data disk: its state is on that disk, so buckets already there are neither refused nor given new keys.

---

### Task 1: The file and its check (opennebula)

**Files:** Create `configuration/serverconfig.py`, `configuration/test_serverconfig.py`, `configuration/server-config/README.md`.

**Interfaces:**
- Produces: `backup_errors(doc: dict, zone: str, program: str) -> list[str]`; `load(directory: Path) -> dict[tuple[str, str, str], dict]` (zone, programme, component; a bad file is `{"_error": str}`); `RESERVED = ("velero", "core", "secrets", "mailbox-archive")`. `serverconfig.py` imports nothing of the host: the image carries a copy (Task 6).

```json
{ "zone": "nato", "program": "sirtap", "component": "backup",
  "copies": { "daily": 14, "weekly": 8 },
  "buckets": [ { "name": "journal-compliance", "lock_days": 1825, "vault": true } ],
  "requested_by": "user:default/javi", "requested_at": "2026-12-31T10:00:00Z" }
```

- [ ] **Step 1: failing tests** in `test_serverconfig.py`: the file above gives `[]`; one error naming the field for each of: `velero` as a bucket, `Ab`, a name twice, 33 buckets, `lock_days` 0, 1826 and `true`, `vault: false` without a lock, `daily` 6 and 91, `weekly` 3 and 53, an unknown key, zone or programme other than the directory. No message repeats more than 60 characters of a value.
- [ ] **Step 2:** `python3 test_serverconfig.py` fails with `ModuleNotFoundError`.
- [ ] **Step 3:** implement. A boolean is not a number. Files are read as in `gateways._read` (never a link, 64 KiB).
- [ ] **Step 4:** it passes. **Step 5:** commit.

### Task 2: Published only for its server (opennebula, on top of `mailbox-host`)

**Files:** Modify `gateways.py`, `gateway_server.py`, `reconcile.py` and their tests.

**Interfaces:**
- Produces: `published/servers.json` = `{"<zone>/<programme>": {"backup": "<address>"}}` (common network), `published/<zone>/<programme>/backup.json`; `GET /backup.json`.

- [ ] **Step 1: failing tests.** The address of the backup server gets 200 and its ETag, then 304. A node, a pod, the jump server and the backup server of another programme get 403. A programme never gets `m2m.json` nor `mailbox.json`, and a landing never `backup.json`. No file in git: 404 `no file`, and the server keeps what it has. A bad file: the last good one goes on being served and the problem is in `status.json`. `servers.json` damaged: 503.
- [ ] **Step 2:** they fail. **Step 3:** the client is found first in `servers.json` by its exact address, then by `clients.json` as today; every existing test stays green without a change.
- [ ] **Step 4:** `test_gateways.py`, `test_gateway_server.py`, `test_mailboxes.py`, `test_reconcile.py` pass. **Step 5:** commit.

### Task 3: The report (opennebula)

**Files:** Modify `gateway_server.py`, `topology.py`, `console_servers.py` and their tests.

**Interfaces:**
- Consumes: `servers.json`. Produces: `POST /backup/report`, 204; `reports/server_<zone>_<programme>_backup.json`; in `topology.json`, inside the server `backup`: `"config": {"digest", "result", "detail", "at", "pending": [...], "copies": {...}, "buckets": [...], "alerts": [...]}`.

```json
{ "v": 1, "applied": "<sha256 or none>", "result": "ok|refused|failed|waiting", "detail": "",
  "pending": [ { "what": "copies", "daily": 7, "weekly": 4, "at": "2027-01-07T10:00:00Z" } ],
  "sections": { "backup": { "copies": {}, "buckets": [], "disks": [], "alerts": [] }, "archive": [] } }
```

- [ ] **Step 1: failing tests.** Only the address of the server may send it (403). 256 KiB + 1 gives 413. JSON that is not this shape gives 400 and the report before stays. Unknown fields are dropped. A result that is not one of the four gives 400. **`archive` is never in `topology.json`**; it is handed to `mailboxes.py` as it came. With 32 buckets, `config` takes less than 16 KiB.
- [ ] **Step 2:** they fail. **Step 3:** implement with its own lock, stored by rename, as `store_mailbox`. **Step 4:** they pass. **Step 5:** commit.

### Task 4: The server knows whom to ask (opennebula)

**Files:** Modify `servers.py`, `configuration.py` (rules of the service), `configuration/servers/README.md` and tests.

**Interfaces:** Produces the context `BACKUP_CONFIG_URL=https://config.<zone>.<programme>.<domain>:8444/backup.json` and `BACKUP_OPENBAO_URL=https://secrets.<zone>.<programme>.<domain>:8200`.

- [ ] **Step 1: failing tests.** Both are in the context of a backup server when `[gateways]` is on, and neither when it is off. One rule opens 8444 to the address of the backup server on the common network (/32), only for a programme that has one; it goes when the server is deleted. A programme without a core server has no `BACKUP_OPENBAO_URL`.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** every `configuration/test_*.py` passes. **Step 5:** commit.

### Task 5: The sign-in that only writes (refresquito-images, core)

**Files:** Modify `hardening/roles/core/files/refresquito-core-openbao-setup`, its unit test, `docs/core.md`.

**Interfaces:** Produces the auth method `servers/` (cert), its role `backup`, and the policy `backup-server`: `path "platform/data/backup-clients/*" { capabilities = ["create", "update"] }`.

- [ ] **Step 1: failing tests** against a real OpenBao in a container: the cases of the spike with the mount `platform/`; a second run changes nothing; `--rotate` leaves it as it is; without `--backup-name` nothing of this is made.
- [ ] **Step 2:** they fail. **Step 3:** `openbao-setup --backup-name NAME`: `allowed_dns_sans` = NAME, the root of the programme, `token_type=batch`, 60 s, no default policy. `core-secrets` of the host passes the name when the programme has a backup server.
- [ ] **Step 4:** they pass. **Step 5:** commit.

### Task 6: The server asks, checks and remembers (refresquito-images, backup)

**Files:** Create `hardening/roles/backup/files/refresquito-backup-pull`, `serverconfig.py` (copy, with a `.lock` that a test compares), `refresquito-backup-pull.service`, `.timer` (5 minutes), `tests/unit/test_backup_pull.py`; modify `tasks/main.yml`, `net-90-refresquito-backup`.

**Interfaces:**
- Produces: `/srv/backup/.config/` (root 0700, on the data disk): `current.json`, `buckets.json` (`{name: {"lock_days", "vault", "key": "delivered"|"missing"}}`), `copies.json`, `report.json`. Function `run(host, store, bao, state, now) -> result`, with the three clients passed in, so that tests need no server.

- [ ] **Step 1: failing tests.** 304: nothing is touched. Host down, 403, 503, a redirect, 1 MiB of answer, JSON cut half way: nothing is touched and the last result stays. 404 `no file`: same. A file the check refuses: `refused`, nothing changes. A second run at once: waits for the lock. An empty `BACKUP_CONFIG_URL`: the timer is off.
- [ ] **Step 2:** they fail. **Step 3:** implement; TLS is checked against the root of the context. **Step 4:** they pass. **Step 5:** commit.

### Task 7: Buckets and their keys (refresquito-images, backup)

**Files:** Modify `refresquito-backup-pull`, its test.

**Interfaces:** Consumes `refresquito-backup client add|rekey|remove` (the key is read from its output, in memory). Produces `Bao.ready() -> str | None` (why it cannot be used) and `Bao.put(bucket, access, secret)`.

- [ ] **Step 1: failing tests**, with a store and an OpenBao that are fakes:
  - OpenBao sealed, unreachable or without the sign-in: **no bucket is made**, `waiting` with the reason; the next run with OpenBao ready makes it, with no new file.
  - `put` fails after `client add`: `key: missing`, `failed`; the next run does `client rekey`, writes the new key, and says `ok`.
  - A bucket out of the file: `client remove`, data kept; again in the file: `rekey` and a key delivered.
  - A bucket that exists and is not in `buckets.json`: refused by name, not adopted; the others go on.
  - Another `lock_days` or `vault` for one that exists: refused, nothing changes on it.
  - The secret of the fake is not in the journal, the report, `ps` nor any file of the state.
- [ ] **Step 2:** they fail. **Step 3:** implement: first `Bao.ready()`, then one bucket at a time, and the state is written after each. **Step 4:** they pass. **Step 5:** commit.

### Task 8: Copies kept, with a floor and a delay (refresquito-images, backup)

**Files:** Modify `refresquito-backup-pull`, `refresquito-backup` (`vault_env`), tests.

**Interfaces:** `vault_env` reads `copies.json` over the context. Produces `effective(asked, before, seen, now) -> (daily, weekly, pending)`.

- [ ] **Step 1: failing tests.** 14 to 30 daily: at once. 14 to 7: 14 for 7 days, `pending` with the date, then 7. Back to 14 before the date: the pending one goes. 14 to 7 and then to 10 before the date: the 7 days start again. The clock goes forward 30 days between two runs: they start again. 6 daily in a file that got past the host: refused. `copies.json` damaged: the larger of the context and 14/8. An alert `vault-shrunk` still stops all pruning.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** they pass. **Step 5:** commit.

### Task 9: The report (refresquito-images, backup)

**Files:** Create `hardening/roles/backup/files/refresquito-backup-report`; modify the unit of the pull; test.

**Interfaces:** Consumes `refresquito-backup status --json` and, only if there is a mailbox, `refresquito-backup mailbox report`. Produces the JSON of Task 3.

- [ ] **Step 1: failing tests.** A section whose command fails, takes over 30 s or prints no JSON is left out with a reason, and the others go. No mailbox: no `archive`. 200 records fit in 256 KiB; when they do not, `archive` is left out and says so. The host is down: the report is sent in the next run.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** they pass. **Step 5:** commit.

### Task 10: The console asks for the change (backstage-app, backend)

**Files:** Create `packages/backend/src/plugins/serverConfig.ts` and its test; modify `cluster.ts`, `clusterZone.ts`.

**Interfaces:**
- Produces: `POST /api/cluster/infra/servers/backup { zone, program, copies, buckets, base }`; `GET /infra` adds `serverConfigs: [{ zone, program, component, rev, … }]`; `changeBackup(view, files, pulls, asked, user) -> file | string`; branch `console/servercfg-<zone>-<programme>-backup-…`.

- [ ] **Step 1: failing tests.** The rules of Task 1, with the same cases. Refused: a `base` that is not the `sha` of now, a pull request of that file still open, no backup server, one that never reported. The title says `keeps fewer copies` or `stops the key of <bucket>` when it is so. A read-only portal: refused.
- [ ] **Step 2:** they fail. **Step 3:** implement as `changeJump`. **Step 4:** they pass, with those of the jump. **Step 5:** commit.

### Task 11: The page (backstage-app, console)

**Files:** Create `components/serversAdmin/BackupForm.tsx` and its test; modify `ServerSection.tsx`, `clusterServersAdmin.ts`, `messages/serversAdmin.ts`, `zone.ts` and tests.

**Interfaces:** Consumes `config` of Task 3 and `serverConfigs` of Task 10. Produces `backupDelivery(config, file) -> 'applied' | 'waiting' | 'pending' | 'refused' | 'failed' | 'unknown'`. Unlike the jump, the word here is **Applied**: the server says it.

- [ ] **Step 1: failing tests.** The table shows each bucket with its lock, objects, size, last write and last copy; those of the platform are marked and have no buttons. Fewer copies shows the date from which old copies are deleted **before** the request is made. Taking a bucket out says that its data stays and its key stops. A new bucket shows where its key will be, never the key. An image older than 0.1.3: state only, with the reason. Each situation of 5b.
- [ ] **Step 2:** they fail. **Step 3:** implement; no existing screen changes. **Step 4:** they pass; screenshots at 1440 and 390 px in both languages without errors. **Step 5:** commit.

### Task 12: Tried together

**Files:** Modify `tests/smoke-in-vm-backup.sh`, `docs/backup.md`, `configuration/server-config/README.md`; evidence of the image.

- [ ] **Step 1:** in the VM of the smoke test, with a host service and an OpenBao beside it: make a bucket with a lock, read its key from OpenBao **as the cluster**, write an object with it; take the bucket out and see that the key is refused and the object is there; seal OpenBao, ask for another bucket, see `waiting`, unseal, see it made; search the disk of the VM for the secret keys: not found.
- [ ] **Step 2:** upgrade from a data disk of 0.1.2 with buckets: none changes, and none gets a new key.
- [ ] **Step 3:** build the next core image (0.1.7 is taken: the number is chosen then) and backup 0.1.3, one at a time (memory of the host).
- [ ] **Step 4:** final review of the branches, and the live test when there is a cluster with the three servers.
