# Clients of the M2M gateways and the secrets of a zone: proposal

Status: DECIDED by the owner on 2027-01-02: option A; B only for a real client that cannot do otherwise. It answers the open question of section 6 of `2026-12-29-apisix-admin-design.md`
(which store serves a zone) before phase 3 (clients, plugins, certificates). Option A is built.

## The question

A gateway belongs to a zone and serves several programmes. Each OpenBao belongs to the core server of one programme. If the
gateway has to know secrets (client keys, passwords), no store of today is the right one.

## Facts

- The rules of the host already refuse any secret value in the files, and accept `jwt-auth` only with a public key.
- APISIX 3.19 reads Vault with KV version 1 and one fixed token (`secret/vault.lua`): no AppRole and no renewal. A value is
  kept 300 s. OpenBao has KV v1, but nobody has proved this pair here.
- `jwt-auth` takes the claim that names the client (`key_claim_name`), so it can check tokens that Keycloak signs.
- A client certificate cannot be tied to a client of APISIX (the documentation says nothing of it).

Trial of 2027-01-02, APISIX 3.19.0 standalone in a local container, two programmes with one signing key each (RS256, made like
those of a realm, not issued by a real Keycloak), only public keys in the gateway, client named by `azp`:

| Token | Route of cistest | Route of sirtap |
|---|---|---|
| a client of cistest | admitted | 403 |
| a second client of cistest, same public key | admitted | 403 |
| a client of sirtap | 403 | admitted |
| signed by sirtap with the name of a client of cistest | 401 | 401 |
| a client of the realm that is not declared | 401 | 401 |
| expired; `alg: none`; no token | 401 | 401 (no token: not tried) |
| **without an expiry date** | **admitted** | 403 |

## Options

**A. No secret in the gateway (recommended).** Each programme makes its machine clients in its own Keycloak; the gateway has
the public key of that realm and the list of admitted clients, in git. A system without access to Keycloak signs with its own
key and gives us the public one, as in the live test. Nothing to keep, copy, unseal or rotate in the zone, and the gateway does
not depend on another server to admit a call. Cost: the client must be able to ask for a token, or to sign one.

**B. A store on the host.** Root-only files in the host, handed to the VM by the service that already serves its configuration.
Covers clients that only know a fixed key. Cost: secrets outside OpenBao, a way to enter them that is not a pull request, and the
bundle of the gateway becomes secret, in the VM too.

**C. An OpenBao for the zone**, a core server in `<zone>/common`. The cleanest place if there are many secrets. Cost: about
4 GB more, a second set of unseal keys per zone, a fixed token in the VM, and after a restart the clients with a key do not
enter until somebody unseals it.

**Left out:** the OpenBao of one programme (it would hold the secrets of the others); encrypted secrets in git (the key to open
them has the same problem).

## Proposal: A, and B only for a real client that cannot do otherwise

- The Clients tab offers two types: "of the Keycloak of the programme" and "with its own key". No field for a secret.
- A claim of its own instead of `azp`, added by a Keycloak client scope made for the gateway: a token asked for something else
  does not enter. Keycloak always writes an expiry date; for own keys the rules cannot demand it, and the page says so.
- The name of a client carries its programme, unique in the gateway, as now.
- When a realm changes its signing key, the new public key is a pull request. The console can warn when it differs from the one
  the realm publishes. Until it is merged, the clients of that realm do not enter.
- Out of phase 3: key-auth, basic-auth, hmac-auth and login at the gateway (the applications keep theirs).

## Second trial: a real Keycloak (2027-01-02)

Keycloak 26.8.4 with two realms and APISIX 3.19.0, both in local containers. The client is named by the claim
`gateway_client`, which a mapper of its Keycloak client writes. Tokens last 300 s and carry an expiry date.

- Each client enters only its programme (403 in the other one). A client without the claim: 401. A realm that writes the name of
  a client of another programme: 401.
- A client taken out of the file is refused at once with a token still valid; the others do not notice.
- When the realm changes its signing key, new tokens get 401 until the gateway has the new public key, and from then on the
  old tokens get 401. `jwt-auth` holds one public key per client, so a change of key is a short, planned cut for the machine
  clients of that programme, not for the others.

## Third trial: the real gateway (2027-01-02)

A client made in the Keycloak of `nato/cistest` and added from the console (opennebula #248) entered through the M2M gateway of
`nato/landing`: 200 for the document of the API, 401 without a token. petstore refused its data (401 `invalid_audience`): the
application has to trust the client too. The client was deleted in Keycloak afterwards. Details in
`../notes/2027-01-02-apisix-admin-live-tests.md`. The claim is named `key`, not `gateway_client` as in the second trial.

The same with two programmes on the real gateway is still to prove.
