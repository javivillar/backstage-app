# APISIX + Coraza administration, phase 1: the path — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a JSON file merged in opennebula reaches the U2M or the M2M gateway of its zone within minutes, with Coraza per route and the programmes of the zone segregated from each other, and the host knows what each gateway has applied.

**Architecture:** the files live in opennebula `configuration/gateways/`. The host validates them and serves each one over https only to its own segregation; it also publishes their DNS names. The APISIX image (0.1.6) pulls its file, validates it again with the same library, adds the WAF and the fixed plugins, writes `apisix.yaml` and reports the digest it applied. No console screen in this phase.

**Tech Stack:** Python 3.12 (standard library + `jsonschema` + `PyYAML`), APISIX 3.19.0, coraza-proxy-wasm 0.6.0, Ansible/Packer, systemd, Helm + Terraform (Crossplane).

**Spec:** `docs/superpowers/specs/2026-12-29-apisix-admin-design.md` (this repository)

## Global Constraints

- Three repositories, one branch each, name `gateway-config`, from a freshly fetched `origin/main`, in new worktrees: `~/claude/wt-img-gateway` (refresquito-images), `~/claude/wt-on-gateway` (opennebula), `~/claude/wt-svc-gateway` (refresquito-services).
- **Never** edit `~/opennebula`, `~/refresquito-images` or `~/refresquito-services` directly. Local commits only: no push, pull request, merge, release or deploy without the owner's OK. A merge in opennebula is applied by the host as root within 5 minutes.
- Merge order when authorised: opennebula (switch off) → image release and registration → services → switch on.
- `[gateways] enabled = false` by default: with it off, nothing changes on the host.
- One directory per zone, segregation and traffic, `<zone>-<landing|integration>-<u2m|m2m>/`, with `zone.json` and one `<programme>.json` per programme (spec, section 1b). One APISIX VM per type; no high availability.
- WAF defaults: `DetectionOnly`, paranoia 1, `body_kb` 1024, `max_args` 1000.
- `coraza-filter`, the body gate, `real-ip` and `prometheus` always win over the file, wherever a plugin can be.
- No secret in a file, a log line or a report. A failed step never removes the last good configuration.
- Code, comments and docs in English. Commits end with the attribution line of the session.
- Building an image and booting test VMs take RAM on the KVM host: check `free -g` first, need 10 GB free, one VM at a time.

## Decisions this plan adds to the spec

- **Address:** `https://config.<zone>.<segregation>.<domain>:8444/<traffic>.json`, on `[pki.vm] ip`. The certificate is signed on the host by the VM intermediate CA of that segregation (made by `vm-pki`), so there is no root passphrase and the VM already trusts it. `config` becomes a reserved DNS label.
- **Bundle:** the host serves one document per traffic, `{"parts": {"zone": {...}, "cistest": {...}}}`, made of the last good version of each file. The image joins the parts; ids become `<part>_<id>` (`_` is not allowed in a programme name, so there is no clash).
- **Kinds:** the publisher keeps a table `KINDS = {"u2m": ..., "m2m": ...}` (name → validator), so the SFTPGo mailbox can be added later. Only these two are built.
- **Digest:** sha256 (hex) of the served bytes, sent as `ETag`. The VM pulls again right after applying, to report at once.
- **One library, two copies:** `gatewaylib.py` is written in refresquito-images and copied to opennebula with its fixtures; a test compares the sha256 written in `gatewaylib.lock`.
- **Refused in phase 1:** non-empty `ssls`, `secrets` and `stream_routes` (phase 3, or read-only by design).

## Review Focus

1. A file with one wrong route: that whole file is refused and its previous version stays; the reason names the route; the files of the other programmes are applied. (Task 2, Task 6)
2. `"sources": []` or a file removed from git: nobody gets in and the routes go, but SSH and ACME port 80 keep working. (Task 4)
3. A new host name whose certificate is not issued yet: existing names keep serving with the current certificate. (Task 4)
4. Exceptions with odd characters (`ARGS:a b`, quotes, newlines): refused, never written into a Coraza directive. (Task 2)
5. The host clock, or the service, restarts: the last report survives and an old report is shown with its age, not as current. (Task 7)

---

### Task 1: Facts about Coraza per route (spike, refresquito-images)

The spec depends on four behaviours nobody has seen. Run the pinned APISIX container with rootless Podman on this machine (`--network` of its own, ports on 127.0.0.1), with the `config.yaml` of the image and hand-written `apisix.yaml` files.

**Files:**
- Create: `docs/superpowers/notes/2026-12-29-coraza-per-route.md`

**Interfaces:**
- Produces: for each question, the exact directive or setting that works, used by Task 3.

- [ ] **Step 1:** Two routes, one `On` and one `DetectionOnly`, in the same APISIX. `curl` the SQL injection `?id=1%27%20OR%20%271%27%3D%271` on both. Expected: 403 and 200, both logged.
- [ ] **Step 2:** One exception on one argument. Try, before `Include @owasp_crs/*.conf`: `SecAction "id:9001001,phase:1,pass,nolog,ctl:ruleRemoveTargetById=942100;ARGS:query"`. If it has no effect, `SecRuleUpdateTargetById 942100 "!ARGS:query"` after the include. Record the one that silences 942100 on `query` and still detects it on `id`.
- [ ] **Step 3:** Paranoia level: `SecAction "id:9000900,phase:1,pass,nolog,setvar:tx.blocking_paranoia_level=2"` before the CRS include. Record a request detected at 2 and not at 1.
- [ ] **Step 4:** Route id and client address in each detection. Look at what the log line carries; if it lacks them, find a field present both there and in the access log (request id) and record how to join them. Record a real line of each.
- [ ] **Step 5:** Memory with 1, 10 and 30 routes, each with a different WAF configuration: RSS of the workers at start and after 200 requests. **Stop and ask the owner if 30 routes take more than 1.5 GB**: the WAF would then need shared profiles instead of one configuration per route.
- [ ] **Step 6:** `GET 127.0.0.1:9090/v1/schema`: save it, and record whether the plugin schemas keep `encrypt_fields` (the fields that hold secrets).
- [ ] **Step 7:** Commit the note: `docs: how Coraza behaves per route in APISIX 3.19`.

**Result (2026-12-29, refresquito-images `docs/superpowers/notes/2026-12-29-coraza-per-route.md`)**, binding for the tasks below:
- Exception: `SecAction "id:<9001001+n>,phase:1,pass,nolog,ctl:ruleRemoveTargetById=<rule>;<target>"` before the CRS include; paranoia: `SecAction "id:9000900,phase:1,pass,nolog,setvar:tx.blocking_paranoia_level=<n>"`.
- About 11 MB per route and worker (869 MB with 30 routes): one WAF configuration per route is fine, **at most 30 routes per gateway** (`max_routes`).
- Each rewrite of `apisix.yaml` leaks that memory again and the 4th or 5th ends in 503: **every change of the file is followed by a graceful `openresty -s reload`**.
- Changes must not pile up: 845 MB warm, 1291 at the peak of one reload, 2558 after two with requests held, 3 GB after three. **No new change is applied while a worker of the previous one is still shutting down.** An APISIX VM needs 4 GB or more.
- A comma in the target of an exception injects actions (`ctl:ruleEngine=Off` let the attack pass) and `/.*/` silences a rule everywhere: the allow-list of Task 2 is a security control, matched on the whole string (`re.fullmatch`).
- **One WAF context per route, not per client.** APISIX builds a Coraza context (10.6 MB per worker) for each (route, consumer) pair, refused consumers included: 112 MB with 1 consumer, 419 with 30, 470 after 5 refused. The image replaces one line of `apisix/wasm.lua` (`get_plugin_ctx_key` returns a constant, since the contexts already live in the plugin conf table of the route): 111 MB with 1 and 108 with 30; 6000 requests with forced collection and 6 reloads without a fault. Coraza **stays in the access phase**: in rewrite it would also see unauthenticated requests, but with jwt-auth it stopped running phases 2 and 3 on later requests (cause unknown).
- Rules on responses only log: a phase 3 `deny` still answers 200, today too.
- Coraza lines carry no route id: the access log gets `route=` and both share the request id.
- A `Host` that is an IP address is blocked in On: tests use a host name.

### Task 2: `gatewaylib`, the rules of a file (refresquito-images)

**Files:**
- Create: `hardening/roles/apisix/files/gatewaylib.py`
- Create: `hardening/roles/apisix/files/gateway-policy.json`
- Read: `hardening/roles/apisix/files/apisix-schema-3.19.0.json` (committed by Task 1)
- Test: `tests/unit/test_gatewaylib.py`, `tests/unit/gateway-cases.json`

**Interfaces:**
- Produces:
  - `RESOURCES: tuple[str, ...]` = routes, services, upstreams, stream_routes, consumers, consumer_groups, global_rules, plugin_configs, plugin_metadata, ssls, secrets, protos
  - `class GatewayError(ValueError)` with `.problems: list[str]`
  - `load(raw: bytes, policy: dict, schema: dict, facts: dict | None = None) -> dict`: one parsed file, or `GatewayError` with **every** problem
  - `merge(parts: dict[str, dict]) -> dict`: the native APISIX objects of all the parts, already segregated; each route keeps `refresquito = {"part", "waf", "clamav"}` with its WAF resolved (route over programme over zone)
  - `clashes(parts: dict[str, dict]) -> dict[str, list[str]]`: part → problems only visible with all the parts (same host in two parts, same `jwt-auth` key, more than `max_routes` = 30 routes in total)
  - `digest(raw: bytes) -> str`
  - `bundle(raw: bytes) -> dict[str, bytes]`: part → its JSON bytes, from `{"parts": {...}}`; `GatewayError` if it is not that
  - `facts` (host only): `{"domain": str, "targets": {"nato/cistest": "10.102.2.10"}, "components": ["10.102.4.0/24"]}`; with `None` (the image) the target addresses are not checked

`gateway-policy.json` holds `allowed_plugins`, `auth_plugins`, `secret_fields` (plugin → fields, from `encrypt_fields`) `max_routes` (30) and `reserved_labels` (`platform`, `acme`, `config`). `allowed_plugins` is the `plugins:` list of `config.yaml` **minus**: every `serverless-*`, `ext-plugin-*`, `ai*`, `*-logger`, `*-logging`; and `inspect`, `example-plugin`, `mocking`, `fault-injection`, `public-api`, `aws-lambda`, `azure-functions`, `openwhisk`, `openfunction`, `datadog`, `lago`, `loggly`, `syslog`, `sls-logger`, `tencent-cloud-cls`, `zipkin`, `echo`, `mcp-bridge`, `openapi-to-mcp`, `chaitin-waf`, `forward-auth`, `opa`, `proxy-mirror`, `kafka-proxy`, `http-dubbo`, `degraphql`, `dingtalk-auth`, `feishu-auth`, `body-transformer` (its templates run Lua), `wolf-rbac`, `authz-casdoor`, `cas-auth`, `saml-auth`, `ldap-auth`, `ldap-auth-advanced`, `clamav-scan` (set by `refresquito.clamav`), `ip-restriction` (set from `sources`), and the four fixed ones.

**Closed doors** (read in the source of APISIX 3.19; each one gets a case in `gateway-cases.json`):

| Door | Rule | Problem |
|---|---|---|
| `_meta` in **any** plugin: `pre_function` runs Lua, `priority` moves it before the WAF, `filter` and `disable` skip an authentication | refused at any depth, `multi-auth` and `workflow` included | `_meta is not allowed` |
| the plugins of a consumer or a consumer_group replace those of the route | a consumer only has auth plugins and `limit-*`; a group only `limit-*` | `is not allowed in a consumer` |
| plugins nested in `multi-auth` (`auth_plugins`) and `workflow` (`actions`) | checked as any other, secrets included | the fragment of the plugin |
| an upstream written inside a route, a service or `traffic-split` | only `upstream_id` | `use upstream_id` |
| `discovery_type`, `service_name`, or a `tls` client key in an upstream | refused | `is not allowed in an upstream` |
| a route without `hosts`, or with `host`, `remote_addr(s)` or `script_id` | `hosts` with at least one name; the others refused | `hosts` / `is not allowed in a route` |
| `${{` in any value or field name: APISIX replaces it in the raw text of `apisix.yaml` before parsing, so a file could drop its own WAF or delete another programme | refused everywhere; `merge` and the render (Task 3) also refuse to write a result that contains it | `${{ is not allowed` |
| a field named `<<`: the YAML reader of APISIX (lyaml) merges it even when it is quoted, so what it reads is not what was validated | refused at any depth, by `load`, by `merge` and by the render on the final document; every string of the output is quoted | `<< is not allowed` |
| `openid-connect` with `bearer_only` accepts any token of the realm | out of `allowed_plugins` until phase 3 | `openid-connect is not allowed` |
| `anonymous_consumer` in an auth plugin | refused | `anonymous_consumer` |
| `consumer-restriction` with a `type` other than `consumer_name`, a `blacklist` or `allowed_by_methods` | refused; the final one is always written by `merge` | `consumer-restriction` |
| `limit-*` with a `policy` other than `local`; `oas-validator` with `spec_url` | refused | `only the local policy`; `spec_url` |
| `authz-keycloak` addresses outside `https://<name>.<domain>` | refused when `facts` is given | `is outside the platform` |

An authentication may come from the route, its service or its `plugin_config`: the checks of M2M and the `consumer-restriction` look at the three together.

- [ ] **Step 1: Write the failing tests.** `gateway-cases.json` is a list of `{"name", "file", "facts", "problems"}`; `problems` are fragments that must each appear in one problem, `[]` = valid. The console reuses this file in phase 2. The test runs every case:

```python
def test_cases(self):
    for c in CASES:
        with self.subTest(c["name"]):
            raw = json.dumps(c["file"]).encode()
            if not c["problems"]:
                gatewaylib.load(raw, POLICY, SCHEMA, c.get("facts")); continue
            with self.assertRaises(gatewaylib.GatewayError) as e:
                gatewaylib.load(raw, POLICY, SCHEMA, c.get("facts"))
            for p in c["problems"]:
                self.assertTrue(any(p in x for x in e.exception.problems), (p, e.exception.problems))
```

Cases, with their fragment:

| Case | Problem |
|---|---|
| a U2M file of `cistest`, and a `zone.json` with a route to a component | valid (two cases) |
| an M2M route with `jwt-auth` | valid |
| an M2M route with no auth plugin and no `no_auth_reason` | `route api: name how the client identifies itself` |
| `coraza-filter` in a route, a service, a plugin_config, a consumer, a consumer_group and a global_rule (six cases) | `coraza-filter is set by the platform` |
| `serverless-pre-function` in a plugin_config | `serverless-pre-function is not allowed` |
| `script`, and `filter_func`, in a route | `code is not allowed` |
| `key-auth` with a literal `key`; with `$ENV://X`; with `$secret://vault/1/a/b` | `consumers/app: key must be a reference`; for the other two `not available yet` (APISIX takes the text of a reference it cannot resolve as the key itself, and that text is in git) |
| non-empty `ssls`, `secrets`, `stream_routes` | `not available yet` |
| `part` `boxer` in a file of `nato` | `boxer is not a programme of nato` |
| in `cistest`, an upstream node that is the edge proxy of `sirtap`; in `zone`, one that is not a component | `is not the edge proxy of nato/cistest`; `is not a component` |
| `global_rules` and `plugin_metadata` in the file of a programme | `only in zone.json` |
| a reference (`upstream_id`, `service_id`, `plugin_config_id`, `group_id`) to an id that is not in the file | `is not in this file` |
| an authenticated route in a file without consumers (`key-auth`, `jwt-auth`...; not `openid-connect`) | `no consumer can enter` |
| a host outside `<label>.<zone>.<segregation>.<domain>`, one with two labels, one with a wildcard | `host` |
| host label `acme` | `reserved` |
| two routes with the same host, uri, methods and priority | `same as route` |
| an exception with no reason; with rule `942`; with target `ARGS:a b`, `ARGS:x"`, `ARGS:q,ctl:ruleEngine=Off`, `ARGS:/.*/`, `ARGS:a;b`, `ARGS:a\|b`, `ARGS:q` + newline (one case each) | `exception` |
| `sources` with `0.0.0.0/0`; with an origin `internet` | `sources` |
| `"sftp": true` in a source of a U2M file | `sftp only enters by m2m` |
| two wrong routes | both route ids, in one error |
| not JSON; a JSON list; `traffic` `x2x` | `not a gateway file` |

An exception target must match `^(ARGS|ARGS_NAMES|REQUEST_COOKIES|REQUEST_HEADERS):[A-Za-z0-9_.\-]{1,64}$|^REQUEST_BODY$` (the name is mandatory), at most 20 per route, and a rule `^9\d{5}$`.

And the segregation, on `merge` and `clashes`, with `cistest` and `sirtap` both declaring route `api`, upstream `api` and consumer `app`:

```python
def test_equal_ids_do_not_clash(self):
    self.assertEqual({r["id"] for r in m["routes"]}, {"cistest_api", "sirtap_api"})
    self.assertEqual(route("cistest_api")["upstream_id"], "cistest_api")
def test_consumers_of_one_do_not_enter_the_other(self):
    self.assertEqual(route("cistest_api")["plugins"]["consumer-restriction"]["whitelist"], ["cistest_app"])
def test_own_restriction_only_narrows(self): ...      # a whitelist of the file keeps only its own consumers, renamed
def test_auth_inherited_from_a_service_also_gets_the_restriction(self): ... # and from a plugin_config
def test_sources_per_programme(self):
    self.assertEqual(route("cistest_api")["plugins"]["ip-restriction"]["whitelist"], ["192.0.2.0/24"])
def test_shared_limit_groups_are_prefixed(self): ...  # limit-count "group": "g" -> "cistest_g"
def test_waf_inheritance(self): ...                   # route over programme over zone
def test_same_host_in_two_parts(self):
    self.assertEqual(set(clashes(parts)), {"cistest", "sirtap"})
```

An own `ip-restriction` of a route is refused: the platform sets it from `sources`. Every reference the prefix must follow is listed in the library as one constant, `REFERENCES`, `traffic-split` upstreams included.

- [ ] **Step 2:** Run `python3 tests/unit/test_gatewaylib.py`. Expected: FAIL, no module `gatewaylib`.
- [ ] **Step 3:** Implement the library. Validate each resource against `schema["main"][...]` and each plugin against `schema["plugins"][name]["schema"]` with `jsonschema.Draft7Validator` (Draft 4 ignores `const`, `if` and `exclusiveMinimum`), with the schema defaults filled in first, as APISIX does, after removing `refresquito`; Lua exports an empty array as `{}`, so treat `{}` as `[]` where the schema asks for an array.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit: `apisix: gatewaylib, the rules of a gateway file`.

### Task 3: Render a gateway file (refresquito-images)

**Files:**
- Modify: `hardening/roles/apisix/files/refresquito-apisix-render`
- Test: `tests/unit/test_apisix_render.py`

**Interfaces:**
- Consumes: Task 1 (directives), Task 2 (`load`, `merge`); `gateway` below is the result of `merge`.
- Produces: `render(env: dict, gateway: dict | None = None) -> str`; `waf_conf(mode, extra=(), paranoia=1, exceptions=()) -> dict`. With `gateway=None` the output is byte for byte the one of 0.1.5.

- [ ] **Step 1: Write the failing tests** (class `GatewayFile`, a file with route `a` in `On` with one exception and route `b` that inherits `DetectionOnly`):

```python
def test_mode_is_per_route(self):
    self.assertIn("SecRuleEngine On", conf(r["a"])); self.assertIn("SecRuleEngine DetectionOnly", conf(r["b"]))
def test_body_gate_follows_the_route(self):
    self.assertIn("local limit, max_args, refuse = 1048576, 1000, true", gate(r["a"]))
    self.assertIn("1048576, 1000, false", gate(r["b"]))
def test_exception_only_on_its_route(self):
    self.assertIn("942100", conf(r["a"])); self.assertNotIn("942100", conf(r["b"]))
def test_every_resource_reaches_apisix(self):       # one object of each of the nine types allowed in phase 1
    self.assertEqual(set(doc) - {"ssls"}, {"routes", "services", "upstreams", "consumers", "consumer_groups",
                                           "global_rules", "plugin_configs", "plugin_metadata", "protos"})
def test_refresquito_is_removed(self):
    self.assertNotIn("refresquito:", text)
def test_file_wins_over_the_context(self):          # APISIX_UPSTREAM_NODES, APISIX_WAF_MODE=On and APISIX_ROUTES_URL set
    self.assertNotIn("refresquito-default", r); self.assertIn("DetectionOnly", conf(r["b"]))
def test_health_and_mailbox_stay(self):
    self.assertIn("refresquito-health", r); self.assertIn("refresquito-sftpgo", r)
def test_route_id_reaches_the_access_log(self): ...  # the first function of serverless-pre-function sets $refresquito_route
def test_clamav_true_adds_the_plugin(self): ...     # {"host": "127.0.0.1", "port": 3310}
def test_without_a_file_nothing_changes(self): ...  # equal to the fixture rendered with 0.1.5, saved before the change
```

- [ ] **Step 2:** Run `python3 tests/unit/test_apisix_render.py`. Expected: the new class FAILS, the old tests pass.
- [ ] **Step 3:** Implement, with the `access_log_format` and the `http_server_configuration_snippet` of the note in `config.yaml` (also Modify that file). Fixed plugins are **assigned**, not `setdefault`, on every route, also with a `service_id` or `plugin_config_id`.
- [ ] **Step 4:** Run it again. Expected: PASS, old tests included.
- [ ] **Step 5:** Commit: `apisix: render a gateway file, Coraza per route`.

### Task 3b: One WAF context per route (refresquito-images, after Task 4)

**Files:**
- Create: `hardening/roles/apisix/files/lua/apisix/wasm.lua` (the file of APISIX 3.19.0 with one line changed and a comment that says why)
- Modify: `hardening/roles/apisix/tasks/main.yml`, the quadlet or `config.yaml` if the path needs it, `defaults/main.yml` (`apisix_wasm_lua_sha256`), `refresquito-apisix-check`
- Test: `tests/unit/test_apisix_wasm_patch.py`

- [ ] **Step 1: Write the failing tests:** the file differs from the pinned original in that function only (the original is a fixture with its sha256); the build task compares the sha256 of `/usr/local/apisix/apisix/wasm.lua` **in the container image** and fails if it changed, so an APISIX upgrade cannot be silently shadowed.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement: `extra_lua_path` finds the copy first, read-only, owned by root.
- [ ] **Step 4:** Run them, and all of `tests/unit`. Expected: PASS.
- [ ] **Step 5:** Commit: `apisix: one Coraza context per route, whatever the clients`.

### Task 4: Pull, apply, report, and who gets in (refresquito-images)

**Files:**
- Create: `hardening/roles/apisix/files/refresquito-gateway-pull` (Python)
- Create: `hardening/roles/apisix/files/refresquito-gateway-firewall` (bash)
- Modify: `net-88-refresquito-apisix`, `refresquito-apisix-render.service` (run the pull, which calls the render), `tasks/main.yml` (files, `python3-jsonschema`), `hardening/roles/acme-client/files/refresquito-acme` (extra names), `scripts/build.sh`/`versions.env` (0.1.6)
- Test: `tests/unit/test_gateway_pull.py`

**Interfaces:**
- Consumes: `gatewaylib.load`, `merge`, `digest`, `render(env, gateway)`. Each part is validated apart: a refused part keeps its last good version and the others are applied.
- Produces:
  - Context: `APISIX_GATEWAY_URL` (https). Empty: exactly the behaviour of 0.1.5.
  - Request headers read by Task 7: `X-Gateway-VM`, `X-Gateway-Applied` (digest or `none`), `X-Gateway-Result` (`ok` | `refused` | `failed`), `X-Gateway-Waf` (`loaded` | `missing`), `X-Gateway-Detail` (at most 500 printable ASCII characters), `If-None-Match`.
  - State in `/var/lib/refresquito-gateway/`: `current.json` (last good), `sources` (one CIDR per line), `names`.
  - `pull(url, state, fetch, apply) -> str` returning the result word; `fetch` and `apply` are injected in the tests.

- [ ] **Step 1: Write the failing tests**

```python
def test_good_file_is_applied_and_kept(self): ...            # current.json == served bytes; second request carries its digest and "ok"
def test_refused_file_keeps_the_last_good(self): ...         # apply not called; result "refused"; detail names the route
def test_unreachable_host_keeps_the_last_good(self): ...     # URLError: apply not called, exit 0, one warning line
def test_one_refused_part_does_not_stop_the_others(self): ... # result "refused", detail starts with "cistest:", sirtap applied
def test_304_does_not_write(self): ...
def test_change_waits_for_the_old_workers(self): ... # old workers still draining: nothing written, result "ok" with the old digest, applied at the next run
def test_404_withdraws_the_routes(self): ...                 # the file left git: health route only, sources empty
def test_403_and_500_keep_the_last_good(self): ...
def test_reboot_without_host_uses_current_json(self): ...
def test_detail_has_no_newline_and_is_cut_at_500(self): ...
def test_names_are_the_route_hosts_sorted(self): ...
```

- [ ] **Step 2:** Run `python3 tests/unit/test_gateway_pull.py`. Expected: FAIL, file not found.
- [ ] **Step 3:** Implement the pull. TLS verified against the system store. Limit the answer to 1 MB. Write `current.json` with a rename, only after the render succeeded. After every change of `apisix.yaml` (this pull, the render and the TLS hook) reload nginx gracefully in the container, with `worker_shutdown_timeout: 240s` in `config.yaml` (a change waits for the old workers anyway, so a longer time does not raise the memory peak, and it cuts fewer long transfers); never when the content is the same. Three seconds after a change, look in the journal of `apisix` for a rejected item since the write; if there is one, the result is `failed` with that line.
- [ ] **Step 4:** Implement the firewall. nftables/ufw `before.rules` redirects TCP 443 to 9443. With a gateway URL, the rules of net-80 for 9080 and 9443 are removed and 9443, and 2022 when the mailbox is on, are opened only to the union of the `sources` of every part (2022: only the sources with `"sftp": true`, none by default; the web route of the mailbox gets an `ip-restriction` with the same list); 22, 9091 and 80 (ACME) are not touched. Without a URL, only the redirect is new.
The pull also refuses a part that claims a name of `APISIX_SFTPGO_HOSTS`: it belongs to the mailbox (test `test_mailbox_host_is_refused`).

With a gateway file, `render(env, gateway, mailbox_sources=())` writes the web route of the mailbox only when `APISIX_SFTPGO_HOSTS` is set **and** there is at least one `sftp` source; else it leaves the route out with one line in the journal, because without hosts it would take paths of the programmes (tests `test_mailbox_without_hosts_is_left_out`, `test_mailbox_without_sources_is_left_out`, `test_mailbox_takes_the_sftp_sources`). The pull catches the `SystemExit` of the render and reports `failed`. `clashes` is called with `max_routes=policy["max_routes"]`; of two parts that clash, the one already applied with that host keeps it, and if neither had it both are refused (test `test_the_owner_of_a_host_keeps_it`).
- [ ] **Step 5:** ACME: `refresquito-acme` adds the names of `/var/lib/refresquito-gateway/names`, when it exists, to `REFRESQUITO_TLS_NAMES`, dropping (with a log line) those that do not resolve yet, so one missing name does not block the rest. The pull runs `refresquito-acme renew-if-due` when `names` changed.
- [ ] **Step 6:** Run the tests and `shellcheck` on the shell files. Expected: PASS, no finding.
- [ ] **Step 7:** Commit: `apisix 0.1.6: pull the gateway file, report, firewall by sources`.

### Task 4b: A client cannot switch the firewall off (image, added 2026-12-29)

Evidence: `coraza-vm-report.md` and `coraza-vm-repro/` in the workspace of this plan. Two faults of coraza-proxy-wasm 0.6.0 and the
wasm module of APISIX 3.19.0, present without our patch: (A) when the memory of Coraza in a worker passes 2 GiB, requests
pass without inspection, also in On; (B) a JSON body of 81 levels stops the Coraza of the worker (503).

**Files:** the body gate in `refresquito-apisix-render`, `lua/apisix/wasm.lua`, `refresquito-apisix-check`, `docs/apisix-coraza.md`, tests in `tests/unit/`.

- [ ] **Step 1:** Tests that fail today on the real APISIX with the real wasm: the nested body; the body with long names and 1000 values; 60 requests of 1 MB held at once, followed by an attack that must answer 403.
- [ ] **Step 2:** The gate refuses, before Coraza: a JSON body of more than 32 levels, more than 256 KB of names (name length times values), or not valid JSON. In On: 400 (413 for the size). In DetectionOnly: it is logged, and the body does not reach Coraza if it could stop it.
- [ ] **Step 3:** The gate limits the bytes of bodies under inspection at the same time in each worker, so that clients cannot reach the memory limit; over it, 503 with `Retry-After` in On, for the routes with WAF only.
- [ ] **Step 4:** The last barrier: each worker watches the memory of its Coraza, with a limit from the RAM of the machine and always below 2 GiB. Over it, or after a failed call to the VM, nginx is reloaded, at most once every few minutes, with a log line. Meanwhile a route in On never lets a request pass without inspection (503).
- [ ] **Step 5:** `refresquito-apisix-check` tries the self-test on every worker and reports the memory and the reloads.
- [ ] **Step 6:** Docs, with the limits for applications. Commit: `apisix: a request body cannot stop Coraza or make it look away`.

### Task 4c: A change of routes does not make the requests wait (image, added 2026-12-29, chosen by the owner)

Evidence and prototype (not reviewed, with counters of its bench): `no-reload-spike.md` in the workspace of this plan. Today each reload makes
all requests wait 8 to 13 s while the workers load Coraza. It starts from the result of Task 4b and keeps all its protections. One reload for each change stays.

**Files:** `lua/apisix/wasm.lua`, `refresquito-apisix-render`, `refresquito-apisix-gateway` (the pull), the build check of the replaced APISIX files, `docs/apisix-coraza.md`, tests in `tests/unit/`.

**Interfaces:** each worker writes one journal line when all kinds of objects have the version of the file and their contexts exist: `refresquito: version <V> in use, refused: <kind/id list or none>`. The pull reads only this form, from the error channel, as it reads the refusals today.

- [ ] **Step 1:** Tests that fail today, on the real APISIX with the real wasm: a reload with 30 routes under constant traffic, longest wait under 1 s and no failed request, with 2 CPUs and with 1; a refused change (route, consumer, Coraza directive) is found and the previous file is back; two writes within one second, both workers use the second.
- [ ] **Step 2:** `wasm.lua`: the Coraza contexts are kept by the text of their configuration; one that no object names is deleted, never while a request uses it. A request ends with the context it began with.
- [ ] **Step 3:** `wasm.lua`: the module and the contexts are loaded in the nginx master (`init_by_lua`). An error there (bad directive, broken YAML, missing file) never stops the master; the route answers 503 in On, not uninspected.
- [ ] **Step 4:** The render gives each written file a later whole second as mtime.
- [ ] **Step 5:** The pull waits for the version line of every current worker in place of "began after the reload"; no line within the time limit counts as "not known", as today. On a refusal it writes the previous file at once.
- [ ] **Step 6:** The memory watch of Task 4b is right after a fork (RSS or touching mappings, not the biggest mapping). Its tests and all those of 4b pass again with the module in the master.
- [ ] **Step 7:** Docs: what still pauses (start, restart, `config.yaml`, 3 to 4 s of slow answers when the WAF text of all routes changes); `unique_id` of Coraza repeats between workers, `request_id` does not. The checksum of the replaced APISIX file stays in the build.
- [ ] **Step 8:** Commit: `apisix: a change of routes does not make the requests wait`.

In the VM (Task 5): longest wait of a reload under traffic, HTTP/2 and TLS under load, a transfer through the stream of the mailbox that is open during a reload, `clamav-scan`, a worker killed, and memory after 12 reloads.

### Task 5: Build the image and prove it on a VM (refresquito-images)

**Files:**
- Create: `tests/smoke-in-vm-apisix-gateway.sh`
- Modify: `tasks/main.yml` (the build fails when `apisix-schema-3.19.0.json` differs from the `/v1/schema` of the pinned container), `docs/apisix-coraza.md`, `docs/tls-acme.md`

- [ ] **Step 1:** Write the smoke script. A local https server with a throw-away CA plays the host. Checks, each one `check "<name>" "<command>"` as in `smoke-in-vm-apisix.sh`:
  - SQL injection: 200 and logged on route `b`, 403 on route `a`, same VM;
  - the exception silences 942100 on `query` of route `a`, still 403 on `id`;
  - 30 clients and 5 refused ones on one route: the memory of each worker grows by one context, not by 35; the same on a route with `service_id` and on one with `plugin_config_id`; an attack in the body is still 403 for each client after a first clean request;
  - `package.searchpath` in the running container finds the copy of `apisix/wasm.lua` of the image, not the built-in one (add it to `tests/smoke-in-vm-apisix.sh`), and `refresquito-apisix-check` passes with the podman of the VM;
  - 2000 requests at a time over several routes with 30 clients: no 5xx, and every `[error]` line of the log is read and explained;
  - the same with an argument `a.b`, one `a-b` and the header `X-Test-Id` (the allow-list admits `.` and `-`, the spike did not try them): each exception silences only its own name. If one does not, take that character out of the allow-list;
  - two programmes with the same ids: each host name reaches its fake upstream; a JWT of the consumer of one gets 403 on the other; an address in the `sources` of only one gets 403 on the other;
  - a wrong part of one programme: the other one takes its change;
  - 443 answers from an address of `sources`; from another network namespace it does not; 22 still does;
  - 30 routes and 8 changes of the file with traffic: no 5xx, and the workers end under 1.2 GB in total; record the peak during a reload;
  - with the mailbox on: 2022 answers to a source with `sftp` and not to one of another programme without it;
  - the access log has the real client address;
  - a file with `coraza-filter` is refused and the routes stay;
  - the server stopped, then a container restart: the routes stay;
  - the file gone (404): 404 on the hosts, health still 200.
- [ ] **Step 2:** Check `free -g`, then `scripts/build.sh apisix`, `IN_VM=smoke-in-vm-apisix.sh tests/smoke-test-vm.sh out/refresquito-apisix-coraza-ubuntu2404-0.1.6.qcow2` and the same with the new script. Expected: `0 failed` in both, and the CIS result not below 585/627.
- [ ] **Step 3:** Document the context variable, the file and the report. Commit with the evidence folder, as in 0.1.5: `apisix 0.1.6: evidence and docs`.

### Task 6: The files and their rules on the host (opennebula)

**Files:**
- Create: `configuration/gateways.py`, `configuration/gateways/README.md`, `configuration/gatewaylib.py` + `gateway-policy.json` + `apisix-schema-3.19.0.json` + `gatewaylib.lock` (copies of Task 2)
- Modify: `configuration/configuration.py` (load `[gateways]`), `configuration/network.toml`
- Test: `configuration/test_gateways.py` (and the copied `gateway-cases.json`)

**Interfaces:**
- Consumes: `gatewaylib.load`, `net.programs()`, `cluster_vip(net, p)`, `net.rules`, `console.covers`.
- Produces:
  - `net.gateways: dict` = `{"enabled": False, "port": 8444, "wazuh": {}}`
  - `requests(gdir: Path) -> list[Path]`
  - `facts(C, net, seg) -> dict` (the `facts` of Task 2; a target needs a cluster and an `[[exception]]` segregation → programme TCP 443)
  - `check(C, net, directory: Path, published: dict) -> tuple[dict[str, dict], dict[str, list[str]]]`: the parts to serve and the problems of each part. With a clash, the part already published with that host keeps it and the other is refused; if neither is published, both are refused

```toml
[gateways]
# The configuration of the APISIX gateways (configuration/gateways/*.json), served to each landing or integration
# segregation. Needs vm-pki of that segregation.
enabled = false
port = 8444
# The Wazuh of the gateways of a zone: one per zone. Changing it moves them to another manager.
# [gateways.wazuh.nato]
# program = "nato/sirtap"
# manager = "<node or VIP address>"
# event_port = 31514
# enroll_port = 31515
```

The ports are the NodePorts of `charts/wazuh-oneke/values.yaml` (2026-12-29).

- [ ] **Step 1: Write the failing tests**: the copied cases pass; the lock matches the copied files; `test_name_must_match_content` (`nato-landing-u2m/cistest.json` with `"traffic": "m2m"` or `"part": "sirtap"` → `does not match the file name`); `test_undeclared_segregation` (`nato/integration` → `is not in network.toml`); `test_target_without_exception` → `has no exception to nato/cistest TCP 443`; `test_unknown_wazuh_program_is_a_config_error`; `test_one_bad_part_does_not_affect_the_others`; `test_published_part_keeps_its_host`.
- [ ] **Step 2:** Run `cd configuration && python3 -I test_gateways.py`. Expected: FAIL.
- [ ] **Step 3:** Implement. Then run every `test_*.py` of `configuration/` one by one. Expected: PASS.
- [ ] **Step 4:** Commit: `gateways: files of the APISIX gateways and their rules`.

### Task 7: The https service and the reports (opennebula)

**Files:**
- Create: `configuration/gateway_server.py` (standard library only)
- Modify: `configuration/gateways.py`, `configuration.py` (`ensure_gateways` in `apply`, removal in `uninstall`, firewall, `gateways-publish` command), `reconcile.py` (publish after the pull, before the clusters), `topology.py`
- Test: `configuration/test_gateway_server.py`, `configuration/test_gateways.py`

**Interfaces:**
- Consumes: `check` (Task 6), the headers of Task 4.
- Produces:
  - `/var/lib/one-red/gateways/published/<zone>/<segregation>/<traffic>.json` and `clients.json` (`{"<zone>/<segregation>": "<public /24>"}`); the served bundle, plus `parts/` with the last good version of each part; a part deleted from git leaves the bundle, and with no parts the file goes
  - `/var/lib/one-red/gateways/reports/<vm>.json`: `{"zone","program","traffic","vm","applied","result","waf","detail","at"}`
  - `topology.json`: `gateways: [{"zone","program","traffic","published","parts":{part:{"git","published","problems"}},"vms":[report]}]`; `git` and `published` are digests

- [ ] **Step 1: Write the failing tests** with the server on a free port and throw-away certificates:

```python
def test_own_segregation_gets_its_file(self): ...       # 200, ETag == digest, body identical
def test_same_digest_is_304(self): ...
def test_other_network_gets_403(self): ...              # also for a path of another zone with a forged Host header
def test_unknown_path_and_traversal_get_404(self): ...  # /../clients.json, /u2m.json/.., /x.json
def test_withdrawn_file_says_no_file(self): ...         # 404 with the JSON body {"error": "no file"}: the VM withdraws its routes only on this one; any other 404 has another body
def test_only_get(self): ...                            # POST, PUT, DELETE -> 405
def test_report_is_stored_and_survives_a_restart(self): ...
def test_report_is_sanitised(self): ...                 # vm name ^[a-z0-9-]{1,63}$, detail cut, unknown result word -> 400
def test_slow_client_does_not_block_another(self): ...  # a client that sends nothing; timeout 10 s
```

and for the publisher: the bundle never passes 1 MB, the limit of the image: the part that grew is refused, not the others; the published version of a part is checked again with the network of today: if its programme left the zone, or one of its nodes is now the address of another programme, it is withdrawn; any other problem is only listed; a host without `python3-jsonschema` keeps serving what is published and says so, and the rest of the reconcile goes on; the whole check has a time limit; a refused file keeps the published one and lists its problems; a deleted file is withdrawn; `enabled = false` publishes nothing and removes the unit; the leaf certificate is reissued with less than 10 days left.

- [ ] **Step 2:** Run both test files. Expected: FAIL.
- [ ] **Step 3:** Implement the server: `ThreadingHTTPServer`, TLS 1.2+, one certificate per segregation chosen by SNI. The segregation is decided by the **client address**, never by the name asked.
- [ ] **Step 4:** Implement the unit with the hardening of the ACME CA units (`DynamicUser`, `ProtectSystem=strict`, `LoadCredential` for the keys; the only writable path is the reports). Leaf of 90 days, signed with the VM intermediate of the segregation. Firewall: a rich rule per segregation for its /24 towards `[pki.vm] ip` port 8444, as `ensure_vm_ca_rules` does.
- [ ] **Step 5:** Run the tests, then all `test_*.py`. Expected: PASS. `python3 -I configuration.py plan --offline` with the switch off must show no change compared with `origin/main`.
- [ ] **Step 6:** Commit: `gateways: https service per segregation, reports in the topology`.

### Task 8: DNS names and the context of the VMs (opennebula)

**Files:**
- Modify: `configuration/configuration.py` (`collect_names`), `configuration/console.py` (`secret_manifest`), `configuration/vm-tls-contract.md`, `configuration/network-kubernetes-operation.md`
- Test: `configuration/test_gateways.py`, `configuration/test_console.py`

**Interfaces:**
- Consumes: the published files (Task 7); VM tags `REFRESQUITO_COMPONENT=apisix`, `REFRESQUITO_TRAFFIC`.
- Produces: Terraform variable `gateway_context`, a map of traffic → map of strings, empty when off:

```json
{"u2m": {"APISIX_GATEWAY_URL": "https://config.nato.landing.<domain>:8444/u2m.json",
         "REFRESQUITO_ACME_URL": "…", "REFRESQUITO_CA_ROOT_B64": "…", "REFRESQUITO_ACME_HTTP01_FROM": "…",
         "REFRESQUITO_TLS_DOMAIN": "nato.landing.<domain>",
         "WAZUH_MANAGER": "…", "WAZUH_EVENT_PORT": "…", "WAZUH_ENROLL_PORT": "…"},
 "m2m": {"…": "the same with /m2m.json"}}
```

The three Wazuh keys only when the zone has `[gateways.wazuh.<zone>]`.

- [ ] **Step 1: Write the failing tests**: a published host label answers with the address of the APISIX VM of that traffic; `config` answers with `[pki.vm] ip`; a VM that already has that label wins and there is a warning; a second APISIX of the same type is ignored with a warning; no `vm-pki` in the segregation → `gateway_context` is `{}` and a warning says to run it; `occar` without Wazuh has no `WAZUH_*`; with the switch off the Secret equals the one of today.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement; run all `test_*.py`. Expected: PASS.
- [ ] **Step 4:** Update both documents: the switch, `vm-pki`, how to read a report, how to go back. Commit: `gateways: DNS names and VM context by zone`.

### Task 9: The chart gives each APISIX its context (refresquito-services)

**Files:**
- Modify: `charts/console-vms-oneke/templates/vms.yaml`, `policy.json`, `Chart.yaml`, `CHANGELOG.md`, `INSTALL.md`
- Test: `charts/console-vms-oneke/tests/render-test.sh`

**Interfaces:**
- Consumes: `gateway_context` (Task 8), image `refresquito-apisix-coraza-ubuntu2404-0.1.6`.

- [ ] **Step 1: Add the failing checks**: the module of an `apisix` declares `variable "gateway_context"` with default `{}` and merges `lookup(var.gateway_context, "u2m", {})` (or `m2m`) into the context; a value of `componentContext` wins over it; `REFRESQUITO_TLS_NAMES` is `<vm>.` + `REFRESQUITO_TLS_DOMAIN` of the gateway context, and is not set when that key is missing; no other component mentions the variable; a second `apisix` of the same traffic in a segregation fails with `only one APISIX u2m`; `memory_mb` 2048 is no longer in the list of `apisix`.
- [ ] **Step 2:** Run `bash charts/console-vms-oneke/tests/render-test.sh`. Expected: the new checks FAIL.
- [ ] **Step 3:** Implement, **with the image still at 0.1.4**. Changing the image swaps the root disk of the four APISIX VMs already declared (OpenNebula provider 1.6.0, `on_disk_change`), so it is a separate step of Task 10, with the owner's OK; it replaces PR #613 (image 0.1.5), which stays open until then.
- [ ] **Step 4:** Run the script and `gen-techdocs.py`. Expected: PASS, no pending change. Commit: `console-vms-oneke: gateway configuration by zone`.

### Task 10: Live test, with the owner

Nothing here runs without an explicit OK for each merge, release and `sudo`.

- [ ] **Step 1 (owner decides):** withdraw the three `nato/integration` requests and create `nato/landing` with one APISIX U2M and one M2M.
- [ ] **Step 2 (owner):** merge opennebula with the switch off; `sudo ./configuration.py plan`; release and register image 0.1.6; `sudo ./configuration.py vm-pki nato landing`; merge the chart. Then, in its own pull request, the image of `apisix` goes to 0.1.6 in `policy.json`: it **swaps the root disk of every APISIX VM declared in `vms/`** (nothing of value is kept there: routes and certificates are asked for again, but each gateway is down for some minutes). List the VMs affected in the pull request and close #613. The switch goes on only after that.
- [ ] **Step 3:** Pull request with the switch on: U2M with a petstore of `nato/cistest`; M2M with an API of `nato/cistest` and `jwt-auth`. With `nato/sirtap` running, its own files too, and the segregation tried with real clients: a consumer and a network of one programme get 403 on the other.
- [ ] **Step 4:** Check and write down: minutes from merge to applied; digest in git = published = applied; a browser of the local network opens the route with a valid certificate; the real client address in the log; a source not listed cannot connect; how the edge proxy presents its certificate for the public name, and what the application needed.
- [ ] **Step 5:** An invalid file (it must stay on the previous one, with the reason in `topology.json`); a U2M change (the digest of M2M does not move); the host service stopped, then the VM restarted (the routes stay).
- [ ] **Step 6:** In the pull request that sets `[gateways.wazuh.nato]`, also the `[[exception]]` from `nato/landing` to the manager on TCP 31514 and 31515 (without it no agent arrives; `plan` warns). Then an SQL injection on a DetectionOnly route: the event in the Wazuh of the zone, with its route. If it does not arrive, record why: phase 2 depends on it.
- [ ] **Step 7:** Write the results in `docs/superpowers/notes/` and update the spec where reality differed.
