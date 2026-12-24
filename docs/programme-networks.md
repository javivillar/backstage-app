# The networks of a programme: five networks, three interfaces per cluster VM

Every segregation of kind **programme** has five networks. The segregations `common`, `landing` and `integration` keep
two (public and private). The zone keeps its transit network and its own `<zone>/common` segregation.

## The five networks

Example: `nato/sirtap`, programme 1 of zone nato (block `10.102.0.0/16`, VLAN base 2000).

| Network | Name | Third octet | nato/sirtap | VLAN | Leg on the zone router | What it is for |
|---|---|---|---|---|---|---|
| public | `nato-sirtap-pub` | n | `10.102.1.0/24` | 2001 | yes | What the programme publishes: the VIP of its cluster |
| common | `nato-sirtap-common` | 50 + n | `10.102.51.0/24` | 2051 | yes | The servers of the programme itself: backup server, Harbor and Keycloak (deployed later) |
| private | `nato-sirtap-priv` | 100 + n | `10.102.101.0/24` | 2101 | no (behind the cluster VNF) | The application network of the cluster nodes |
| admin | `nato-sirtap-admin` | 150 + n | `10.102.151.0/24` | 2151 | yes | Administrative DMZ: a jump server (later) and the admin interface of every VM |
| backup | `nato-sirtap-backup` | 200 + n | `10.102.201.0/24` | 2201 | no (isolated) | Backup traffic between the VMs and the backup server, nothing else |

The VLAN of a network is the base of the zone plus its third octet. Public and private keep their numbers, so nothing
that exists is renumbered.

**A zone holds at most 50 programmes** (it was 99): five ranges of 50 fit the third octet (1-50, 51-100, 101-150,
151-200, 201-250). The Marketplace refuses programme 51 of a zone, and so does the backend.

## The interfaces of a cluster VM

Every VM of a Kubernetes cluster (masters, workers, storage) has three interfaces. The cluster VNF keeps public and
private.

| Interface | Network | Use |
|---|---|---|
| `eth0` | private | Everything Kubernetes does: unchanged |
| `eth1` | backup | Reaches the backup server only |
| `eth2` | admin | The admin interface of the VM: SSH from the jump server, once it exists |

Port 22 rules are not touched. A cluster created before keeps one interface until it is recreated; a programme created
before gets its three new networks at the next apply of the host.

## Where the console shows it

| Page | What it shows |
|---|---|
| Platform › Marketplace › 1 Segregations | Before the pull request is opened: the networks it creates, with subnet, VLAN, router leg and purpose. Five for a programme, two for a landing or integration zone, and the two of `<zone>/common` when it is the first segregation of the zone |
| Platform › Marketplace › 2 Kubernetes clusters | The three interfaces of every VM of the new cluster |
| Platform › Zones and segregations | On each segregation, how many networks it has and how many wait for the host |
| A programme | Its five networks with their purpose and state, and the interfaces its nodes have today |
| Zone › Networks | The networks by programme with their purpose |
| Zone › Security groups | What the network of each group is for |
| Platform › Overview › Architecture | Each programme with its five networks in their colours, the three interfaces of its nodes and the servers that will go on the new networks (backup server, Harbor · Keycloak, jump server), dashed because they do not exist yet |

The pull request of a new segregation lists its networks too.

## What exists and what is only planned

The console never shows as existing something the host has not published:

- A network the host published is shown with its state: **Created**, or **Not in OpenNebula** when it is declared and
  not created.
- A network of the design the host has not published yet is shown as **At the next apply of the host**, dashed in the
  architecture, with the subnet and VLAN the formula gives.
- The three interfaces of the nodes are shown as existing only when every node of the cluster has them.
- The backup server, Harbor and Keycloak, and the jump server are always drawn as planned.
- The network sensor (Suricata) is never drawn as planned. When the host publishes one it is drawn beside the public
  network, joined to it by a copy of the traffic: it has an address on common and admin, and none on public.

## Where the data comes from

`GET /api/cluster/zone`: `topology.json`, published by the OpenNebula host in the ConfigMap `refresquito-topology`.

```json
{
  "zones": [{
    "name": "nato", "block": "10.102.0.0/16", "vlan_base": 2000, "max_program_n": 50,
    "programs": [{
      "name": "sirtap", "n": 1, "kind": "programme",
      "networks": [
        { "name": "nato-sirtap-pub", "role": "public", "cidr": "10.102.1.0/24", "vlan": 2001, "exists": true, "leases": [], "drift": [] },
        { "name": "nato-sirtap-common", "role": "common", "cidr": "10.102.51.0/24", "vlan": 2051, "exists": true, "leases": [], "drift": [] },
        { "name": "nato-sirtap-priv", "role": "private", "cidr": "10.102.101.0/24", "vlan": 2101, "exists": true, "leases": [], "drift": [] },
        { "name": "nato-sirtap-admin", "role": "admin", "cidr": "10.102.151.0/24", "vlan": 2151, "exists": true, "leases": [], "drift": [] },
        { "name": "nato-sirtap-backup", "role": "backup", "cidr": "10.102.201.0/24", "vlan": 2201, "exists": true, "leases": [], "drift": [] }
      ],
      "vms": [{ "name": "oneke-nato-sirtap-master-0", "role": "master", "nics": [{ "network": "nato-sirtap-priv", "ip": "10.102.101.17" }, { "network": "nato-sirtap-backup", "ip": "10.102.201.17" }, { "network": "nato-sirtap-admin", "ip": "10.102.151.17" }] }]
    }]
  }]
}
```

A host from before this design publishes only the public and the private network: the console derives the other
three from `n`, `block` and `vlan_base` (or reads them back from the public network) and shows them as pending. The
role of a network is its `role` (`public`, `common`, `private`, `admin`, `backup`; `pub` and `priv` are read too) or,
without one, the suffix of its name. The code is `plugins/console/src/programmeNetworks.ts` and, for the pull request,
`packages/backend/src/plugins/clusterInfra.ts`.
