# Administration of the servers of a cluster, phase 3 (people and sign-in policy of Keycloak): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** who is in each Keycloak group, and the sign-in policy, are changed by pull request and applied by the core server.

**Architecture:** the portal sends a request to a small service of the host; the reconcile of the host turns it into a pull request and merges the ordinary ones. The host publishes the files of git to the core server, which applies them to its own Keycloak every 5 minutes and reports.

**Tech Stack:** Python 3 (standard library) and bash in `opennebula` and `refresquito-images`; TypeScript and React in `backstage-app`; Helm and bash in `refresquito-services`.

**Spec:** `docs/superpowers/specs/2027-01-02-cluster-servers-keycloak-design.md` (approved 2027-01-02).

## What the spike and the reading settled

1. **The account of the core needs no person** (`docs/superpowers/spikes/2027-01-02-keycloak-keeper.py`, Keycloak 26.8.4, all checks pass): the client `refresquito-bootstrap` makes it in the realm. It reads groups with their tags, adds, removes, ends sessions, counts locked accounts and failed sign-ins, and changes only the fields of the policy that it sends. It gets 403 on `master` and cannot give itself `realm-admin`.
2. So `keycloak-client` of the core keeps the secret of `refresquito-bootstrap` in a file of root until the account is made, and then deletes it. Root of that VM can read it in the database anyway. A core already installed: `core-iam` once more, with an administrator of Keycloak.
3. **The request key travels with `core-iam`**, the command that already carries a credential from the host to the bootstrap. No new command.
4. `GET /groups/<id>/members` also lists service accounts: they are left out by their name, `service-account-*`.
5. A client of a realm can read nothing of OpenBao, and needs nothing of it: OpenBao sealed does not stop this.

## Global Constraints

- Files: `configuration/server-config/<zone>-<programme>/keycloak/groups/<group>.json` and `…/keycloak/sign-in.json`. 64 KiB at most each; 400 groups and 2000 members a group.
- Fields of a group: `component` = `keycloak`, `zone`, `program`, `group`, `approval` (`product`|`person`), `list` (`full`|`shared`), `members`, `requested_by`, `requested_at`. Unknown key: refused.
- `approval: person` forced for `admin`, `backstage-admin`, `cnoe-admin`, `argocd-admin`, `headlamp-admin`, `s3-admins`.
- User names only: no e-mail, full name or secret in git, pull request, report, journal or `topology.json`.
- `sign_in`: `max_failures` 3–10, `lock_minutes` 5–60, `idle_minutes` 5–60, `session_hours` 1–12, `password_length` 12–64. Each optional.
- Requests: 30 pending and 120 an hour per cluster, reason 200 characters, expire after 24 hours. Report 256 KiB.
- The GitHub token is in `/etc/one-red/github-token` (root 0600), only contents and pull requests of `opennebula`. The service open to the clusters never reads it.
- A cluster without core server, or without first files, works exactly as today.
- Code, comments and docs in English; texts of the console in English and Spanish. Nothing is merged, published or deployed by this plan: each is asked for.

## Review Focus

1. GitHub merges and the answer is lost: the next pass finds the pull request of that request id and does not open another.
2. Keycloak fails in the middle of a group: the next pass finishes it; the group is not "ok" before.
3. A group is deleted in Manage › IAM while its file exists: reported as missing, the others go on, and it is not made again.
4. A name with capitals, a dot or `@`: Keycloak keeps names in lower case; the check says so instead of reporting a person that does not exist.
5. Everybody leaves an ordinary group that is not of administrators: an empty list is valid.

---

### Task 1: The files and their check (opennebula)

**Files:** Modify `configuration/serverconfig.py`, `test_serverconfig.py`, `server-config/README.md`.

**Interfaces:** Produces `group_errors(doc, zone, program, group) -> list[str]`; `sign_in_errors(doc, zone, program) -> list[str]`; `keycloak_bundle(directory, zone, program) -> tuple[dict, dict[str, list[str]]]` (the document for the server, and what is wrong by file); `SENSITIVE: tuple[str, ...]`.

The bundle: `{"component": "keycloak", "zone", "program", "groups": {name: {"approval", "list", "members", "digest"}}, "sign_in": {…} | null}`, keys sorted; `digest` is the sha256 of the file.

- [ ] **Step 1: failing tests.** The two files of the spec give `[]`. One error naming the field for each: group other than the file name, unknown key, `approval: product` in `argocd-admin`, a member twice, `Ana`, `service-account-x`, `max_failures` 2, 11 and `true`, `session_hours` 13, `password_length` 11. `members: []` is valid. One bad file leaves the others in the bundle. The same files give the same bytes.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** `python3 test_serverconfig.py` passes, those of backup without a change. **Step 5:** commit.

### Task 2: Published for the core server, and its report (opennebula)

**Files:** Modify `gateways.py`, `gateway_server.py`, `configuration.py` (`gateway_rule`), `servers.py` and their tests.

**Interfaces:** Consumes Task 1. Produces `GET /keycloak.json` and `POST /keycloak/report` for the common address of the core server; `SERVERS = ("backup", "keycloak")`; `servers.json` with `{"backup": ip, "keycloak": ip}`; context `CORE_CONFIG_URL`; `gateways.keycloak_report(net, p) -> dict | None` (with names, root only). In `topology.json`, server `core`: `"config": {"result", "detail", "at", "groups": n, "waiting": n, "differences": n, "locked": n, "failed_sign_ins": n, "held_until"}`.

- [ ] **Step 1: failing tests.** The core gets its file and not the one of backup, and the reverse. A node, a pod and the core of another programme: 403. A bad group file: the last good version of **that group** goes on. No files: 404. A report with an unknown field loses it; with a wrong shape, 400. **No user name of the report is in `topology.json`.** One rule per address.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** every `configuration/test_*.py` passes. **Step 5:** commit.

### Task 3: The service that takes requests (opennebula)

**Files:** Create `configuration/access_server.py`, `test_access_server.py`; modify `configuration.py` (unit `one-red-access.service`, port 8445, rule), `network.toml` (`[access]`, off).

**Interfaces:** Produces `POST /access/request` (202, or 400, 403, 409, 429) and `GET /access/state`; requests in `<state>/requests/<zone>_<programme>/<id>.json`; keys in `/var/lib/one-red/access/keys.json` = `{"<zone>/<programme>": "<sha256>"}`.

```json
{ "id": "<uuid>", "action": "add|remove|sign-in|first|settle", "group": "superset-admin", "username": "ana",
  "asked_by": "luis", "reason": "", "urgent": false, "product_admin": true, "sign_in": null }
```

- [ ] **Step 1: failing tests.** Good key in `Authorization: Bearer`: 202 and one file. Wrong or no key: 403, compared in constant time. The zone in the body is an unknown key: 400. Same id: 202 and still one file. The 31st pending and the 121st in an hour: 429. 64 KiB + 1: 413. `GET /access/state` gives only the state of that cluster. The key is not in the journal. The unit has no path to the token.
- [ ] **Step 2:** they fail. **Step 3:** implement with the limits and the TLS of `gateway_server.py`, moved to a shared place only if it takes no change of its tests. The port is open only to the node networks of programmes with a core server. **Step 4:** they pass. **Step 5:** commit.

### Task 4: From a request to a pull request (opennebula)

**Files:** Create `configuration/access_requests.py`, `githubapi.py` and tests; modify `reconcile.py`.

**Interfaces:** Consumes Tasks 1 to 3. Produces `process(net, state, github, now) -> bool` (something was merged); `GitHub(token, repo).file/branch/commit/pull/find/merge`; `state.json` per cluster: `{"requests": [{"id", "action", "group", "username", "asked_by", "at", "state", "pull", "detail"}], "report": {…}}`, with `state` one of `waiting`, `person`, `merged`, `applied`, `refused`, `expired`. Branch `access/<zone>-<programme>/<group>/<id>`.

- [ ] **Step 1: failing tests**, with a fake GitHub:
  - Ordinary group: pull request and merge, then `main` is taken and published in the same pass.
  - Sensitive, `sign-in`, `first`, `settle`, a group without file, or `product_admin: false`: never merged by the host, `person`.
  - Two requests for one ordinary group: both people are in `main`. One for a group with an open pull request waits; others go on.
  - The pull request is closed without merging: `refused`, and the next one of that group goes.
  - Last administrator by the names of the file and the report: `refused` before any pull request.
  - A difference open in that group: `refused`, "settle it first".
  - GitHub down: `waiting`; after 24 hours `expired`, never done. The answer of a merge is lost: no second pull request.
  - `first` takes groups and people from the report of the core, with `list: shared` for `activepieces-user` and groups of kind `data`.
  - Title and body carry who asked, for whom and why, as plain text: a reason with `@`, a link or a line break does nothing in GitHub. The token is in no error.
- [ ] **Step 2:** they fail. **Step 3:** implement; `reconcile` calls it after `pull` and, when it returns true, pulls and publishes again. A failure here never stops the rest of the reconcile. **Step 4:** every `test_*.py` passes. **Step 5:** commit.

### Task 5: The account of the core (refresquito-images)

**Files:** Modify `refresquito-core-keycloak-client`, `docs/core.md`; create `hardening/roles/core/files/keycloakapi.py`, `tests/unit/test_core_keeper.py`.

**Interfaces:** Produces `/srv/core/keycloak/bootstrap-client` and `/srv/core/keycloak/keeper` (root 0600); `ensure_keeper(api, realm) -> str | None` (why it is not ready); client `refresquito-core-keeper` with `manage-users`, `view-events`, `manage-realm` and the scope `kc-admin-api`.

- [ ] **Step 1: failing tests** against Keycloak 26.8.4 in a container (the cases of the spike): no realm yet: reason, nothing made. Realm made: the account is made and `bootstrap-client` deleted. Second run: nothing changes. The client deleted by hand: a reason that says to run `core-iam` again. 403 on `master`.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** they pass. **Step 5:** commit.

### Task 6: The core asks and reports, and changes nothing (refresquito-images)

**Files:** Create `refresquito-keycloak-pull`, its `.service` and `.timer` (5 minutes), `serverconfig.py` (copy with `.lock`), `tests/unit/test_keycloak_pull.py`; modify `tasks/main.yml`, `net-90-refresquito-core`.

**Interfaces:** Consumes `GET /keycloak.json`, Task 5. Produces `run(config, api, state, now) -> dict`; state in `/srv/core/keycloak/.config/state.json`; the report:

```json
{ "v": 1, "applied": "<sha256 or none>", "result": "ok|refused|failed|waiting", "detail": "", "applies": false, "held_until": null,
  "locked": 0, "failed_sign_ins": 0, "sign_in": {},
  "groups": [ { "name": "superset-admin", "component": "superset-oneke", "kind": "role", "members": ["ana"],
                "state": "ok|waiting|refused|failed|missing|unmanaged", "digest": "", "missing": [], "extra": [], "unknown": [] } ] }
```

- [ ] **Step 1: failing tests.** Host down, 403, 503 or bad JSON: nothing changes. The report has user names and no e-mail. Service accounts and people of a hub are not in `members`, but hub people count as administrators. 145 groups with 20 people each fit in 256 KiB and take less than 60 seconds. With `applies: false` no request that writes is sent.
- [ ] **Step 2:** they fail. **Step 3:** implement, following `refresquito-backup-pull`. **Step 4:** they pass. **Step 5:** commit.

### Task 7: The core applies (refresquito-images)

**Files:** Modify `refresquito-keycloak-pull`, `refresquito-core` (`keycloak-hold`), `docs/core.md`, tests; create `tests/smoke-in-vm-core-keycloak.sh`.

**Interfaces:** Produces `refresquito-core keycloak-hold <1h..24h>|--end`; the realm attribute `refresquito.people` = `git` once the first group is taken over.

- [ ] **Step 1: failing tests**, against the real Keycloak:
  - First time with other live people: `waiting` with the names, nothing changes. With the same: taken over.
  - A new version adds and removes; who is removed loses the session (the refresh token gives 400).
  - Taken out by hand and another group changes: not put back, `missing`.
  - Put by hand in `argocd-admin`: out at the next run; in `superset-editor`: only `extra`; while held, nothing in either.
  - `shared`: only the people who enter or leave the file are touched.
  - The last existing, enabled administrator: that group `refused`, the others applied. Administrators only from a hub: applied.
  - Unknown name: in `unknown`, the rest applied. Keycloak fails after the first of three people: `failed`, and the next run finishes.
  - Policy: only the fields of the file change in the realm.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** unit tests and the VM test pass. **Step 5:** commit.

### Task 8: The key of the cluster (opennebula and refresquito-services)

**Files:** Modify `configuration.py` (`core_iam`, `core_iam_document`) and its test; `bootstrap/lib.sh`, `charts/cnoe-oneke` (ExternalSecret, `backstage-config.yaml`, `values.yaml`), chart tests.

**Interfaces:** Produces `access_url` and `access_key` in the file of `core-iam`; store key `access-request`; `keycloakAdmin.access.requests: {url, key}` in the configuration of the portal, absent when the store has no key.

- [ ] **Step 1: failing tests.** `core-iam` writes the key and the host keeps only its sha256; again gives a new one, and the old one stops. `[access]` off: neither field. Chart without the key: the same output as today.
- [ ] **Step 2:** they fail. **Step 3:** implement. The bootstrap leaves the groups of people alone when the realm has `refresquito.people` = `git`, in `rq_kc_ensure_user` and the function of `lib.sh:1503`; clients and service accounts go on as now. **Step 4:** `bootstrap/tests/iam-core-test.sh` passes. **Step 5:** commit.

### Task 9: The portal asks instead of writing (backstage-app)

**Files:** Create `plugins/keycloak-backend/src/accessHost.ts` and test; modify `accessRoutes.ts`, `accessStore.ts` (column `pull`), `plugins/activepieces-backend/src/keycloakLookup.ts`.

**Interfaces:** Consumes Tasks 3 and 8. Produces `class AccessHost { ask(r: HostRequest): Promise<void>; state(): Promise<HostState> }`; `mode(state) -> 'direct' | 'git'` (`git` once the report says that a group was taken over, and never back while the host does not answer); in the answers of `/access`, `mode` and per group `pending`.

- [ ] **Step 1: failing tests.** `direct`: every existing test unchanged. `git`: add and remove send a request and never write to Keycloak; the answer is 202. Who does not administer the product: 403 and no request. Approving an access request sends it. Host down: 503 with a clear text, nothing written. `ensureAccessGroup` asks for `activepieces-user` and the project is made. A group without file says that the first time waits for the platform team.
- [ ] **Step 2:** they fail. **Step 3:** implement. **Step 4:** they pass. **Step 5:** commit.

### Task 10: The Keycloak page and the states (backstage-app)

**Files:** Create `plugins/console/src/components/serversAdmin/KeycloakPanel.tsx`, `SignInForm.tsx`, `plugins/console/src/keycloakAdmin.ts` and tests; modify `ServersAdminPage.tsx`, `AccessAdminPage.tsx`, `AccessRequestsPage.tsx`, `messages/servers.ts`, `messages/accessAdmin.ts`, `clusterZone.ts` (`zoneForReaders`), `pr.yaml`.

**Interfaces:** Consumes Tasks 2 and 9. Produces the routes `GET /access/server`, `POST /access/first`, `/access/settle`, `/access/sign-in` of `keycloak-manager`, for administrators of the portal only.

- [ ] **Step 1: failing tests.** Each situation of section 8 of the spec has its text and its buttons. A missing figure is "—", never 0. "Applied" only when the digest of that group is the one of the report. A reader sees no user name. The policy form shows before and after and refuses what Task 1 refuses. Held: says until when.
- [ ] **Step 2:** they fail. **Step 3:** implement; the pages of today change only in their states and the reason field. **Step 4:** tests, eslint and the type check with a `tsconfig` that lists the files pass. **Step 5:** commit.

### Task 11: The permission goes (refresquito-services, backstage-app)

**Files:** Modify `bootstrap/lib.sh`, `charts/cnoe-oneke/{values.yaml,ACCESS.md}`, `plugins/keycloak-backend/src/scaffolderModule.ts`, tests.

**Interfaces:** Produces `backstage.keycloakAdmin.managePeople` (default `true`) and the step of the bootstrap that sets the roles of `backstage-admin-sa` from it.

- [ ] **Step 1: failing tests.** `false`: the service account has no `manage-users`, keeps `view-users` and `query-groups`; the actions that change users or people of groups are not registered; those of clients are. `true` gives it back. `false` in a realm that is not `git`: refused by the bootstrap.
- [ ] **Step 2:** they fail. **Step 3:** implement. `manage-clients` stays: the actions of clients use it. **Step 4:** they pass. **Step 5:** commit.

### Task 12: Review and live test

- [ ] **Step 1:** one fresh reviewer for the four branches, with the spec and the Review Focus. Important findings fixed test-first.
- [ ] **Step 2:** images core and backup 0.1.3, when there is disk space; upgrade of a core disk of 0.1.7.
- [ ] **Step 3:** in a cluster with a core server, with the owner's OK for each step: first files, one ordinary change, one sensitive, one emergency, one policy change, host stopped, core stopped. Then Task 11 in that cluster.

## Needed from the owner, and when

- Before Task 4 is used on the host, not to write it: a fine-grained GitHub token for `opennebula` (contents and pull requests, write).
- Before any push, pull request, merge, image or deployment. One `sudo ./configuration.py apply` for the service and the port.
