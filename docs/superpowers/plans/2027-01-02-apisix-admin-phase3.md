# Gateways administration, phase 3 (clients, plugins, certificates) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the page of a gateway gets three more tabs: the systems that may call (M2M), the APISIX plugins by form, and the certificate (read only).

**Architecture:** the same as phase 2. The page keeps edits as operations played over the files of git and sends whole files in one pull request; the backend checks and compares; the host stays the gate. Only the public key of each realm is new to read, and the backend asks for it.

**Tech Stack:** Backstage backend plugin `cluster` (express, ajv), console plugin (React, MUI), jest.

**Spec:** option A of `2027-01-02-gateway-clients-secrets-proposal.md` and sections 3, 4 and 6 of `2026-12-29-apisix-admin-design.md` (branch apisix-admin-design, PR #198); the mock-up approved by the owner on 2027-01-02 (~/claude/gateways-mockup, `patch3.py` holds texts and values).

## Global Constraints

- No secret in the gateway, git, the browser storage or a log: clients have only public keys. No key-auth, basic-auth, hmac-auth or openid-connect in the forms.
- Only new tabs and forms inside the gateway page. No other screen changes.
- English and Spanish; light and dark; works at 390 px. Pull requests and code in English. One pull request per gateway.
- The rules of the host decide (`gatewayRules.ts`, same cases as `gatewaylib.py`). The schema, policy and host code do not change.
- What the form does not know of a client, a route or a plugin stays as it is.
- One jest file at a time under `systemd-run --user --scope -q -p MemoryMax=2G`. No full tsc, lint or build on this host: CI does it.

## Decided from the trial with the rules of the host (2027-01-02)

Every output of the forms of the mock-up is accepted. Refused, so the form says it before the review:
- an empty `consumer-restriction.whitelist`: a route that asks for identity needs at least one client;
- a whitelist that names a client that is not in the file: removing a client takes it out of every list;
- no clients while a route asks for identity: the last one cannot be removed.

A limit counted by client has no sense in U2M (nobody is a consumer there): the form offers it only in M2M.

## Review Focus

- The only client of a route is removed or unticked: the form stops and names the route; it never opens the route to the others.
- A new client in a programme whose routes have no list: it enters the ticked routes only, and the ones that were there keep entering.
- A Keycloak that does not answer (sirtap is off): "could not be read", never "the same"; a Keycloak client cannot be added without its key.
- A private key pasted in the form: refused, and it never reaches the draft in sessionStorage or the backend.
- A plugin with fields the form does not know (`cors` with `max_age`): editing it keeps them.

---

### Task 1: backend, keys of the realms (`gatewayKeys.ts`, `gatewaysRouter.ts`)

Produces `GET /:id/keys` → `{ keys: Record<programme, { issuer: string; key?: string; why?: 'unreachable' | 'invalid' }> }` (M2M only; U2M answers `{ keys: {} }`).

- The address is built, never taken from the request: `https://iam.<zone>.<programme>.<domain>/realms/RefresquitoTime`, for the programmes of that gateway. Redirects are not followed, 5 s, 64 KB, cached 60 s. `public_key` of the answer becomes PEM after `crypto.createPublicKey` accepts it and says RSA of 2048 bits or more.
- [ ] Tests: key read; unreachable; not a key; a small key; an unknown gateway is 404; one dead realm does not hide the other.

### Task 2: backend, words and protection (`gatewaysModel.ts`)

- `Weakening.kind` gains `'guard'` (with `plugin: string`): a route, or the whole zone, loses `limit-count`, `limit-req`, `limit-conn`, `uri-blocker`, `ua-restriction` or `request-validation`; and `'limit'` (with `client: string`): a client that stays loses its limit.
- `describe` says `add|change|remove the client X of Z`, `change the key of N clients of Z`, and `change the plugins of the whole zone Z`, instead of `edit the file`.
- [ ] Tests of each; a renamed route that loses its limit counts as `guard` (same `from` as the other kinds); removing a client is not a weakening.

### Task 3: model of the page (`plugins/console/src/gateways.ts`)

- Edits: `client` `{ old?, client: GwClient, routes: string[] }`, `client-del` `{ name }`, `client-key` `{ key }` (every Keycloak client of the part), `plugin` `{ id?, plugin, conf }`, `plugin-del` `{ id?, plugin }`; without `id` it is the global rule `zone` of `zone.json`, which goes away when it is left empty.
- `isKeycloak(c)`: `desc` starts with `keycloak of `. `entersIn(file, name): string[]`. `aloneIn(file, name, routes): string[]`, the routes the edit would leave with no client.
- Admission: no list means every client. A list that again names every client is removed; any other is written in full.
- `outdated` learns the new kinds: a client or a plugin that somebody else added or changed meanwhile.
- Client written: name `<programme>-<label>`, `jwt-auth { key: name, algorithm, public_key }` (RS256 for Keycloak), `limit-count { count, time_window: 60, key: 'consumer_name', rejected_code: 429 }` when there is a limit.
- [ ] Tests of each edit, its undo, and the five lines of Review Focus that are of the model.

### Task 4: Clients tab and form (`clients.tsx`)

- Tab as in the mock-up; in U2M it says there are none and links to M2M. Card of the keys per programme: the same / signs with another key (button that adds `client-key`) / could not be read / not needed.
- Form with the two types, the box of what to create in Keycloak (address, confidential client with service account and no sign-in of people, claim `key` = name), routes, requests per minute (600 by default).
- The draft keeps the edit, never what is typed in the form.
- [ ] The warning of the route form about having no clients points to Clients, not to File.

### Task 5: Plugins tab and forms (`plugins.tsx`)

- List per route and for the whole gateway, with the normal name, the plugin and its value in words. `jwt-auth` and `consumer-restriction` are shown and link to the route and to Clients.
- Forms `limit-count`, `cors`, `redirect`, `response-rewrite`, `ua-restriction`, `uri-blocker`, `gzip`; the other allowed ones as JSON, from `allowed_plugins` of the policy (`GET /` gives the list). One that is already set is edited, not added twice.
- A plugin whose value the form cannot show opens as JSON.
- [ ] Tests (`pluginForms.test.ts`): each form reads back what it writes; unknown fields stay; `cors` with credentials and `*` refused.

### Task 6: Certificates tab (`certificates.tsx`)

- Addresses of the routes and whether the certificate has them: yes when the gateway has applied what git says; "asked for when the change is applied" for the new ones; unknown when the gateway does not report.
- Expiry: "the gateway does not report it yet". The report carries an optional `certificate { until, issuer }`, shown when it comes.
- No button to download the CA: the console does not have it.

### Task 7: whole review

- [ ] Backend and console test files of the gateways, one by one; eslint of the changed files; types of the changed files.
- [ ] Console in the browser against a local backend with sample data: 1440 and 390, both languages and themes; every POST blocked except `/check`.
- [ ] One fresh reviewer over the whole branch; then a draft pull request with the OK of the owner.

## Out of this plan

- The expiry in the report of the VM: next image of APISIX and one field in the host.
- Creating the client in Keycloak from the console.
- The trial through the real M2M gateway: when its VM is up, with the OK of the owner to create a client in the Keycloak of nato/cistest.
