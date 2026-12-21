# Console frame Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the frame of the console with tabs and a colour per console, a services menu, one search, favourites, home pages and a help panel.

**Architecture:** One pure registry (`services.ts`) says what every menu shows; the bar, the services panel, the side menu and the search read it. `ConsoleShell` keeps its props and is split into small components under `components/frame/`. Pages keep their content; only their layout lines read the height of the frame.

**Tech Stack:** React 18, MUI, Backstage `storageApiRef`, Jest with `renderInTestApp`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-console-frame-design.md`

## Global Constraints

- No backend, chart or dependency change. No content change in existing pages.
- Colours exactly as the table of the spec. Text on the bars at 4.5:1 or more.
- Every text in English and Spanish, in the `messages` pattern (`{ en, es }`); no nested ternaries (lint).
- No control for the bell or the Advisor. Permissions only through `canOpen`.
- `/console` stays the Catalogue; every path of today keeps working.
- The host has little memory: one jest at a time, only the files of the task; no full `tsc`, lint or build locally with less than 10 GB free. They run in CI.
- Nothing is pushed or deployed without the user's OK.

## Review Focus

1. A stored favourite of a service that no longer exists or is now hidden: ignored, no empty button (Task 2, 4).
2. The catalogue or the zone does not answer: pages and actions are still found, one line says what is missing (Task 3, 5).
3. A person who may open almost nothing in the Portal: no empty service, no search result that leads to a refusal (Task 1, 3).
4. A search text with accents, capitals or regex characters such as `(` (Task 3).
5. A console framed by another: no Platform by any way, and its language and theme are not saved over the person's (Task 2, 4).

---

### Task 1: The registry of services

**Files:** Create `plugins/console/src/services.ts`, `services.test.ts`, `messages/frame.ts`; modify `i18n.tsx` (register `FRAME`).

**Interfaces — Produces:**

```ts
type Entry = { to: string; label: string; hint?: string; icon?: string };
type Service = { id: string; console: Layer; category: string; label: string; what: string; icon: SvgIconComponent; entries: Entry[]; also: string[] };
type ServiceInput = { pages: ConsoleClassicPage[]; apps: PortalApp[]; links: PortalLink[]; zone?: string; canOpen: (path: string) => boolean; t: (k: string) => string; has: (k: string) => boolean; embedded?: boolean };
function buildServices(input: ServiceInput): Service[];
function serviceOf(path: string, services: Service[]): Service | undefined;   // longest match
function entryOf(path: string, service: Service): Entry | undefined;
const DEFAULT_FAVOURITES: string[]; const ALIASES: Record<string, string[]>; const ACTIONS: Array<{ key: string; to: string }>;
```

- [ ] Write `services.test.ts`: the 47 paths of today's menu (frozen by hand from `ConsoleShell`, with the pages of `App.tsx`) are each in exactly one service; `/console/entity/default/component/x` → `catalogue`, `/console/namespaces/x` → `applications`, `/console/infrastructure/vm/x` → `vms`, `/console/infrastructure/clusters/a/b` → `clusters`, `/console/infrastructure` → `platform-status`, `/console/clusters/x` → `cluster-status`, `/console/home/portal` → undefined; a page nobody names lands in the default of its layer; `canOpen` false for every path of a service removes it; `embedded` removes Platform; every label, category and description key exists in `en` and `es`.
- [ ] Run it: fails, no module. Implement. Run: passes. Commit.

### Task 2: Layers, colours, kept state, embedding

**Files:** Modify `layers.ts`, `layers.test.ts`, `theme/consoleTheme.tsx`, `i18n.tsx`; create `frameState.ts`, `frameState.test.tsx`, `embed.ts`, `embed.test.ts`.

**Produces:**

```ts
LAYER_HOME = { infra: '/console/home/platform', cluster: '/console/home/cluster', portal: '/console/home/portal' };
type ConsoleColours = { bar: string; deep: string; accent: string; soft: string };
function consoleColours(layer: Layer, mode: 'light' | 'dark'): ConsoleColours;       // consoleTheme.tsx
function useFrameState(known: string[]): { favourites: string[]; toggle(id: string): void; recents: string[]; visit(id: string): void; help: boolean; setHelp(on: boolean): void };
function embedParams(search: string): { embedded: boolean; lang?: Lang; mode?: 'light' | 'dark' };
function clusterFrameUrl(base: string, lang: Lang, mode: 'light' | 'dark'): string;  // <base>/console/cluster?embed=1&rq-lang=es&rq-theme=dark
```

- [ ] Tests: homes and `/console/clusters/x` by layer, `/console/clusters` stays `infra`; favourites default until the first star, unknown ids ignored but kept in storage, recents newest first, no repeats, at most 12; storage that throws → defaults; `embedParams` ignores other values of language and theme; the language of the frame is not written to `localStorage`.
- [ ] Fail, implement, pass, commit. Bucket `console-frame`, keys `favourites`, `recents`, `help`.

### Task 3: The search

**Files:** Create `search.ts`, `search.test.ts`.

**Produces:**

```ts
type Hit = { kind: 'page' | 'action' | 'resource'; console: Layer; title: string; sub?: string; to: string };
type SearchDoc = Hit & { words: string[] };                    // other texts it is found by (both languages, aliases)
function pageDocs(services: Service[], lang: Lang): SearchDoc[];
function actionDocs(canOpen: (p: string) => boolean, services: Service[], lang: Lang): SearchDoc[];
function entityDocs(items: Entity[], t): SearchDoc[]; function vmDocs(view?: ZoneView): SearchDoc[];
function search(docs: SearchDoc[], text: string, perKind?: number): Hit[];   // grouped by kind: page, action, resource
```

- [ ] Tests: exact, prefix, start of a word, contains, in that order; `maquina` finds "Máquinas virtuales"; `network` and `red` find the cluster network in both languages; `keycloak` finds its page; `c(` does not throw; five per kind; a VM listed by two programmes comes once.
- [ ] Fail, implement, pass, commit.

### Task 4: The frame

**Files:** Create `components/frame/{ConsoleBar,ConsoleTabs,ServicesPanel,FavouritesStrip,SideMenu,ScopeSelector,LayerGlyph}.tsx`, `components/frame/favicon.ts`; rewrite `components/ConsoleShell.tsx` (keep `useEmbedded`, `classicPathFor`, props `embedded`, `children`); modify `components/ConsoleRouter.test.tsx`.

- [ ] Tests in `ConsoleRouter.test.tsx`: three links in the navigation "Consoles", the current with `aria-current="page"`; `.rq-console-root` has `data-console="cluster"` at `/console/cluster`; Services opens a panel with the services of that console only, and Escape closes it and returns the focus; a star adds the service to the strip; crossing by a link says "You are now in Portal"; `?embed=1` shows Cluster and Portal only and no "Classic view"; the entity case uses the real `/console` route (it fails today).
- [ ] Fail, implement, pass, commit. Bar `position: sticky; top: 0; height: 56px`; the document scrolls; `--rq-top` and `--rq-frame` on `.rq-console-root`.

### Task 5: Search box and help panel

**Files:** Create `components/frame/{SearchBox,HelpPanel}.tsx`, `messages/help.ts`, `components/frame/SearchBox.test.tsx`; delete `components/QuickFind.tsx` (its owner test moves to `PortalHome`'s, its ranking is in Task 3).

- [ ] Tests: `/` and Alt+S focus the box, `/` inside a field does not; arrows and Enter go to the result; the catalogue failing leaves the pages and says "The catalogue does not answer"; help opens, shows the text of the service, keeps its state; every service id and the three homes have help in both languages.
- [ ] Fail, implement, pass, commit.

### Task 6: Home pages

**Files:** Create `components/home/{HomeFrame,PlatformHome,ClusterHome,PortalFront}.tsx`, `components/home/homeModel.ts`, `homeModel.test.ts`, `platformAttention.ts`; modify `attention.ts` (+ test), `PlatformOverviewPage.tsx` (uses the shared function), `ConsoleRouter.tsx` (three routes), `messages/frame.ts`.

**Produces:** `Attention` gains `key: string; vars: Record<string, string | number>; about?: string`; `title` and `detail` do not change. `platformAttention(view, segs, inter, t)` returns the list `PlatformOverviewPage` builds today.

- [ ] Tests: every item of `needsAttention` has a key in both languages, and in English it reads as its `title`; the Portal list drops nodes and the certificate; figures give "—" without data; the cost is absent when `canOpen('/console/costs')` is false.
- [ ] Fail, implement, pass, commit.

### Task 7: Pages under the new frame, links, documentation

**Files:** Modify the nine pages of the spec ("What stays in view"), `ClusterFrame.tsx`, `StayInConsole.tsx`, `ConsoleSidebarItem.tsx`, `README.md` of the plugin, `.github/workflows/pr.yaml` (run the new tests).

- [ ] Test: `/` goes to `/console/home/portal` for who may open the console. Fail, implement, pass.
- [ ] `calc(100vh - Npx)` becomes `calc(100vh - Npx - extra)`, with the difference between the old header (52 px) and `--rq-frame`; sticky `top: 12` becomes `calc(var(--rq-top, 0px) + 12px)`.
- [ ] All tests of the console, one file at a time. Commit.

### Task 8: See it, and review

- [ ] A page outside the repository that mounts the console with sample answers; screenshots of the three homes and a page of each console, in both languages and themes, at 1440 and 390 px. Fix what is wrong.
- [ ] A fresh reviewer reads the whole branch against the spec. Fix, run the tests again, commit.
- [ ] Tell the user: ready for a pull request (type check, lint and build run in CI) and, with a cluster running, the preview.
