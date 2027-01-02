#!/bin/bash
# Spike: may the backup server leave a new key in OpenBao, with its own certificate, without being able to read anything?
set -u; cd "$(dirname "$0")"; C=c; P=18200; N=spike-bao
q() { "$@" >/dev/null 2>&1; }
q openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj "/CN=spike ca" -keyout $C/ca.key -out $C/ca.crt -addext basicConstraints=critical,CA:TRUE
leaf() { q openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$2" -keyout $C/$1.key -out $C/$1.csr; printf "subjectAltName=$3\nextendedKeyUsage=$4\n" > $C/$1.ext; q openssl x509 -req -in $C/$1.csr -CA $C/ca.crt -CAkey $C/ca.key -CAcreateserial -days 1 -extfile $C/$1.ext -out $C/$1.crt; }
leaf bao localhost DNS:localhost,IP:127.0.0.1 serverAuth
leaf backup backup.nato.x.test DNS:backup.nato.x.test serverAuth,clientAuth
leaf other jump.nato.x.test DNS:jump.nato.x.test serverAuth,clientAuth
leaf backupserver backup.nato.x.test DNS:backup.nato.x.test serverAuth
printf 'storage "inmem" {}\nlistener "tcp" { address = "0.0.0.0:8200" tls_cert_file = "/c/bao.crt" tls_key_file = "/c/bao.key" }\n' > $C/bao.hcl; chmod -R a+rX $C; chmod a+r $C/*.key
q podman rm -f $N; podman run -d --rm --name $N --memory 400m -p 127.0.0.1:$P:8200 -v $PWD/c:/c:ro,z docker.io/openbao/openbao:2.7.3 server -config=/c/bao.hcl >/dev/null || exit 1
api() { curl -s --max-time 5 --cacert $C/ca.crt -H "X-Vault-Token: ${T:-}" "$@"; }; U=https://localhost:$P/v1
for i in $(seq 20); do api $U/sys/health -o /dev/null && break; sleep 0.5; done
I=$(api -X POST $U/sys/init -d '{"secret_shares":1,"secret_threshold":1}'); K=$(jq -r .keys[0] <<<"$I"); T=$(jq -r .root_token <<<"$I"); api -X POST $U/sys/unseal -d "{\"key\":\"$K\"}" >/dev/null; sleep 1
api -X POST $U/sys/mounts/refresquito -d '{"type":"kv","options":{"version":"2"}}'; sleep 2
api -X POST $U/sys/auth/servers -d '{"type":"cert"}'
api -X POST $U/sys/policies/acl/backup-server -d '{"policy":"path \"refresquito/data/backup-clients/*\" { capabilities = [\"create\",\"update\"] }"}'
api -X POST $U/auth/servers/certs/backup -d "$(jq -n --rawfile ca $C/ca.crt '{certificate:$ca,allowed_dns_sans:["backup.nato.x.test"],token_policies:["backup-server"],token_no_default_policy:true,token_ttl:"60s",token_max_ttl:"60s",token_type:"batch"}')"
ROOT=$T; api -X POST $U/refresquito/data/velero -d '{"data":{"a":"other secret"}}' >/dev/null
say() { printf '%-62s %s\n' "$1" "$2"; }; code() { api -o /dev/null -w '%{http_code}' "$@"; }
login() { T= api --cert $C/$1.crt --key $C/$1.key -X POST $U/auth/servers/login -d '{"name":"backup"}'; }
say "login, certificate of another server (expect an error)" "$(login other | jq -c .errors)"
say "login, certificate without client use" "$(login backupserver | jq -c '.errors // "accepted"')"
T=$(login backup | jq -r .auth.client_token); [ "$T" != null ] && say "login, certificate of the backup server" ok
B='{"data":{"access_key":"AK1","secret_key":"SK1"}}'
say "write a new key (200)" "$(code -X POST $U/refresquito/data/backup-clients/reports -d "$B")"
say "write it again, rekey (200)" "$(code -X POST $U/refresquito/data/backup-clients/reports -d "$B")"
say "write with cas=0 over one that exists (400)" "$(code -X POST $U/refresquito/data/backup-clients/reports -d '{"options":{"cas":0},"data":{"x":"y"}}')"
say "write with cas=0, a new one (200)" "$(code -X POST $U/refresquito/data/backup-clients/new1 -d '{"options":{"cas":0},"data":{"x":"y"}}')"
say "read its own key (403)" "$(code $U/refresquito/data/backup-clients/reports)"
say "list (403)" "$(code "$U/refresquito/metadata/backup-clients?list=true")"
say "delete (403)" "$(code -X DELETE $U/refresquito/data/backup-clients/reports)"
say "read another secret (403)" "$(code $U/refresquito/data/velero)"
say "write another secret (403)" "$(code -X POST $U/refresquito/data/velero -d "$B")"
say "answer of a write (no value in it)" "$(api -X POST $U/refresquito/data/backup-clients/reports -d "$B" | jq -c '.data|keys')"
T=$ROOT; api -X POST $U/sys/seal
say "sealed: login" "$(login backup | jq -c .errors)"
say "sealed: health code (503)" "$(T= code $U/sys/health)"
q podman rm -f $N
