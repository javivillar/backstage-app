"""Spike, throwaway: the account of the core server in the realm of the platform. Keycloak 26.8.4, local container."""
import json,sys,time,urllib.error,urllib.parse,urllib.request
B="http://127.0.0.1:18099"
def call(tok,m,p,body=None,form=None):
    h={"Accept":"application/json"}
    if tok:h["Authorization"]="Bearer "+tok
    d=None
    if form is not None:d=urllib.parse.urlencode(form).encode()
    elif body is not None:d=json.dumps(body).encode();h["Content-Type"]="application/json"
    try:
        with urllib.request.urlopen(urllib.request.Request(B+p,d,h,method=m),timeout=60) as r:
            t=r.read();return r.status,(json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t=e.read().decode();return e.code,t[:200]
def tok(realm,**f):
    return call(None,"POST",f"/realms/{realm}/protocol/openid-connect/token",form=f)
bad=0
def say(name,ok,extra=""):
    global bad; bad+=not ok; print(("OK  " if ok else "FAIL"),name,extra)
for _ in range(60):
    try:
        if call(None,"GET","/realms/master")[0]==200:break
    except OSError:pass
    time.sleep(2)
adm=tok("master",grant_type="password",client_id="admin-cli",username="admin",password="admin")[1]["access_token"]
# the bootstrap client, as refresquito-core keycloak-client makes it
call(adm,"POST","/admin/realms/master/clients",{"clientId":"refresquito-bootstrap","secret":"b","publicClient":False,"standardFlowEnabled":False,"serviceAccountsEnabled":True,"defaultClientScopes":["basic","roles","kc-admin-api"]})
cid=call(adm,"GET","/admin/realms/master/clients?clientId=refresquito-bootstrap")[1][0]["id"]
u=call(adm,"GET",f"/admin/realms/master/clients/{cid}/service-account-user")[1]["id"]
call(adm,"POST",f"/admin/realms/master/users/{u}/role-mappings/realm",[call(adm,"GET","/admin/realms/master/roles/create-realm")[1]])
boot=lambda:tok("master",grant_type="client_credentials",client_id="refresquito-bootstrap",client_secret="b")[1]["access_token"]
s,why=call(boot(),"POST","/admin/realms",{"realm":"R","enabled":True,"eventsEnabled":True,"bruteForceProtected":True,"failureFactor":10,"ssoSessionIdleTimeout":1800,"attributes":{"refresquito.zone":"nato"}})
say("bootstrap client makes the realm",s==201,(s,why))
if s!=201:sys.exit(1)
b=boot();A="/admin/realms/R"
def keeper(name,roles):
    s,_=call(b,"POST",A+"/clients",{"clientId":name,"secret":"k","publicClient":False,"standardFlowEnabled":False,"serviceAccountsEnabled":True,"defaultClientScopes":["basic","roles","kc-admin-api"]})
    c=call(b,"GET",A+"/clients?clientId="+name)[1][0]["id"]
    su=call(b,"GET",A+f"/clients/{c}/service-account-user")[1]["id"]
    rm=call(b,"GET",A+"/clients?clientId=realm-management")[1][0]["id"]
    rs=[call(b,"GET",A+f"/clients/{rm}/roles/{r}")[1] for r in roles]
    s2,_=call(b,"POST",A+f"/users/{su}/role-mappings/clients/{rm}",rs)
    return s,s2,su,rm,c
s,s2,ksu,rm,kc=keeper("refresquito-core-keeper",["manage-users","view-events","manage-realm"])
say("bootstrap client makes the keeper, no person",s==201 and s2==204,(s,s2))
keeper("people-only",["manage-users","view-events"])
T=lambda n="refresquito-core-keeper":tok("R",grant_type="client_credentials",client_id=n,client_secret="k")[1]["access_token"]
k=T();po=T("people-only")
for g in("superset-admin","argocd-admin"):call(b,"POST",A+"/groups",{"name":g,"attributes":{"refresquito.component":["x"]}})
for n in("ana","luis"):call(b,"POST",A+"/users",{"username":n,"enabled":True,"email":n+"@x.y","firstName":n,"lastName":"z","credentials":[{"type":"password","value":"p","temporary":False}]})
call(b,"POST",A+"/clients",{"clientId":"app","publicClient":True,"directAccessGrantsEnabled":True})
for who,t in(("keeper",k),("people-only",po)):
    s,gs=call(t,"GET",A+"/groups?briefRepresentation=false&max=10000"); say(f"{who}: reads groups with tags",s==200 and "attributes" in gs[0],s if s!=200 else "")
gid={g["name"]:g["id"] for g in call(b,"GET",A+"/groups?max=100")[1]}
uid={x["username"]:x["id"] for x in call(b,"GET",A+"/users?max=100")[1]}
s,_=call(po,"PUT",A+f"/users/{uid['ana']}/groups/{gid['superset-admin']}",{});say("people-only: adds",s==204,s)
call(k,"PUT",A+f"/users/{ksu}/groups/{gid['superset-admin']}",{})
s,m=call(k,"GET",A+f"/groups/{gid['superset-admin']}/members?max=10000");say("members (service account is listed, must be skipped by name)",s==200,[x["username"] for x in m])
t=tok("R",grant_type="password",client_id="app",username="ana",password="p")[1]
s,_=call(po,"DELETE",A+f"/users/{uid['ana']}/groups/{gid['superset-admin']}");s2,_=call(po,"POST",A+f"/users/{uid['ana']}/logout")
s3,_=tok("R",grant_type="refresh_token",client_id="app",refresh_token=t["refresh_token"])
say("removal ends the sessions",s==204 and s2==204 and s3==400,(s,s2,s3))
before=call(b,"GET",A)[1]
s,_=call(po,"PUT",A,{"failureFactor":5});say("people-only: policy refused",s==403,s)
s,r=call(k,"PUT",A,{"failureFactor":5,"maxFailureWaitSeconds":900,"ssoSessionIdleTimeout":1200,"ssoSessionMaxLifespan":36000,"passwordPolicy":"length(12)"});say("keeper: partial policy",s==204,(s,r))
after=call(b,"GET",A)[1];print("     fields changed:",sorted(x for x in set(before)|set(after) if before.get(x)!=after.get(x)))
for _ in range(6):tok("R",grant_type="password",client_id="app",username="luis",password="bad")
time.sleep(1)
s,a=call(po,"GET",A+f"/attack-detection/brute-force/users/{uid['luis']}");say("locked account seen",s==200 and a.get("disabled"),(s,a))
s,e=call(po,"GET",A+"/events?type=LOGIN_ERROR&max=1000");say("failed sign-ins counted",s==200,len(e) if s==200 else e)
for p in("/admin/realms/master","/admin/realms/master/users"):
    s,_=call(k,"GET",p);say("keeper: no "+p,s in(401,403),s)
rs=call(b,"GET",A+f"/clients/{rm}/roles/realm-admin")[1]
for who,t in(("people-only",po),("keeper",k)):
    su=ksu;s,_=call(t,"POST",A+f"/users/{su}/role-mappings/clients/{rm}",[rs]);say(f"{who}: cannot give realm-admin",s==403,s)
mr=call(b,"GET",A+f"/clients/{rm}/roles/manage-realm")[1]
s,_=call(po,"POST",A+f"/users/{uid['luis']}/role-mappings/clients/{rm}",[mr]);say("people-only: cannot give manage-realm",s==403,s)
s,_=call(po,"PUT",A+f"/users/{uid['ana']}/reset-password",{"type":"password","value":"q","temporary":False});print("     note: manage-users can reset a password:",s)
s,_=call(k,"GET",A+"/users?username=nobody&exact=true");say("unknown user = empty list",s==200,_)
print("FAILED" if bad else "ALL OK",bad)
