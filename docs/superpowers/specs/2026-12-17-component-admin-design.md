# Platform console: minimal administration of the interconnection components — phase SFTPGo

Date: 2026-12-17 · Status: design, awaiting the owner's approval · Repos: backstage-app (console),
refresquito-services (`charts/console-vms-oneke`), refresquito-images (APISIX, SFTPGo images)

## Intent

Once the platform has deployed the components of a zone (APISIX + Coraza u2m / m2m, SFTPGo, the ClamAV server of the
zone; Kafka and the forge later), the platform console must give a **minimal** administration of them, so nobody has to
SSH into a VM or open a product UI for the daily tasks. The owner's rule: **every configuration change is GitOps**
(a pull request on a file in git, applied by the platform), whenever possible.

The three daily tasks (owner, 2026-12-17):

1. **See the state** of each component.
2. **Turn Coraza to `On`** (blocking) on an APISIX, from `DetectionOnly`.
3. **Manage the users of SFTPGo** (the mailbox).

**Scope of this design (owner, 2026-12-17): SFTPGo only.** The state screen is built with the SFTPGo card only; the
APISIX / Coraza card and the Coraza switch (sections 2 and 3 below) are kept as the agreed direction and come in a
later design. ClamAV, Kafka and forge cards come later too.

## Goals

- One new screen in the platform console showing every component of every zone with its state.
- Coraza mode changed from that screen by pull request.
- SFTPGo access managed declaratively: who may use a mailbox and with which SSH keys, by pull request; no password in
  git, ever.
- No restart of a VM for any of these changes; at most the service reloads.

## Non-goals

- A general APISIX route editor (routes stay `APISIX_ROUTES_URL` / the image's own routes for now).
- Kafka and forge administration (they get the state card only; their own tasks come later).
- Product UIs inside the console (the SFTPGo admin UI on 8081 stays for break-glass, admin addresses only).
- SFTP login with a Keycloak password (needs Direct Access Grants on Keycloak: not now).

## Anti-goals (failure even if it "works")

- A secret (password, private key, token) in git or in a pull request body.
- A change applied to a VM that git does not show (the console calling a product API to change configuration).
- Turning Coraza to `On` blind and cutting legitimate traffic.
- Opening network paths from the platform cluster to the admin ports of the components only for this.
- Changing existing console screens beyond adding the new screen and its nav entry (house rule).

## Constraints (what exists today)

- **Components are files in git**: `charts/console-vms-oneke/vms/<zone>-<prog>-<name>.json` (refresquito-services),
  created by the Marketplace through a pull request; the chart renders them into Crossplane Workspaces (OpenNebula
  Terraform provider 1.6) and the VM **context**; `componentContext` in values adds context per component.
  Terraform updates the context of a running VM in place.
- **APISIX** image: standalone (`config_provider: yaml`), no etcd, no Admin API. `conf/apisix.yaml` is rendered from
  `/etc/apisix/context.env` at every boot (`net-88-refresquito-apisix`) and every 5 min (`refresquito-apisix-render.timer`)
  and reloaded live; only a listener change restarts its container. Coraza: `APISIX_WAF_MODE` = `DetectionOnly`
  (default) | `On`.
- **SFTPGo** image: users in SQLite on the VM; image objects loaded at start with `loaddata` mode 1; admin UI and admin
  REST API on 8081 (admin addresses only); web client OIDC login with Keycloak is supported for the **admin UI** via
  `SFTPGO_OIDC_*`.
- **Re-contextualization of a running VM** (a context change reaching the guest without reboot) is documented as
  **not tried** (console-vms INSTALL.md). OpenNebula's one-context re-runs the `net-*` scripts when the context of a
  running VM changes; our `net-88` (APISIX) and the SFTPGo context script are `net-*`. Must be proven first (phase 0).
- **State sources already in the platform**: OpenNebula state through the host topology (`refresquito-topology`
  ConfigMap, read by the console), Wazuh (rules 100680–100759 for Coraza/SFTPGo/ACME/Kafka, wazuh-oneke 0.26.0 live),
  Prometheus (APISIX metrics, scraped where reachable), the ClamAV server health check (journal → Wazuh).
- **Keycloak groups** are managed in the console today (Portal › Manage › Access administration, `accessAdmin.ts`).
- Air-gapped site: a VM cannot pull from GitHub; data reaches a VM through its context (or a platform endpoint).
- Every page that opens a PR shows its state (card + Refresh + Cancel, house rule "changes asked for").

## Approaches considered (SFTPGo users)

| | How | Trade-off |
|---|---|---|
| **A. GitOps without secrets** (**chosen by the owner**) | Access declared in git; a reconciler on the VM creates/updates/disables users; keys are public keys | Everything by PR and audited; no console → 8081 path. Needs a VM-side reconciler and the context path proven |
| B. Console calls the SFTPGo admin API | Direct create/delete with passwords | Not GitOps; opens 8081 from the platform cluster |
| C. Mixed | Users in git, one-time password from the console | Most moving parts; passwords not needed since everyone has Keycloak + keys |

Coraza mode and state had one sensible way each (PR on the component file; read-only from existing sources).

## Decisions taken by the owner

- Option **A** for SFTPGo users.
- **Everyone who uses a mailbox has a Keycloak account** (internal users of the core site, external users of the edge
  site).
- **People and machines use SFTP with SSH keys** (no SFTP password). People may also use the web client with the
  Keycloak login.
- No VM restart for these changes; a service reload is acceptable.
- **What a mailbox is for** (2026-12-17): mainly an **application of the edge site exchanging files with an
  application of the core site** (both ways); sometimes a person of one site shares something with a contact of the
  other, but that is not the usual case.
- **Users and the security of SFTPGo are managed only in the Keycloak of the core site** (edge users included).
- **SFTPGo must ask Keycloak at login** (option b of the revocation question): a user disabled in Keycloak or removed
  from the mailbox group loses access at the next login, without waiting for a pull request. The network path from
  the SFTPGo VM to that Keycloak is accepted.

## Design

### 1. Where it lives

New screen **Platform › Components** (nav entry under Platform), one section per zone, one card per component file of
that zone (`vms/*.json` with `component`), plus the ClamAV server of the zone's common. Nothing else in the console
changes.

### 2. State (read-only)

Per card: VM state and address (topology), image version (policy / file), and per kind:

- APISIX: WAF mode, last 24 h from Wazuh: blocked (On) / would-block (DetectionOnly) count with the top rules; WAF
  check status (`refresquito-apisix-check`).
- SFTPGo: users active, last 24 h: malware found, files not scanned, failed logins / bans.
- ClamAV: last check result, signature age (from its health line in Wazuh), detections 24 h.
- Kafka / forge: VM state only.

A card links to the Wazuh events filtered on that VM. No data is stored by the console.

### 3. Coraza mode (GitOps)

- The component file gains an optional `settings` object; for APISIX: `{"waf_mode": "DetectionOnly" | "On"}`.
  The chart validates it (policy lists the settings each component allows) and renders `APISIX_WAF_MODE`.
- The card has a DetectionOnly / On switch. Before allowing `On` it shows what *would have been blocked* in the last
  7 days (Wazuh would-block events of that VM, top rules and client addresses), so the decision is informed.
- Changing it opens a PR on the component file (who, when, from → to); the card shows the PR state (house rule).
- Merged → Argo applies → Terraform updates the context → re-contextualization → `net-88` rewrites `context.env` →
  the 5-min render applies it, no restart.

### 4. SFTPGo access (GitOps, option A, live check against Keycloak)

- **Who may log in**: a Keycloak group per mailbox in the **core site's Keycloak**, `sftp-<zone>-<prog>-<name>`
  (e.g. `sftp-occar-landing-sftpgo-0`), created with the mailbox; membership managed where groups are managed today
  (Access administration). Machine accounts are Keycloak (service) users too.
- **Checked at every login**: an SFTPGo **pre-login hook** on the VM asks Keycloak (admin REST API, a read-only service
  account of the realm: `view-users` / group membership) whether the user exists, is enabled and is in the mailbox
  group; otherwise the login is refused and logged (→ Wazuh). Keycloak unreachable → refused (fail closed), logged.
  Network: an exception from the mailbox segregation to that Keycloak, TCP 443 (network.toml, by PR).
- **The service-account secret** never goes to git: it is a Kubernetes Secret (from the secret store, ESO) that the
  Workspace of the mailbox reads (`varFrom` of provider-terraform) and puts in the VM context; on the VM it is kept
  root-only and used only by the hook. Creating the Keycloak client and its Secret is part of creating the mailbox.
- **What git holds** (`settings` of the SFTPGo component file, no secrets):
  ```json
  { "default_quota_mb": 100,
    "users":    { "<keycloak username>": { "keys": ["ssh-ed25519 …"], "quota_mb": 500 } },
    "channels": { "<name>": { "members": { "<user>": "rw", "<user>": "r" } } } }
  ```
  - `users`: SSH public keys (people and machines; checked like the jump operator keys: type, RSA ≥ 3072) and quotas.
    Every login is by SSH key; a user with no key cannot log in.
  - `channels`: the exchange folders between the two sides (an edge application and a core application; or, ad hoc,
    two people). Each is an SFTPGo virtual folder mapped into each member's tree with read or read-write; the members'
    own homes stay private.
- **The reconciler on the VM** (new in the SFTPGo image, timer every few minutes, like the APISIX render): applies the
  `settings` from the context with the local admin API on localhost: creates missing users (home, quota, keys, the
  image group `refresquito-mailbox`), updates keys / quotas / channel memberships, creates channel folders, **disables**
  (never deletes: files stay) users no longer listed and **never deletes a channel folder with files**. Every change is
  logged to the journal (→ Wazuh).
- **Its credential** (my call): the image creates a local admin API key at first boot, kept root-only on the VM, used
  only by the reconciler and the hook; this also closes today's "first visitor of the 8081 setup page becomes admin".
- **Web client login with Keycloak**: later phase (my call; everyone uses SSH keys now).
- **Size** (my call): tens of users per mailbox, so the settings travel in the VM context; hundreds would move them to
  a platform endpoint.
- **Console card**: users with keys and quota, channels with members, group members without a key (cannot log in yet),
  listed users no longer in the group (blocked at login by the hook; the card offers the clean-up PR).

### 5. Phases (this design)

0. **Prove re-contextualization** on the live SFTPGo VM of occar/landing (`vm-occar-landing-sftpgo-0`): change a
   harmless context variable through the chart and check the guest sees it without reboot. If it does not work: the
   settings move to a platform endpoint the VM pulls (design change, back to the owner).
1. **SFTPGo image**: local admin API key at first boot, the reconciler (users, keys, quotas, channels), the pre-login
   hook against Keycloak, tests (smoke with fixtures: allowed user, disabled user, user out of the group, Keycloak
   unreachable, channel read-only vs read-write, removed user disabled not deleted).
2. **Chart** console-vms-oneke: `settings` schema for SFTPGo validated by the policy, rendered into the context; the
   service-account Secret wired through `varFrom`.
3. **Host / Keycloak**: the exception mailbox segregation → Keycloak TCP 443; the Keycloak client (read-only service
   account) and group per mailbox, created with the mailbox.
4. **Console**: Platform › Components with the SFTPGo card (state from topology + Wazuh, users, keys, channels, group
   drift) and the PRs for users / keys / quotas / channels (house rule: PR state card).

## Left to the builder

- Exact Wazuh query shape (indexer API vs the existing console Wazuh access), card layout details, polling intervals.
- Reconciler implementation language (shell + SFTPGo REST, or Python), its timer period, and its tests (smoke test
  with fixtures like the other images).
- Validation messages, EN + ES texts.
