# Cluster console: administration of the jump, backup and core servers

Date: 2026-12-31 · Status: approved by the owner on 2026-12-31 · Repos: backstage-app (console), opennebula (host),
refresquito-images (core and backup images) · Mock-up: `~/claude/servers-admin-mockup`

The "later design" announced in `2026-12-29-apisix-admin-design.md` for the servers of one cluster.

## Intent

Every cluster (zone-programme) has a jump server, a backup server and a core server (Keycloak, step-ca, OpenBao). Today
the platform console creates and deletes them; what is inside is changed by hand, by SSH. The owner wants a **basic
administration in the console of the cluster, where every change is a pull request**, like APISIX and SFTPGo but at
cluster level.

## Decided by the owner

- What is dedicated to one cluster is administered in the console of that cluster; what a zone shares, in Platform (2026-12-29).
- **Option A**: each server collects its configuration and applies it itself (2026-12-31).
- **Everything goes by pull request, also adding and removing people** in Keycloak groups. Access control will be
  reconsidered in the future (2026-12-31).
- The forms work only in the platform portal, with the cluster chosen; the other consoles show and link (2026-12-31).
- The mock-up is a good start (2026-12-31). It is a guide to the content, not a pixel reference.

## Goals

- See in one place whether the three servers work and whether they run what git says.
- Ask for the common changes without SSH, with the checks done before the pull request.
- A wrong configuration never replaces a good one, and never leaves a server without administrators.

## Non-goals

- Creating, resizing or deleting the servers (stays in Platform). The network sensor (`ids`).
- The full Keycloak, step-ca or OpenBao consoles. A redesign of access control.
- Restoring backups (Data continuity). Several core servers per cluster, high availability.

## Anti-goals (failure even if it works)

- A secret in git, in a pull request, in a published file, in a report or on the screen.
- New administrator credentials of the core or backup server inside the cluster. (It already holds two for Keycloak: the
  bootstrap client, key `core-iam` of the store, and the `manage-users` account of Backstage. Phase 3 reviews the second.)
- A change of one cluster that reaches a server of another.
- A console that says "applied" when only git changed.

## What exists today (read 2026-12-31)

- **Jump: the path is already complete.** `configuration/servers/<zone>-<programme>-jump.json` holds `operators` and
  `admin_cidrs`; the host reconcile (5 min) runs `server-update --lists`, the VM reads its lists through OneGate (1 min)
  and applies them without a restart. Bad lists take nothing away. The console only writes them when it creates the server.
  No such file exists in `main` today, so any jump server now running was made by hand and has none. The host publishes the
  names of the operators, not their keys, and what it *sent* to the VM, not what the VM applied.
- **Who can write**: a cluster installed from the list has a read-only GitHub token and its console refuses changes
  (`console.platformRepoReadOnly`). `main` of opennebula has **no branch protection** (GitHub asks for a paid plan on a
  private repository), so a token that can open a pull request can also push to `main`.
- **Host**: `topology.json` carries state, checks, addresses and image of each server, and for the jump its live lists.
- **Gateways**: `gateways.py` publishes and `gateway_server.py` serves files over https (8444) and stores one report per
  VM, only for `landing` and `integration` networks, known by the address of the client.
- **Images**: `refresquito-gateway-pull` (APISIX) and `refresquito-mailbox-pull` (SFTPGo) already pull, check, apply and
  report. The core and backup images do not.
- **Backup**: `refresquito-backup client add|remove|rekey` and context values for the vault (14 daily, 8 weekly).
- **Core**: Keycloak is configured by the platform bootstrap with the client `refresquito-bootstrap`, which cannot touch
  the realm `master`; step-ca has its names and lifetimes in the template and claims of the provisioner; OpenBao by
  `openbao-setup`, and it starts **sealed**.
- **Portal › Access administration** writes group membership to Keycloak at once, with a log. It contradicts the new rule.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. The server collects** (**chosen**) | The host publishes, the server pulls, checks, applies and reports | Works with the cluster stopped; needs code in two images and the publisher |
| B. The cluster applies | Jobs in the cluster call the APIs | Least work, but whoever takes the cluster takes its backups and its secrets, and more of its Keycloak than today |
| C. The host pushes by SSH | One place; the host already does some steps by hand like this | Every change needs the host as root on the server, and nothing on the server checks it against its live state |

**The jump keeps the path it has** (my call): it already collects its lists by itself, through OneGate. A second way to
do the same would only add risk to the emergency entrance.

## Design

### 1. Files (repository opennebula)

```
configuration/servers/nato-sirtap-jump.json               operators, admin_cidrs (the format exists)
configuration/server-config/nato-sirtap/backup.json       buckets, copies kept
configuration/server-config/nato-sirtap/keycloak.json     groups with their people, clients, sign-in policy
configuration/server-config/nato-sirtap/ca.json           lifetimes, names
configuration/server-config/nato-sirtap/openbao.json      policies, sign-in roles
```

One file per component, so a mistake or a review of one does not stop another. No file: the server stays as it is today.

### 2. Path of a change (backup and core)

```
console ─ PR ─► git ─ merge ─► host checks and publishes ◄─ pull, 5 min ─ server checks, applies, reports ─► topology.json ─► console
```

- `https://config.<zone>.<programme>.<domain>:8444/<component>.json`, served **only to the fixed address of the server that
  owns the component** (core or backup, common network), not to the whole programme network: nodes and pods get 403.
- The service of the gateways is extended, not copied. Its switch, limits, "503 means keep what you have" and withdrawal
  only from `main` stay as they are.
- The report says: digest applied, result (`ok`, `refused`, `failed`, `waiting`), a short reason without values, and a
  few figures. The host treats it as data of a client: checked, cut, never a path or a command.
- Three places check: the console (to help), the host (**the gate**), the server (again, against its live state).

### 3. What each component manages

| | By pull request | Shown only | Never |
|---|---|---|---|
| Jump | operators, networks | live lists, fingerprint of its key | its private key |
| Backup | new bucket (lock, vault), daily and weekly copies, bucket removed from the list | last run, alerts, space | S3 keys, `vault accept`, deleting data |
| Keycloak | people in groups, groups, clients, sign-in policy | locked accounts, failed sign-ins (numbers) | passwords, client secrets, realm `master` |
| Certificates | normal and longest lifetime (≤ 90 days), extra names of this cluster | what is issued and when it expires | CA keys |
| OpenBao | policies under `refresquito/data/`, sign-in roles | sealed or not, last copy | secret values, unseal, tokens |

**Rules**
- **Jump**: those of `jump.py`. At least one operator and one network. The console warns when the request takes out the
  network the person is probably using; it cannot know for sure.
- **Backup**: a lock is chosen at creation and never changed. Taking a bucket out of the file stops its key and **keeps the
  data**. Fewer copies kept is marked in the title of the pull request, because old copies will be deleted.
- **Keycloak**: only objects named in the file are managed; everything else belongs to the bootstrap and is shown as "of
  the platform". For a managed group the file is the full list of its people. Refused: no administrator left, wildcard
  or http return addresses, a name outside the cluster, a client or group of the bootstrap. A removal also ends the
  sessions of that person.
- **Certificates**: names under the domains of this cluster only. Issued certificates are not revoked by a change.
- **OpenBao**: no `sudo`, no path outside `refresquito/data/`, not the whole of it, `root` is not a name. **Sealed: the change
  is `waiting`** and applied after the unseal, which stays a manual act of the key holders.

**New secrets** (key of a bucket, secret of a client) are made on the server and written to OpenBao under a path fixed by
the component. The backup server gets a sign-in that can only **write** under its own path. If OpenBao is sealed the object
is not created and the change waits. This needs a short spike before phase 2.

### 4. People in git

Consequences of the owner's decision, accepted here:
- A removal is effective only after the merge: up to about 10 minutes later. The request can be marked **Urgent**: a label
  and a notice to the approvers. It does not skip the approval.
- User names stay in the history of the repository. Only the user name is written: no e-mail or full name.
- In an emergency an administrator removes the person in Keycloak itself. The server would put them back at the next
  change, so **a person missing in Keycloak but present in the file is reported as a difference, not added again**, until
  a new version of the file arrives.
- When phase 3 is live, Access administration stops writing: its screens open the same pull request. The first file of each
  group is made from the live members, by a pull request, so nobody loses access on the first day.

### 5. Console

Cluster › **Servers** (new page; no existing screen changes): Overview, Jump server, Backup server, Keycloak,
Certificates, OpenBao, Changes. Forms show the exact difference and the checks beside them. `PendingChanges` shows each
request with one more state: *merged, server not updated yet*, until the reported digest is the one of git.

- **Jump, phase 1: the word is "delivered", not "applied".** The host knows what it sent, not what the VM did. The host adds
  to its view the fingerprint of each operator key, so a changed key is visible too. "Applied" comes with a report in
  the next jump image.
- "Applied" always comes from the server, with its time. No report for 15 minutes: "no news
  since …", never "working".
- What is done by hand (unseal, `vault accept`) shows the commands to run from the jump server.
- Texts EN and ES. A component whose phase has not arrived shows its state and no buttons.

**Who.** The administrators of the cluster ask; everybody else of the console reads. **The platform team approves** (my call): the
core holds the identity of the whole cluster, and the requester should not approve their own change.

**Where a change is asked for (decided by the owner, 2026-12-31).** The page exists in the console of every cluster, and there it
shows the state; the forms work in the **platform portal, with that cluster chosen**, which is the only one with a write
token. The button of the other consoles leads there. Reason: with no branch protection, a write token in each cluster would
let any of them change `main`, and so every cluster, within 5 minutes. The price: with the platform portal stopped, changes are
asked for in GitHub by hand.

**If the core is down** nobody can sign in to the console. The jump server does not depend on Keycloak and stays the way in.

### 5b. When there is no server or no data

The owner asked for it (2026-12-31): a cluster may have none, one or two of the servers, and a server may have nothing to
tell yet. It is a normal situation, not an error, and each server is on its own: one missing never hides the others.

| Situation | How it is known | What the page says and offers |
|---|---|---|
| Not created | no VM and no file | what the server is for and what the cluster lacks without it; link to create it in Platform (or who can) |
| Asked for | open pull request, or file in `main` without VM | "asked for" or "being created", with the reason of the host (`waiting`, `failed`) |
| Deleted, disk kept | `keptDisks` | the same as not created, and that its data would come back |
| Switched off | state of the VM | last known data **with its date**, no buttons |
| Created, not started up | checks and steps of the host | the steps left (CA, first administrator, OpenBao init and unseal) |
| Running, image without reports | no report and an image older than its phase | state only: "this version cannot be administered from here" |
| Running, never reported | no report | "no data yet"; after 15 minutes, a warning |
| Made by hand, no file | VM without a file in `main` | state, read-only, and **Take over**: a pull request with its file; the names and networks come filled in, the keys are pasted and compared with the fingerprints of the host |
| Empty | report with empty lists | "no buckets yet" and the button to add the first |
| The state of the host cannot be read | no `topology.json` or an old one | "state unknown", never "not created" |

- **A missing figure is "—" or "no data", never 0**, and never green. The summary of the page counts only what is known.
- **No change can be asked without a server** (my call): a file for a server that does not exist would sit without effect and
  surprise the one who creates it later. The exception is the jump server, whose lists are part of its creation request.
- If the server is deleted and its configuration files remain, the page says so; a server created again **on its kept disk**
  takes them, and it reports the result as with any change.
- **Without a core server** Keycloak, certificates and secrets may be services inside the cluster (`nato/sirtap` today). The page
  says that this cluster has no core server and does not try to administer the ones inside.

### 6. Phases

Each has its own plan and works by itself.

1. **State and jump.** The page, the state from `topology.json`, and the jump forms on the existing file. Console work; on
   the host only the fingerprints of the operator keys. No new image, so it can be used as soon as a cluster has a jump server.
2. **Backup.** Publisher for programmes, pull and report in the backup image, buckets and copies.
3. **Keycloak.** Needs a **short design of its own first**, with the owner, together with the review of access control: Access
   administration has product administrators, requests and double approval for sensitive groups; the groups people need are
   defined by the platform realm; people of an identity hub get theirs at each sign-in. Sections 3 and 4 say the direction, not
   the last word. Until then it goes on as today.
4. **Certificates and OpenBao.** Same path in the core image.

Phases 3 and 4 need a standing credential of the core server on itself (Keycloak, OpenBao), while today the first administrator
and the root token are removed on purpose. Who makes it and how little it can do is a spike before each phase.

Session lists, space and certificate lists need reports from the images: they appear with the phase of each server (the
jump sessions with the next jump image), not in phase 1.

### 7. Tests that must pass

- Jump: add and remove an operator and a network from the console; the live list shows it without a restart; a bad key, the last
  operator and `0.0.0.0/0` are refused in the console and on the host.
- A second request on the same file while one is open does not lose either.
- The file of a component is refused (403) to a node, a pod and a server of another programme.
- Broken file, host stopped, reboot with the host stopped: the server keeps its configuration.
- Keycloak: the last administrator cannot be removed, also when two open pull requests each remove one.
- OpenBao sealed: `waiting`, and applied after the unseal without a new request.
- A cluster without servers, with only one, with one switched off, and with one that never reported: each shows its own
  situation of 5b, no figure is invented and no button leads to a change without effect.
- No secret in the diff, published file, report, journal or browser traffic.

### 8. Where it is tried

`nato/cistest` is going to be deleted by the owner during this week. Phase 1 can be tried there if it still exists, with no
dependency on it; otherwise on `nato/sirtap` once it has its servers.
