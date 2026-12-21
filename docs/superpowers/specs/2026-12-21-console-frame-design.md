# Console frame in the style of a cloud provider console (delivery 1)

Status: approved by the user (2026-12-21).
Mock-up: private artifact "Refresquito consola estilo AWS" (source outside the repository, `~/claude/console-mockup-aws`).
Scope: `plugins/console`, plus the sidebar link of the classic portal. No backend and no chart change.

## Why

The user wants the console to feel like the AWS console. What AWS has and ours lacks is not the look of the pages but
the functions around them, which work the same everywhere: one search for everything, a menu of services, favourites,
what one visited last, help beside the page. The user also asked that it be **much more obvious which of the three
consoles one is in**.

## Decided by the user

- The three consoles stay: Platform, Cluster, Portal.
- They are always visible as **tabs**, not as a dropdown.
- One colour each: **graphite** Platform, **blue** Cluster, **orange** Portal.
- Global search with recents and favourites, and a side help panel, are in this delivery.
- The bell and the Advisor are wanted too: delivery 2, with a design of their own.
- Spanish / English and day / night stay.

## Goals

1. Anyone can tell the console from any page, at a glance and without relying on colour alone.
2. Any page, resource or common action is reachable from one search box, from any console.
3. The side menu lists every page of the console, on every page of it, in the groups and the order people know (changed on
   2026-12-21 after the first try: a menu with only the current service made people think that pages were gone).

## Not goals

- Bell, Advisor, budgets, tags, a web shell. No control of delivery 2 is shown before it works.
- Changing the content of any existing page. New pages are only the three home pages.
- Changing permissions. The frame shows what `usePortalPermissions().canOpen` allows, as today.
- The logo, the service icons or the Cloudscape look of AWS. Patterns only, with our own identity.

It fails if an entry of today's menu cannot be reached, if an existing link or bookmark breaks, or if people have to
read a label to know where they are.

## Approaches

| | What | For | Against |
|---|---|---|---|
| **A. Our own frame, with MUI** (recommended) | Rewrite `ConsoleShell` on the existing theme, icons, translations and permissions | Same look as the pages inside; no new dependency; small bundle | We write the services menu and the search list ourselves |
| B. Cloudscape (AWS, Apache-2.0) for the frame | `TopNavigation`, `SideNavigation`, `HelpPanel` | Ready made, accessible | A second design system beside MUI: two sets of tokens, fonts and dark modes; pages would not match |
| C. Only the tabs and the colours | Keep today's menu | A few hours | Answers "where am I", but nothing about finding things |

## Layout

```
bar      logo · [Platform][Cluster][Portal] · Services · search · help · language · day/night · scope · classic view
strip    favourites of this console
body     side menu of the console | page | help panel
```

### What stays in view

The document keeps scrolling as today, and the **bar stays fixed at the top** (56 px), so the console is always known. The
strip of favourites scrolls away. The side menu and the help panel stay under the bar with a scroll of their own. The frame
publishes `--rq-top` (height of the bar) and `--rq-frame` (bar and strip). The pages that measure the window or stick to its top read them:
`ClusterFrame`, `AppFrame`, `EntityGrafana`, `MonitoringPage`, `MatrixPage`, `PortalIndexes`, `EntityDocs`,
`NewAppWizard`, `BusinessMapPage`. One layout line in each, no content.

### Which console am I in

Signals that do not depend on colour come with it, always together:

- the bar in the console's colour, and the current tab as a raised light tab with icon, name and `aria-current`;
- the accent of the side menu, the favourites and the service icons;
- the home page: a band in that colour with the name, what a change there affects, and the drawing of the three layers;
- a short message (`role="status"`) when a link or a search result crosses to another console;
- the favicon of the browser tab takes the colour; leaving the console restores it. The title of the tab is not touched:
  the classic pages set it themselves, and the classic home lists its recent visits by it.

Colours (bar / deep / accent light / accent dark / soft light / soft dark), added to `consoleTheme.tsx`:

| Console | | | | | | |
|---|---|---|---|---|---|---|
| Platform | `#2b333d` | `#1c222a` | `#2b333d` | `#c3ccd6` | `#e3e7ec` | `#2a333d` |
| Cluster | `#0c4595` | `#08336f` | `#0c4595` | `#8dbbf5` | `#d9e6f6` | `#18334f` |
| Portal | `#ad4300` | `#873400` | `#ad4300` | `#ffa669` | `#fde6d6` | `#46260f` |

The bar keeps its colour at night. State colours (red, amber, green) and primary buttons of the pages do not change.

### Scope selector (right of the bar)

- **Cluster and Portal**: today's cluster menu: this cluster, the others of `console.clusters`, all clusters.
- **Platform**: the text "All zones", linked to Zones and segregations. The mock-up drew a zone selector; the zone
  pages do not take a zone today, so a selector would do nothing. Filtering by zone means changing those pages: apart.

### Another cluster, inside this console

`/console/clusters/<id>` frames the console of another cluster. Today it counts as Platform, so with colours it would
be a graphite bar around a blue console. It moves to **Cluster**, and the scope selector shows the framed cluster.
`/console/clusters` (the list) stays in Platform. The framed console (`?embed=1`) draws a thin bar with only its Cluster
and Portal tabs, Services and search; help, language, theme, scope and classic view belong to the outer one.

- The frame opens `/console/cluster?embed=1` instead of `/console?embed=1` (the Catalogue): blue inside blue. That path exists
  in the old and the new version, so a cluster not upgraded yet works, with its old look.
- A framed console has **no Platform**: neither tab, nor services, nor search results. One filter on the registry.
- The frame URL carries the language and the theme of the outer console (`rq-lang`, `rq-theme`), applied for that frame
  only, without saving them; changing either reloads the frame. An old console ignores them.

## Services: one registry

New `services.ts`: the only list of what the menus show. `ConsoleShell` no longer builds groups by hand.

```ts
type Entry = { to: string; label: string; hint?: string; icon?: string; external?: boolean };
type Service = { id: string; console: Layer; category: string; label: string; what: string; icon: SvgIconComponent;
                 entries: Entry[]; also?: string[] /* detail paths that belong to it */ };
```

| Console | Category | Service: entries (paths under `/console`) |
|---|---|---|
| Platform | Compute | **Virtual machines**: `infrastructure/vms`, `infrastructure/templates`; also `infrastructure/vm/*` |
| | | **Kubernetes clusters**: `clusters`, `infrastructure/servers`; also `infrastructure/clusters/*` |
| | Network | **Zones and networks**: `infrastructure/platform`, `infrastructure/networks`, `infrastructure/security-groups` |
| | | **Interconnection**: `infrastructure/interconnection` |
| | Storage | **Zone storage**: `infrastructure/storage` |
| | Governance | **Platform status**: `infrastructure/overview`, `infrastructure` |
| | | **Marketplace**: `infrastructure/marketplace` · **Programmes**: `infrastructure/programmes` · **Changes**: `infrastructure/changes` |
| Cluster | Workloads | **Cluster status**: `cluster`, `your-clusters`; also `clusters/<id>` |
| | | **Applications**: `applications`; also `namespaces/*` · **Nodes and scaling**: `cluster/scale` |
| | Network and data | **Network**: `network` · **Volumes**: `storage` |
| | Security | **CIS compliance**: `cis-cluster`, `cis-nodes` · **Images**: `images` |
| | Governance | **Changes**: `cluster/changes` |
| Portal | Applications | **Catalogue**: `/console`, `apis`, `docs`, `dependencies`; also `entity/*` |
| | | **Development**: `create`, `frameworks`, `heatmap`, `development/python-framework-app`, `development/spring-framework-app`, `new-framework` |
| | | **Assistants**: the pages of layer `assistants` |
| | Business | **Business management**: `business-map`, `data-continuity`, `continuity`, `continuity-navigator`, portal apps of group `business` |
| | | **FinOps**: `costs`, `quality`, `prices` |
| | Operation | **Support**: portal links of group `support`, `changes`, `monitoring`, `resolution-groups` |
| | | **Service management**: `manage`, `manage/<manager>` |
| | Control | **Compliance**: portal apps of group `compliance` · **Administration**: `access-administration`, `access-requests`, `control-evidence`, `roles-permissions` |

Rules:

- The service of a path is the one with the **longest** matching entry or `also` path.
- An entry the person cannot open is not listed; a service with no entries left is not shown anywhere.
- A page the app passes in `pages` that no service names goes to a default one by its layer (portal: Catalogue,
  cluster: Cluster status, assistants: Assistants, managers: Service management), so a new page is never lost.
- Labels reuse today's translation keys. The labels of the pages themselves do not change.

The **Services** button opens a full-width panel: categories in columns, each service with icon, one line of what it is,
a star, and links to its pages; on the left what one visited last. The **side menu** (`buildMenu`) lists every page of the
console, also on its home page: Platform and Cluster always open, the nine groups of the Portal folding, and what the
person opens or closes is remembered in the browser. A page no group names goes to the first group.

## Home pages

`/console/home/platform`, `/console/home/cluster`, `/console/home/portal`; `LAYER_HOME` points to them, so do the tabs, the logo (home of the
current console), the sidebar link of the classic portal and the start page `/` when it opens the console
(`ConsoleHomeRedirect`): both to the home of the Portal. `/console` stays the Catalogue and
the two overview pages stay where they are, so every bookmark works.

Each has the band (four figures), **Visited recently**, **Changes in progress** and **Needs attention**. Everything
comes from calls the console already makes:

| | Figures | Changes in progress | Needs attention |
|---|---|---|---|
| Platform | zones enabled, programmes, clusters running, VMs running (`useZone`, read as `InfraView`) | `useChanges('platform')` | the list of the Platform overview, moved to a shared function with the same result |
| Cluster | nodes ready, applications healthy, memory requested, volumes at 80 % or more (`useClusterOverview`) | `useChanges('cluster')` | `needsAttention()` |
| Portal | business applications, Refresquito services, applications not healthy, cost of the last 7 days | `useChanges('portal')` | `needsAttention()`, only the items of an application or a namespace |

Changes in progress use the same source as the Changes page of each console, so they never disagree. Its first read takes
seconds: the card loads by itself and the rest of the page does not wait.

`needsAttention()` returns English text only, and no application name. It gains, for each item, a translation key with its
values and the application or namespace it is about; today's texts stay for the pages that already use them.

A figure whose source fails shows "—" and the page still draws. The cost is only shown to who may open Costs. The
mock-up showed the cost of the month and open incidents; the 7 days are what the console reads today, and incidents
need the token of the support application, so they wait for delivery 2.

## Search

Replaces `QuickFind` in the bar. Opens with a click, `Alt+S`, or `/` when not typing in a field.

- **Pages**: every entry of the registry, in the three consoles.
- **Actions**: a short list in `services.ts` linking to existing forms (order a cluster or a component, scale the cluster,
  new Python or Spring application, open an incident, ask for access). A link, never an operation run from the search.
  "Create a VM" is not there: its form opens inside the page and has no address; the search finds Virtual machines.
- **Resources**: catalogue entities, as today, and the VMs of `/api/cluster/zone`.

Each result shows its console with icon, name and colour. Up to five per group. Order: exact name, name starts with the
text, a word starts with the text, name contains it. Accents and case do not count. Pages and actions match in **both
languages** whatever the interface language is ("red" and "network" both find Network), plus a few aliases per service
(product names such as Keycloak, S3). Resources are read once, on first focus; pages and actions answer before they
arrive, and a source that fails says so in one line without hiding the rest. Empty box: visited recently and actions. Keyboard: arrows,
Enter, Escape, with the ARIA combobox pattern.

## Favourites and recents

Kept per person with Backstage's `storageApiRef` (bucket `console-frame`), which this portal already stores in the
database: they follow the person to another browser. Values are service ids only; unknown ids are ignored when read. Recents: the
last 12 services, newest first. First visit: a short default set per console, until the person changes a star. The stars of the
catalogue are for entities and stay as they are.

## Help panel

Button **?** in the bar; a panel on the right, a drawer over the page under 1200 px. Closed the first time, then as the
person left it. New `messages/help.ts`, in both languages, one text per service and per home page: what it is, how to do
the usual things (two to four lines), what the words mean, and a link to its guide in Docs when there is one. A service without text
shows its one-line description. "Ask an assistant" links to the assistants for who may open them. Existing pages get no
"Info" links: that would mean editing them.

## Narrow screens and accessibility

- Under 900 px the tabs take a row of their own, the search another, and the side menu is behind a Menu button.
- Text on the three bars has a contrast of at least 4.5:1; focus is visible on all of them.
- Panels close with Escape and give the focus back; reduced motion is respected.

## Errors and safety

Nothing here changes data except favourites, recents and the state of the help panel. If the storage fails, the frame
works with the defaults. If the permissions cannot be read nothing is hidden, as today; the backend decides anyway.

## Tests

- `services.test.ts`: **every entry of today's menu is in exactly one service** (the list is frozen in the test before the
  old menu is removed); longest match; permissions; pages nobody names; every text exists in both languages.
- `layers.test.ts`: the home pages and `/console/clusters/<id>`.
- Search: order, accents, both languages, permissions, a source that fails.
- Router: tabs, colour attribute, side menu, embedded bar without Platform, favicon restored, `/` to the home of the Portal. Today's cases on "Switch console" and
  the scope trail are rewritten to the tabs.
- By eye, on the preview instance: the three homes and one page of each service, in both languages and themes, at 1440 and
  390 px, and another cluster framed. This needs a running cluster.

## Delivery

One pull request in backstage-app (with the README of the plugin), tried on the preview image first; going back is the
previous image. A second one in refresquito-services updates the user guide (`CONSOLE.md` of cnoe-oneke), merged after it. Any session that adds a menu entry
meanwhile will conflict in `ConsoleShell.tsx`: from then on it goes in `services.ts`.

## Calls made while writing, approved with the design

1. The start page becomes the home of the Portal instead of the Catalogue.
2. Platform shows "All zones", not a zone selector.
3. The console of another cluster counts as Cluster, not as Platform.
4. The bar stays fixed while scrolling.
5. The Portal home shows the cost of 7 days, and no incidents yet.
6. The search has no "Create a VM" action.

## Left to the builder

Component split, how the services panel is drawn, the default favourites, the aliases, the wording of the help, and the drawing of
the layers (the mock-up has one).
