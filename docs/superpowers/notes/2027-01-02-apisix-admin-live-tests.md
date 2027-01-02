# Administration of the APISIX + Coraza gateways: as built, live tests and what is open

Date: 2027-01-02. Design: `../specs/2026-12-29-apisix-admin-design.md`. Clients: `../specs/2027-01-02-gateway-clients-secrets-proposal.md`.
Where the design and this note differ, this note says what exists.

## What is in use

| Part | State |
|---|---|
| APISIX image | 0.1.7 (0.1.6 must not be rolled out: with Coraza in On it refused every file upload of a browser) |
| Host (opennebula) | validates and publishes `configuration/gateways/nato-landing-{u2m,m2m}/` every 5 minutes; the VM reads it every 5 |
| Console | Platform › Interconnection › Gateways: Routes, Access, Coraza, Clients, Plugins, Certificates, File, History |
| M2M gateway | `nato/landing`, 10.102.3.9 |
| U2M gateway | `nato/landing`, 10.102.3.12: a **temporary** VM made by hand, without Wazuh |
| Applications behind them | petstore of `nato/cistest` |

## Live tests

On real VMs of `nato/landing`. Image 0.1.6 on 2026-12-31, 0.1.7 from 2027-01-01.

| What | Result |
|---|---|
| Certificates by ACME, names of the routes included | on their own, about 2 minutes after the start |
| A network that is not in `sources` | no connection |
| SQL injection, XSS, path traversal in DetectionOnly | pass and are logged with route and client address |
| The same in On, also inside JSON and uploads | 403 |
| From merge to applied | 4 min 11 s (Coraza to On), 8 min 4 s (first change from the console), under 7 min (new client) |
| Requests during a change | 727 of 727 and 1296 of 1296 answered |
| A U2M change | the digest of M2M does not move, and the other way round |
| M2M restarted with the host unreachable | serves the last good configuration, then catches up |
| Invalid file | refused, the other type stays. Tried on a **copy** of the published state, not through `main` |
| Login and upload by a person through U2M | work (upload from Firefox 201) |
| M2M, client with its own key | valid token 200; none, expired, other key, `alg: none`, unknown client 401 |
| M2M, client of the real Keycloak of `nato/cistest`, added from the tab Clients (opennebula #248) | the gateway lets it through (200, limit of 600 per minute counted); petstore answers 401 `invalid_audience` to its data, see below |

## What was learned and is not in the design

- **The application has the last word on a token.** Our frameworks check it again: signature of their realm, and the client that
  asked for it. A Keycloak client has to be named in `platform.sso.trustedClients` of the application (python-app-oneke 0.40.0,
  spring-app-oneke 0.17.0) and its service account needs the role. A client with its own key does not work against such an application.
- **A new public name needs the login to know it**: the Keycloak client of the application must accept the address of the route.
  The console opens a second pull request in refresquito-services for it.
- **The limit of a client replaces the one of the route**, it does not add to it.
- **In On, a body over `body_kb` is refused (413)**; routes other than the mailbox stop at 25 MB in any mode.
- **The name of a client is the claim `key`**, the default of `jwt-auth`, for the two kinds of client. A mapper of the Keycloak
  client writes it.

## Differences with the design

- Tab **File** (JSON) instead of YAML; **Certificates** is read only and has no `secrets` nor `protos`.
- No secret in a gateway: key-auth, basic-auth, hmac-auth and login at the gateway are out.
- Edits of one gateway gather in one pull request. A change that lowers the protection says so in the title; giving access
  (a network, a client) is not marked as that, the text of the pull request says it.
- Plugins out of the policy besides the ones of the design: `grpc-web`, `jwe-decrypt`, `authz-casbin`, `openid-connect`, and
  `_meta` in any plugin.
- At most 30 routes per gateway, the number that was measured.

## Accepted limits

- An attack without a valid token gets 401 and leaves no Coraza line, only the access log.
- A request with a very long address may lose its route in the detections: shown as unknown route.
- One client address holds at most half of the room for bodies of a worker; under a distributed load about 1 normal
  request in 1000 may get 503. `limit-conn` is the cure.
- A new name in the certificate that would cost another programme its name waits until the renewal.
- An expired exception stays until a pull request removes it.
- When a realm changes its signing key, its machine clients do not enter until the new public key is merged.

## Open

1. **Two programmes behind one gateway, live.** Only `nato/cistest` has been tried; it needs `nato/sirtap` on: clients, networks
   and names of one against the routes of the other. Tried so far in containers and in the tests of the rules.
2. **Detections from Wazuh.** A gateway of a landing zone cannot reach a manager yet, so the console says "no data".
3. **The definitive U2M gateway**, after 2, in place of the temporary VM.
4. **A call that reaches data with a Keycloak client**, with `platform.sso.trustedClients` deployed.
5. **The expiry of the certificate** on the screen: the VM has to report it (next image).
6. **An upload of 100 MB** through the mailbox route: it failed once in the tests of 0.1.6, cause unknown, and 20 repeats passed.
7. **The time servers**: the images add those of the platform to the public one instead of replacing it. Fix ready, not in an image.
