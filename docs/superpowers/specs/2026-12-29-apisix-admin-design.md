# Platform console: administration of the APISIX + Coraza gateways (U2M and M2M)

Date: 2026-12-29 · Status: approved by the owner on 2026-12-29, built (phases 1 to 3) · Repos: backstage-app (console), opennebula (host),
refresquito-images (APISIX image), refresquito-services (`charts/console-vms-oneke`)

As built, live tests and what is open: `../notes/2027-01-02-apisix-admin-live-tests.md`. The secrets of section 6 are decided in
`2027-01-02-gateway-clients-secrets-proposal.md`.

Takes over sections 2 and 3 (state and Coraza mode of APISIX) of the parked design
`2026-12-17-component-admin-design.md` (branch `component-admin-design`). SFTPGo stays there.

## Intent

The platform console creates the gateways of a zone (APISIX + Coraza, one for people, U2M, and one for machines, M2M),
but afterwards nothing administers them: no route is declared in git and the image only loads what its VM context says.
The owner wants to do from the platform console what the APISIX Dashboard does, plus Coraza, so everything is in one
place, and **every change is a pull request**.

## Decided by the owner (2026-12-29)

- What belongs to a **zone** is administered in the **platform** console; what is dedicated to **one cluster** goes to
  the portal of that cluster. The gateways are of the zone: platform. (The servers of a cluster, core, backup, jump and
  ids, are a separate later design.)
- The platform team also declares the **route of each application** (option A). A cluster portal does not ask for routes.
- The same configuration the APISIX Dashboard allows, if possible, from the console.
- APISIX **pulls** its configuration; it does not travel in the VM context.
- **Two configurations of APISIX and Coraza: one for U2M and one for M2M**, different from each other.
- Each zone has one APISIX U2M and one APISIX M2M, **shared by the programmes of the zone**: those of `nato` receive the
  traffic for `nato/cistest` and `nato/sirtap`. **No high availability.**
- Traffic enters **through the tunnel between sites and from the local network**, on both.
- A shared APISIX must keep its programmes **logically segregated** (section 1b).
- Wazuh is one per programme today; in the future there may be only one per zone.

## Goals

- Every resource of the APISIX Dashboard can be seen and changed in the console, by pull request.
- U2M and M2M are independent: files, WAF policy, exceptions, state, pull requests and history of their own.
- Coraza per route: mode, exceptions with a reason, and what it detected.
- A change reaches APISIX within minutes of the merge, without a restart of the VM.
- The screen shows what is *applied*, not only what is in git.

## Non-goals

- Administration from a cluster portal; the servers of a cluster; SFTPGo, Kafka, forge, ClamAV.
- The IPsec tunnel between sites.
- The Admin API or the Dashboard of APISIX on the gateways.
- A developer portal, API plans or subscriptions (Gravitee).

## Anti-goals (failure even if it works)

- A secret in git, in a pull request or in the published configuration.
- A way to switch off the WAF, its body limits, `real-ip` or the metrics through a route.
- A wrong file that leaves a gateway without routes: the last good configuration must stay.
- A gateway of one classification reading the configuration of another, or routing to another.
- A U2M change that alters M2M, or the other way round.
- A change, a mistake or a client of one programme that affects or enters another programme of the same gateway.

## What exists today

- **Image 0.1.5** (APISIX 3.19, standalone, `config_provider: yaml`, no etcd, no Admin API).
  `refresquito-apisix-render` writes `conf/apisix.yaml` at boot and every 5 minutes, from the context and, optionally,
  from `APISIX_ROUTES_URL` (https). It takes only `routes` and `upstreams` from it. When the download fails the script
  ends before writing: the last file stays. It merges its own plugins with `setdefault`, so a route can **replace**
  `coraza-filter`. `APISIX_WAF_MODE` is one for the VM and also decides whether the body gate refuses (413).
- **APISIX 3.19 source** (read 2026-12-29): the file mode loads the same types the Dashboard manages: routes, services,
  upstreams, stream_routes, consumers (with credentials), consumer_groups, global_rules, plugin_configs,
  plugin_metadata, ssls, secrets, protos. The control API `GET /v1/schema` returns the JSON schemas of the main types
  and of the enabled plugins; not the one of `secrets`.
- **Console**: `GitHubFiles` opens pull requests on opennebula `configuration/` (`network.toml`, `clusters/`,
  `servers/`) and on refresquito-services; `PendingChanges` shows them (state, Refresh, Cancel).
- **Host**: `one-reconcile.timer` follows `main` of opennebula every 5 minutes. Harbor and the ACME CAs already answer
  on the service interface of the host to every zone. `topology.json` carries the state to the console.
- **Network**: a component is on the public network of its segregation and reaches a programme only through an
  `[[exception]]` of `network.toml`. ACME certificates only take names under `<zone>.<segregation>.<domain>` that the
  internal DNS resolves to the VM (`DNS_ALIASES`); no wildcards.
- **Live gap**: `main` declares `occar/landing` and no programme in `occar`; `nato` has programmes and no landing zone.
  `nato/integration`, asked for on 2026-12-29 with two APISIX and a forge, is not in `network.toml`, and the site role
  is `core`, which admits `landing` only. So no gateway has a legitimate destination yet.

## Approaches

| | How | Trade-off |
|---|---|---|
| 1. VM context | Settings in the component file, Terraform puts them in the context | No new path, but a live context change is untried and every route touches the resource that owns the VM |
| **2. APISIX pulls** (**chosen**) | Published over https, read every 5 minutes | No restart, already half supported, the last good file survives; needs a publisher |
| 3. Admin API + Dashboard | etcd and the product's own UI | Changes git does not show: against the rule |

**Who publishes (my call): the OpenNebula host, not the platform cluster.** The owner was told "the platform publishes".
Publishing from the cluster would open the Traefik of the platform to a frontier zone, across classifications. The host
already serves every zone on its service interface, already follows git, and works with the cluster stopped.

## Design

### 1. Two configurations per zone

One directory per **traffic type** of a segregation, in opennebula, with one file per programme:

```
configuration/gateways/nato-landing-u2m/zone.json      what is of the whole gateway
configuration/gateways/nato-landing-u2m/cistest.json   what is of nato/cistest
configuration/gateways/nato-landing-u2m/sirtap.json    what is of nato/sirtap
configuration/gateways/nato-landing-m2m/...            the same, apart
```

**One VM per type and segregation (owner: no high availability)**: the internal DNS keeps one address per name and ACME validates the VM the
name resolves to, so a second VM would get neither traffic nor certificate. The console refuses a second APISIX of the same type. A pull request changes one of the two
files, never both. No files means only the health route, as today.

| | U2M (people) | M2M (machines) |
|---|---|---|
| Typical route | web application, by host name | API by host and path; SFTP to the mailbox (stream) |
| Starting WAF policy | CRS paranoia 1, browser forms and cookies | CRS paranoia 1, stricter methods and content types |
| Client identity | the application or Keycloak | client certificate, JWT or key: **a new M2M route must name one**, or say why not |
| Rate limits | per client address | per consumer |
| ClamAV | offered on routes with uploads | same, and always on the mailbox route |

Those are the defaults of a new route, editable; both start in **DetectionOnly**.

```json
{
  "zone": "nato", "program": "landing", "traffic": "u2m", "part": "cistest",
  "sources": [ { "name": "office", "origin": "local", "cidr": "192.0.2.0/24" } ],
  "waf": { "mode": "DetectionOnly", "paranoia": 1, "body_kb": 1024, "max_args": 1000 },
  "routes": [ {
    "id": "example", "hosts": ["example.nato.landing.iaas.refresquito.io"], "uri": "/*",
    "upstream_id": "example", "plugins": {},
    "refresquito": {
      "waf": { "mode": "On",
               "exceptions": [ { "rule": 942100, "target": "ARGS:query", "reason": "...", "until": "2027-06-30" } ] },
      "clamav": false } } ],
  "services": [], "upstreams": [], "stream_routes": [], "consumers": [], "consumer_groups": [], "global_rules": [],
  "plugin_configs": [], "plugin_metadata": [], "ssls": [], "secrets": [], "protos": []
}
```

Everything outside `sources`, `waf` and `refresquito` is the native APISIX object. `refresquito` is what the platform adds; the
image removes it before APISIX sees the file. The WAF of a route inherits from
the file of its programme, and that from `zone.json`.

### 1b. Logical segregation of the programmes

APISIX has no tenants: routes, consumers and plugins of one instance share one space. The platform makes the partition
when it joins the files, and nobody can leave it from a file:

| What | How it is separated |
|---|---|
| Names of objects | each id gets the prefix of its programme (`cistest_api`); a reference only finds objects of its own file |
| Destination | a programme's file only reaches the edge proxy of **that** programme; the components of the segregation (forge...) belong to `zone.json` |
| Clients (consumers) | APISIX accepts any consumer on any route: the platform adds `consumer-restriction` to every route with authentication, with the consumers of its programme only |
| Networks that enter | `sources` per programme: the firewall opens the union, and `ip-restriction` on each route lets in only those of its programme |
| Host names | one host belongs to one programme; a second one that asks for it is refused |
| Coraza | mode, limits and exceptions per programme and route |
| What acts on everything | `global_rules` and `plugin_metadata` only in `zone.json` |
| Mistakes | each file is validated and published apart: a wrong file of `cistest` leaves `cistest` on its last good one, and `sirtap` goes on receiving its changes |
| Evidence | detections, access log and metrics carry the programme (prefix of the route id); the console filters by it |

**The SFTP mailbox** (owner: it counts too). SFTP is encrypted end to end and has no host name, so APISIX cannot tell the
programme of a connection on 2022. Its segregation has two halves:
- here: a source of the M2M files marked `"sftp": true` may reach 2022; without the mark, nobody does. The web route of the
  mailbox takes the same list;
- in SFTPGo (its own design, `2026-12-29-sftpgo-admin-design.md`): each user belongs to one programme, enters only from the
  networks of that programme, and sees only its folders. **Without that half the mailbox is not segregated.**

The publisher and the report path are made so that the file of the mailbox can be added by that design.

**What stays shared**, because it is one machine: CPU, memory, the public address, the version of APISIX, restarts and
one certificate with the names of every programme (its clients can read them). An overload of one programme can slow the
other. If a programme ever needs more than this, it needs its own gateway.

### 2. Path of a change

```
console ── PR ──► opennebula configuration/gateways/*.json ── checks, merge
                                      │ host, every 5 min
                                      ▼
             host: validates, publishes https://config.<zone>.<segregation>.<domain>:8444/<traffic>.json
                                      ▲ pull, every 5 min
             APISIX VM: validates, adds WAF and the fixed plugins, writes apisix.yaml, reports the result
```

At worst about 10 minutes after the merge.

**Host.** A small read-only https service on the service interface, unprivileged user, certificate of the VM CA of the segregation (`vm-pki`).
It answers a file **only to the public network of its own segregation**. `network.toml` has the switch, off at first.
An invalid file is not published: the previous one stays and the reason goes to the state.

**Report.** With each pull the VM sends the digest it has applied, and the result of the last attempt (WAF loaded,
error text). The host keeps the last report per VM and puts it in `topology.json`. No new path towards the console.

**What a route needs besides APISIX** goes in the same pull request or is derived by the host:
- **Network**: nothing new. The console already opens the landing zone to the edge proxy of every programme of its zone
  (443) when it creates either of them. The console only refuses a route whose exception is missing. U2M and M2M share
  that opening (it is per segregation): they are independent in configuration, not in network.
- **DNS name**: the internal DNS of the host takes the route hosts straight from the published files, pointing at the
  gateway. `DNS_ALIASES` is not touched: Terraform owns those VMs. The VM adds the hosts to its ACME certificate.
- **The application**: the gateway passes the Host of the request, so redirects and cookies keep working. The application
  must accept that public name (its Ingress, certificate and Keycloak client). "Add route" lists those steps; they are
  not done by this pull request. How the edge proxy presents a certificate for that name is proven in phase 1.

**First start.** ACME and the trust in the root are not wired by the chart today, and `componentContext` cannot differ
by zone. The host publishes the ACME URL, the root certificate, the validation address and the configuration URL in the
ProviderConfig Secret of each segregation (as it does with `clamav_host`) and the chart puts them in the context. The
owner runs `vm-pki` once per segregation. A new VM that starts with the host down has only the health route until it
answers.

**The file wins over the context.** Once a file exists, `APISIX_WAF_MODE`, `APISIX_UPSTREAM_NODES` and
`APISIX_ROUTES_URL` are ignored and the state says so. The mailbox stays as it is (`APISIX_SFTPGO_*`, fixed routes shown
read-only), so stream routes are **read-only** in this design: a new port needs a listener, the firewall and a restart.

### 3. Rules (checked in the console, on the host and in the image)

opennebula has no workflow for `configuration/` and none is added (Actions minutes): **the host is the gate**, the
console checks first to help, and the image checks again.


- Valid against the APISIX schemas of the image version in use.
- The file of a programme goes only to the edge proxy of that programme, always of the **same zone**; `zone.json` only to
  components of the same segregation (SFTPGo, Kafka, forge).
- Host names under the segregation of the gateway; no two routes with the same host, path, method and priority.
- **Fixed plugins** always win over the route: `coraza-filter`, the body gate, `real-ip`, `prometheus`.
- **Plugins by allow-list** (my call), one list for every place a plugin can be (routes, services, plugin_configs,
  consumers, consumer_groups, global_rules). Left out: what runs code or external programs (`serverless-*`,
  `ext-plugin-*`, `inspect`, `script` and `filter_func` fields, function clouds), what makes up answers (`mocking`,
  `fault-injection`, `example-plugin`), `public-api`, and loggers towards addresses outside the platform. Authentication,
  `redirect`, limits, CORS and rewrites are in. A plugin enters the list with a test that the WAF still sees the request.
- The fixed plugins win over **all** those places, not only over the route.
- **`${{` is refused in every text**: APISIX replaces variables in the raw file before reading it, so that text could erase
  the WAF of a route or the routes of another programme. The renderer refuses to write it too.
- **A field named `<<` is refused**: the YAML reader of APISIX merges it even when quoted, so it would read something else
  than what was validated.
- **`_meta` is refused in every plugin**: in APISIX any plugin accepts there a Lua function, a new priority or a condition,
  enough to go round the WAF or an authentication. For the same reason a consumer carries only its credential and its
  limits (its plugins replace those of the route), and destinations are only declared as upstreams, never inside a route
  or a plugin.
- **No secret values**: fields known to hold one (keys, passwords, tokens, private keys) only accept a reference.
- A WAF exception names one rule id, a route and a reason. Never the whole CRS. An expiry date is optional; an expired
  one is flagged on the screen, not removed by itself.

### 4. Coraza

- **Mode per route**: DetectionOnly or On. The body gate follows the mode of the *route*, not of the VM.
- **Going to On** shows first what would have been blocked in the last 7 days on that route: requests, rules, client
  addresses. With no traffic seen it says so and asks for confirmation.
- **From a detection to an exception**: "Create exception" on a detected rule fills in route, rule and argument.
- **Data** (section 9): the Coraza lines reach Wazuh when the VM has `WAZUH_MANAGER`; the backend reads them from the
  indexer with a read-only account. The image must log the route id and the
  client address in each line (today the address comes empty). Without Wazuh the screen says that
  there is no data, never "0 attacks".

### 5. Console

Platform › Interconnection keeps its page; each APISIX gets **Administer**, which opens a new page. New nav entry
**Gateways** in the same service. The U2M / M2M switch is always visible and part of the address of the page.

```
Gateways › nato/landing        [ U2M ]  M2M        Programme: [ all | zone | cistest | sirtap ]
 apisix-u2m-0 running · WAF loaded · applied = git · 3 min ago          1 change asked for (PR)
 Routes | Access | Coraza | Clients | Plugins | Certificates and others | YAML | History
 Route      Host                 Destination      Coraza       ClamAV   24 h
 example    example.nato…        nato/cistest     Detection    no       12 detected
 [Add route]
```

| Tab | Resources |
|---|---|
| Routes | routes, services, upstreams, stream_routes |
| Access | sources: who may enter, local network or tunnel |
| Coraza | policy of the file, mode per route, exceptions, detections |
| Clients | consumers, credentials, consumer_groups |
| Plugins | global_rules, plugin_configs, plugin_metadata |
| Certificates and others | ssls, secrets, protos |
| YAML | the whole file, edited as text with the same checks |
| History | merged pull requests of this file; "go back to this version" opens a pull request |

- **Add route** is a short guided form (application, host, path, WAF, uploads); everything else under Advanced.
- Other forms are generated from the schemas. The build of the image exports `GET /v1/schema` as a file of its release;
  the console carries that file, by image version. `secrets` has a hand-written form.
- Several edits can be gathered into **one** pull request before asking. The body says who, what and the readable
  difference; a change that weakens the WAF (On → DetectionOnly, a new exception) is marked in the title.
- `until` of an exception is a date to review it, not an automatic end: the end is a pull request too. The console marks the
  expired ones.
- Routes the image makes from its context (health, mailbox) are shown as fixed, not editable.
- Who may ask: the platform administrators, as for the other infrastructure changes; the rest see it read-only. Texts EN and ES.

### 6. Secrets

Phases 1 and 2 need none: the certificate comes by ACME and the applications keep their own Keycloak login. Phase 3
(consumer keys, Keycloak login at the gateway) needs references. APISIX resolves `$secret://` against Vault (KV version
1 only, per its documentation) and `$ENV://`. **Open for the owner before phase 3**: which store serves a *zone*, since
today each OpenBao belongs to the core server of *one programme*. Proposal: client certificates and Keycloak-signed JWT
for M2M, which need no shared secret, and decide the store only if a key is really needed.

### 7. Phases

Each one works by itself, has its own plan and is tested on a VM.

0. **Prerequisites (owner)**: a zone with a gateway and a programme. Proposal: `nato/landing`, with routes
   to `nato/cistest` and `nato/sirtap`. Decide what to do with the three `nato/integration` requests.
1. **Path**: image (all resource types, digest check, WAF per route, fixed plugins, report, names to ACME, schema
   export), context by zone, host service and DNS. Proven with a hand-written file: U2M and M2M route, broken file, host stopped.
2. **Console: Routes, Access and Coraza**, state, YAML, History.
3. **Console: Clients, Plugins, Certificates and others.**

### 8. Tests that must pass

- An SQL injection: logged on a DetectionOnly route and 403 on an On route **of the same VM**.
- A file that tries to replace `coraza-filter`, use `serverless-pre-function` or carry a key is refused in all three places.
- A broken file, an unreachable host and a reboot with the host stopped: the gateway keeps its routes.
- A U2M change leaves the applied digest of M2M as it was.
- The gateway of another segregation gets 403 for the file.
- Two programmes behind the same gateway: each host name reaches its own; a consumer and a source network of one get 403 on
  the routes of the other; equal ids in both files do not clash; a wrong file or a WAF change of one leaves the other alone.
- A client outside `sources` cannot connect; one inside is logged with its real address.
- An exception stops one rule on one argument of one route, and the same attack elsewhere is still detected.

### 9. Entry and Wazuh

**Entry.** Nothing stands in front of a landing zone: clients reach APISIX directly on 443 (the VM redirects it to 9443).
Each file (of a programme or of the zone) declares its `sources`, a list of networks with a name and an origin (`local` or `tunnel`); the firewall of the
VM lets in only those. U2M: the networks of the users and of the other site. M2M: only the addresses of the systems that
call. An empty list lets nobody in. The client address is the one of the connection, so `X-Forwarded-For` is not trusted
from anybody; with the tunnel, the gateway of the other site is the one address trusted for it. The tunnel is not built
yet: its sources can be declared, and only `local` is tested in this design. The host must keep the client address
towards the gateways (phase 1 proves it: without it neither `sources` nor the limits per address work).

**Wazuh.** An agent reports to one manager, and a gateway serves several programmes. So `network.toml` names **one Wazuh
per zone** for its gateways: today the one of a programme of that zone (`nato`: `nato/sirtap`, my call), later the
one of the zone, by changing that value. The host derives from it the context of the VMs and the exception to the manager.
The team of that Wazuh sees the detections of the other programmes of the zone: same classification, but known and
accepted here. Each detection carries route and target programme, so the screen filters by programme. The console reads
the indexer of that Wazuh. A zone without Wazuh (`occar` today) has routes and modes, but no detections nor preview.

**Rollout**: the new image means recreating the gateway VMs (they hold no data). Never without the owner's OK.

## Left to the builder

The https server and its unit, field names inside `refresquito`, the form library, the layout of the pages, and the
shape of the Wazuh query.
