# Platform console: administration of the APISIX + Coraza gateways (U2M and M2M)

Date: 2026-12-29 · Status: design, awaiting the owner's approval · Repos: backstage-app (console), opennebula (host),
refresquito-images (APISIX image), refresquito-services (`charts/console-vms-oneke`)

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
- **Two configurations of APISIX and Coraza: one for U2M and one for M2M.**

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

One file per **traffic type** of a segregation, in opennebula:

```
configuration/gateways/<zone>-<landing|integration>-u2m.json
configuration/gateways/<zone>-<landing|integration>-m2m.json
```

Every APISIX VM of that type in the segregation (`apisix-u2m-0`, `-1`...) applies the same file. A pull request changes
one of the two, never both. A missing file means only the health route, as today.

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
  "zone": "occar", "program": "landing", "traffic": "u2m",
  "waf": { "mode": "DetectionOnly", "paranoia": 1, "body_kb": 1024, "max_args": 1000 },
  "routes": [ {
    "id": "example", "hosts": ["example.occar.landing.iaas.refresquito.io"], "uri": "/*",
    "upstream_id": "example", "plugins": {},
    "refresquito": {
      "target": "occar/<programme>",
      "waf": { "mode": "On",
               "exceptions": [ { "rule": 942100, "target": "ARGS:query", "reason": "...", "until": "2027-06-30" } ] },
      "clamav": false } } ],
  "services": [], "upstreams": [], "stream_routes": [], "consumers": [], "consumer_groups": [], "global_rules": [],
  "plugin_configs": [], "plugin_metadata": [], "ssls": [], "secrets": [], "protos": []
}
```

Everything outside `waf` and `refresquito` is the native APISIX object. `refresquito` is what the platform adds; the
image removes it before APISIX sees the file. The WAF of a route inherits from the file.

### 2. Path of a change

```
console ── PR ──► opennebula configuration/gateways/*.json ── checks, merge
                                      │ host, every 5 min
                                      ▼
             host: validates, publishes https://gateways.<domain>/<zone>-<segregation>-<traffic>.json
                                      ▲ pull, every 5 min
             APISIX VM: validates, adds WAF and the fixed plugins, writes apisix.yaml, reports the result
```

At worst about 10 minutes after the merge.

**Host.** A small read-only https service on the service interface, unprivileged user, certificate of the platform root.
It answers a file **only to the public network of its own segregation**. `network.toml` has the switch, off at first.
An invalid file is not published: the previous one stays and the reason goes to the state.

**Report.** With each pull the VM sends the digest it has applied, and the result of the last attempt (WAF loaded,
error text). The host keeps the last report per VM and puts it in `topology.json`. No new path towards the console.

**What a route needs besides APISIX** goes in the same pull request or is derived by the host:
- the `[[exception]]` from the segregation to the target programme (TCP 443) in `network.toml`, added with the first
  route to it and proposed for removal with the last one;
- the DNS name: the host sets the route hosts as `DNS_ALIASES` of the VMs; the VM adds them to its ACME certificate.

### 3. Rules (checked in the console, in the CI of opennebula, on the host and in the image)

- Valid against the APISIX schemas of the image version in use.
- `target` is a programme of the **same zone**, and the upstream nodes are the edge proxy of that programme. The one
  other destination is a component of the same segregation (SFTPGo, Kafka, forge).
- Host names under the segregation of the gateway; no two routes with the same host, path, method and priority.
- **Fixed plugins** always win over the route: `coraza-filter`, the body gate, `real-ip`, `prometheus`.
- **Plugins not offered and refused** (my call): those that run code or external programs, or answer before the WAF:
  `serverless-*`, `ext-plugin-*`, `inspect`, `example-plugin`, `mocking`, `script`/`filter_func` fields, the function
  clouds (`aws-lambda`, `azure-functions`, `openwhisk`, `openfunction`) and `public-api`. Also loggers and plugins with
  a free destination address unless it is inside the platform.
- **No secret values**: fields known to hold one (keys, passwords, tokens, private keys) only accept a reference.
- Stream routes only on the ports the image and the firewall allow (2022 today).
- A WAF exception names one rule id, a route and a reason. Never the whole CRS. An expiry date is optional; an expired
  one is flagged on the screen, not removed by itself.

### 4. Coraza

- **Mode per route**: DetectionOnly or On. The body gate follows the mode of the *route*, not of the VM.
- **Going to On** shows first what would have been blocked in the last 7 days on that route: requests, rules, client
  addresses. With no traffic seen it says so and asks for confirmation.
- **From a detection to an exception**: "Create exception" on a detected rule fills in route, rule and argument.
- **Data**: the Coraza lines already reach Wazuh when the VM has `WAZUH_MANAGER`; the backend reads them from the
  indexer with a read-only account. The image must log the route id in each line. Without Wazuh the screen says that
  there is no data, never "0 attacks".

### 5. Console

Platform › Interconnection keeps its page; each APISIX gets **Administer**, which opens a new page. New nav entry
**Gateways** in the same service. The U2M / M2M switch is always visible and part of the address of the page.

```
Gateways › occar/landing        [ U2M ]  M2M
 apisix-u2m-0 running · WAF loaded · applied = git · 3 min ago          1 change asked for (PR)
 Routes | Coraza | Clients | Plugins | Certificates and others | YAML | History
 Route      Host                 Destination      Coraza       ClamAV   24 h
 example    example.occar…       occar/<prog>     Detection    no       12 detected
 [Add route]
```

| Tab | Resources |
|---|---|
| Routes | routes, services, upstreams, stream_routes |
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

0. **Prerequisites (owner)**: a zone with a gateway and a programme. Proposal: `nato/landing`, with `nato/cistest` as
   destination. Decide what to do with the three `nato/integration` requests.
1. **Path**: image (all resource types, digest check, WAF per route, fixed plugins, report, names to ACME, schema
   export), host service, checks in CI. Proven with a hand-written file: U2M and M2M route, broken file, host stopped.
2. **Console: Routes and Coraza**, state, YAML, History.
3. **Console: Clients, Plugins, Certificates and others.**

### 8. Tests that must pass

- An SQL injection: logged on a DetectionOnly route and 403 on an On route **of the same VM**.
- A file that tries to replace `coraza-filter`, use `serverless-pre-function` or carry a key is refused in all four places.
- A broken file, an unreachable host and a reboot with the host stopped: the gateway keeps its routes.
- A U2M change leaves the applied digest of M2M as it was.
- The gateway of another segregation gets 403 for the file.
- An exception stops one rule on one argument of one route, and the same attack elsewhere is still detected.

## Left to the builder

The https server and its unit, field names inside `refresquito`, the form library, the layout of the pages, the shape
of the Wazuh query, and how the CI gets the schemas.
