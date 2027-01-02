# Administration of the servers of a cluster, phase 4 (certificates, OpenBao in view): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the lifetimes and extra names of the CA of a cluster change by pull request, and the console shows what the CA issued and how OpenBao is.

**Architecture:** the path of phase 2: the platform portal opens a pull request with `ca.json`, the host checks and publishes it, and the core server applies it every 5 minutes and reports. The same report carries the certificates and the state of OpenBao, which nobody can change from here.

**Tech Stack:** Python 3 (standard library) and bash in `opennebula` and `refresquito-images`; TypeScript and React in `backstage-app`.

**Spec:** `docs/superpowers/specs/2027-01-02-cluster-servers-certificates-openbao-design.md` (approved 2027-01-02).

## What the trial and the reading settled

Tried with the step-ca 0.31.0 of the image (same sha256) and step 0.30.6, 2027-01-02:

1. The log line of each certificate has `provisioner="NAME (kid)"`, `sans="map[dns:[a b]]"`, `serial`, `subject`, `valid-from`, `valid-to`. It also has
   the whole certificate and the one-time token of the request (`ott`): **neither leaves the parser**.
2. A request longer than the maximum gets 403 ("more than the authorized maximum"). Confirmed: a shorter maximum breaks renewals.
3. **With a wrong `ca.json`, a reload fails and step-ca goes on with the old one, and `/health` says `ok`.** At the next restart it would not start. So "applied" is
   read from `GET /provisioners` (the claims it serves), never from `/health`.
4. A certificate lasts one minute more than asked (the start is moved back). Lengths are compared with one hour of margin.

Changes to the spec that follow from the reading (rulings):

- **A shorter maximum also waits while the list is young.** A new VM starts with an empty list, so it cannot know what is in use. cert-manager renews at two thirds of the life: the list is
  complete after two thirds of the maximum in force, plus one day (61 days for 90). The report gives the date. A longer maximum, the default and the names apply at once.
- **The names of the certificates do not go through port 8445.** That service is for people and may be off, and the platform portal cannot read there for another cluster. The host writes `topology.json` for
  each cluster: the names go only in the one of that cluster and in those of the admin programmes of `[console]`. The others get numbers.
- **"Two tabs" are two panels** in the section of the core server, as the one of Keycloak: the page has no tabs.
- Extra names are also refused when the internal DNS has a record for them: it is then a VM or an alias.

## Global Constraints

- File `configuration/server-config/<zone>-<programme>/ca.json`; fields `zone`, `program`, `component` = `ca`, `default_days`, `max_days`, `extra_names`, `requested_by`, `requested_at`. Unknown key: refused.
- `max_days` 7–90, `default_days` 1–`max_days`, each optional (30 and 90 without it). `extra_names`: 16 at most, lower case, no wildcard, under `<zone>.<programme>.<domain>`.
- Names refused: `platform` and all under it; first label under the programme `config`, `iam`, `ca`, `secrets`, `backup`, `jump`, `keycloak`, `bao`, `openbao`, or starting with `vm-`; the aliases of `[servers]`; any name with a record.
- Only the provisioner `cert-manager` is changed. Without it (no `core-ca` yet): `waiting`.
- Report 256 KiB, 500 certificates, names 253 characters. No certificate body, token, key, secret or policy text in report, journal or `topology.json`.
- No credential that writes in OpenBao. `core-backup` gets `read` on policies and on the end date of `bootstrap`, nothing more.
- A core server with an older image, or a cluster without core, works as today. Code and docs in English; console in English and Spanish. Nothing is merged, published or deployed by this plan.

## Review Focus

1. The journal is rotated or emptied between two runs: nothing is counted twice, and the page says since when the list counts.
2. Power cut between writing `ca.json` and the reload: the next run finishes or goes back; step-ca starts at boot in both cases.
3. `core-ca` and the pull at the same moment: one waits for the other, and neither loses the change of the other.
4. Somebody edited `ca.json` by hand: only the claims and the template of `cert-manager` are touched.
5. OpenBao is sealed for weeks: each run is quick, the certificates still work, and the last known data of OpenBao is not shown as of now.

---

### Task 1: The file and its check (opennebula)

**Files:** Modify `configuration/serverconfig.py`, `test_serverconfig.py`, `server-config/README.md`.

**Interfaces:** Produces `ca_errors(doc, zone, program) -> list[str]`, in `ERRORS["ca"]`; `COMPONENTS = ("backup", "ca")`; `name_problem(name, zone, program) -> str | None`. The domain is not in the file: the check takes what follows `<zone>.<programme>.` as it comes, and Task 2 compares it with the one of the host.

- [ ] **Step 1: failing tests.** The file of the spec gives `[]`, and so does one without lifetimes or names. One error naming the field for each: `max_days` 6, 91, `true`; `default_days` 0, or greater than `max_days` (also when the maximum is the one by default); 17 names; a name twice; `*.x`, `X`, another programme, `platform.…`, `a.platform.…`, `bao.…`, `vm-nato-sirtap-core-0.…`; an unknown key.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** `python3 test_serverconfig.py` passes, the tests of backup and keycloak without a change. **Step 5:** commit.

### Task 2: Published, reported and shown per cluster (opennebula)

**Files:** Modify `gateways.py`, `gateway_server.py`, `servers.py`, `topology.py` and their tests.

**Interfaces:** Consumes Task 1. Produces `GET /ca.json`, `POST /ca/report` for the common address of the core; `SERVERS = ("backup", "keycloak", "ca")`, `OWNERS["ca"] = "core"`; `gateway_server.ca_report(raw) -> dict | None`; `ca_numbers(report) -> dict`; `topology.for_cluster(data, net, p) -> dict` (a copy; it never changes `data`). In `topology.json`, server `core`: `"ca": {"result", "detail", "at", "digest", "settings": {"default_days", "max_days", "extra_names"}, "since", "total", "ending", "intermediate_end", "waits_until"?, "certificates"?: [{"name", "others", "by", "from", "to", "blocks"?}]}` and `"openbao": {"state", "since", "last_copy", "cert_end", "bootstrap_end"?, "policies"?: {"differ": [names], "other": [names]}, "unknown"?: text}`.

Report of the server: `{"v": 1, "digest", "result", "detail", "ca": {…}, "openbao": {…}}`. `state` is `uninitialized`, `sealed`, `open` or `silent`. The key `config` of the core (Keycloak) stays as it is.

- [ ] **Step 1: failing tests.** The core gets its file; backup, a node and the core of another programme get 403. A name of another domain, of an alias of `[servers]` or with a record in the DNS: refused, and the last good file goes on. A report with a wrong certificate row loses that row, one that is not a report is 400. `topology.json` of cluster A has the names of A and numbers of B; that of the admin programme has both; `topology.html` has none. A backup or Keycloak report is as before.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** all host tests pass (`test_jump.py` has two failures of before). **Step 5:** commit.

### Task 3: Lifetimes and names in the provisioner (refresquito-images)

**Files:** Create `hardening/roles/core/files/calib.py`; modify `refresquito-core-ca-provisioner`, `tasks/main.yml`, `tests/unit/test_core_ca_provisioner.py`.

**Interfaces:** Produces in `calib.py` (moved from the command, which imports it): `gate_template(domain, extra=()) -> str`; `settings_of(ca, name) -> {"default_days", "max_days", "extra_names"} | None`; `with_settings(ca, name, domain, default_days, max_days, extra) -> dict`; `apply(paths, name, new, ca_url) -> None` (writes, reloads, waits until `/provisioners` serves the claims and the template is the one written; else puts the file before back, reloads and raises `Failed`); `LOCK = /run/refresquito-core-ca.lock`, taken by both programs.

- [ ] **Step 1: failing tests.** With extra names, the template takes exactly those and not `x.<extra>`; a dot in a name is a dot. `with_settings` changes only the claims and template of that provisioner. `core-ca` again keeps lifetimes and names; with `--rotate` too. A CA that still serves the old claims after the reload: the file before is back, byte for byte, and `Failed`.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** the new tests and those of before pass. **Step 5:** commit.

### Task 4: The list of certificates (refresquito-images)

**Files:** Create `hardening/roles/core/files/issued.py`, `tests/unit/test_core_issued.py`, `tests/unit/fixtures/step-ca.log` (real lines of the trial, without token or certificate).

**Interfaces:** Produces `parse(line) -> Issued | None` with `Issued(name, others, by, serial, start, end)`; `update(state, lines, now) -> state`; `read_journal(cursor) -> (lines, cursor)` (`journalctl -u refresquito-step-ca -o json --after-cursor`); `longer_than(state, days, now) -> list[Issued]`; `complete_from(state, max_days) -> float`. State in `/srv/core/stepca-issued.json` (root 0600): `{"v": 1, "since", "cursor", "rows"}`.

- [ ] **Step 1: failing tests.** The real lines, one of ACME, one with quotes and spaces, one cut in half and one 403. The same serial twice is one. A renewal takes the place of the one before (same names, same provisioner). Ended more than 30 days ago: out. A cursor that the journal no longer has: it reads what there is and `since` stays. A damaged state: a new one, with `since` = now. `longer_than` with 90 days and one minute against 90: none. `complete_from` for 90 days: 61 days after `since`.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** they pass. **Step 5:** commit.

### Task 5: The state of OpenBao (refresquito-images)

**Files:** Create `hardening/roles/core/files/baostate.py`, `tests/unit/test_core_baostate.py`; modify `refresquito-core-openbao-setup`, `tests/unit/test_openbao_setup.py`.

**Interfaces:** Produces `look(bao, folder, now) -> dict` (the `openbao` of Task 2). `POLICIES["core-backup"]` gains `read` and `list` on `sys/policies/acl` and below, `list` on `auth/approle/role/bootstrap/secret-id`, `update` on `auth/approle/role/bootstrap/secret-id-accessor/lookup`. `since` is when this server first saw the present state, kept in `/srv/core/openbao-backup/seen.json`.

- [ ] **Step 1: failing tests.** Each of the four states. Sealed: no sign-in is tried and nothing of before is given as present. Credential without the new policy (403): `unknown` says `run core-secrets`, and the state still comes. A changed policy is in `differ`, a foreign one in `other`, `default` and `root` in neither. The token is revoked on every path. With the real OpenBao 2.7.4: `core-backup` gets 403 when it reads `platform/data/x`, writes a policy, destroys a secret-id or makes one.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** they pass. **Step 5:** commit.

### Task 6: The pull of the core (refresquito-images)

**Files:** Create `refresquito-ca-pull` with its `.service` and `.timer`, `tests/unit/test_core_ca_pull.py`; modify `net-90-refresquito-core`, `tasks/main.yml`, `site-core.yml`, `serverconfig.{py,lock}`, `docs/core.md`, `versions.env` (0.1.9).

**Interfaces:** Consumes Tasks 1 and 3 to 5. The address is `CORE_CONFIG_URL` with `ca.json` in place of `keycloak.json`. State `/srv/core/stepca-config.json`. It shares with `refresquito-keycloak-pull` only what is the same (`take`, `read_env`, the address check), in `pulllib.py`.

- [ ] **Step 1: failing tests.** No file (404 `no file`): 30, 90 and no names. 403, 503, silence or a broken file: nothing changes. A shorter maximum waits with a longer certificate (its name in `blocks`) or a young list (`waits_until`), **while the names and the default of the same file apply**; it applies alone later. No provisioner: `waiting`, with `core-ca` in the text. Cut between write and reload: the next run repairs it. OpenBao silent or sealed does not make the result of the CA worse. The report has no `ott`, certificate or policy text.
- [ ] **Step 2:** they fail. **Step 3:** implement; guard, AIDE and no `__pycache__` as in 0.1.8. **Step 4:** all tests of core pass, those of Keycloak without a change. **Step 5:** commit.

### Task 7: In a VM with the image (refresquito-images)

**Files:** Create `tests/smoke-in-vm-core-ca-config.sh`.

- [ ] **Step 1:** build 0.1.9 (one VM at a time; ask the other sessions first).
- [ ] **Step 2:** with the real service of the host on loopback: an extra name is signed and its neighbour refused; a shorter maximum waits and the 90-day renewal still works; with the clock of the list moved back it applies; a `ca.json` that step-ca does not take goes back and the CA starts after a restart; `core-ca` again keeps all; OpenBao in its states, and after `openbao-setup`; a reboot with the host stopped; the same data disk in a new VM. No denial of the unit.
- [ ] **Step 3:** the three tests of 0.1.8 on this image. Evidence and docs. **Step 4:** commit.

### Task 8: Backend of the console (backstage-app)

**Files:** Modify `packages/backend/src/plugins/{clusterZone,serverConfig,cluster}.ts` and tests; `plugins/console/src/zone.ts`.

**Interfaces:** Consumes the shapes of Task 2. Produces `ClusterServer.ca?: CaState`, `ClusterServer.openbao?: BaoState`; `caErrors(doc, zone, program)`; `changeCa(view, files, pulls, ask, user) -> ConfigFile | string`; `POST /infra/servers/ca { zone, program, default_days, max_days, extra_names, base }`, slug `servercfg-<zone>-<programme>-ca`. The pull request says who asked, before and after, and, for a shorter maximum, what it waits for.

- [ ] **Step 1: failing tests.** An unknown field or a wrong type of the report is left out, and a missing figure is never 0. The rules of Task 1 with the same cases. `base` older than git, an open request on the same file, a cluster without core or with an image that does not report: refused with its reason. Readers do not get `detail`.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** tests, types and **lint of the changed packages** pass. **Step 5:** commit.

### Task 9: The panels Certificates and OpenBao (backstage-app)

**Files:** Create `plugins/console/src/components/serversAdmin/{CertificatesPanel,OpenBaoPanel}.tsx` with tests, `plugins/console/src/caAdmin.ts` with test; modify `ServersAdminPage.tsx`, `i18n` (en, es).

**Interfaces:** Consumes Task 8. Produces `<CertificatesPanel zone program state file pulls editable onDone />`, `<OpenBaoPanel state />`, `endsSoon(row, now)` (less than a third of its life left).

- [ ] **Step 1: failing tests.** Certificates: what ends soon first; since when it counts; "500 of N" when there are more; numbers only when the names did not come; the form only when `editable`; a shorter maximum says before sending what it waits for; "applied" only when the digest is the one of git. OpenBao: sealed says what stops, what goes on, and the commands; not initialised, silent, `unknown`; **no button in any state**. No report: "—", never green. Every text in both languages.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** tests, types and lint pass. **Step 5:** commit.

### Task 10: Review and live test

- [ ] **Step 1:** one review of the three branches by a fresh reviewer; one pass of fixes, each with a test that failed first.
- [ ] **Step 2:** the owner decides on push, pull requests, merge, image, `core-secrets` again and deployment, each one asked for. The host goes first: a server of before never asks for `/ca.json`.
- [ ] **Step 3:** on a cluster: an extra name signed through cert-manager, a longer and a shorter maximum, OpenBao sealed and opened by its holders, and the two pages in a browser.
