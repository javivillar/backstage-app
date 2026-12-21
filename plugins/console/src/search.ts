import type { Entity } from '@backstage/catalog-model';
import { classify, consoleEntityPath } from './components/classify';
import { type Lang, LANGS, MESSAGES, translate } from './i18n';
import { type Layer, LAYERS } from './layers';
import { ACTIONS, ALIASES, type Service, serviceOf } from './services';
import { type ZoneView, vmHref, zoneVms } from './zone';

/** The search of the bar: pages, actions and resources of the three consoles. Pure: the box gives it what it read. */
export type HitKind = 'page' | 'action' | 'resource';
export type Hit = { kind: HitKind; console: Layer; title: string; sub?: string; to: string };
/** words: other texts it is found by (its name in the other language, the product, what people call it) */
export type SearchDoc = Hit & { words: string[] };

/** Without accents or capitals. */
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** A text of the interface in every language, from the one shown (menu labels arrive already translated). */
const keysByText = new Map<string, string[]>();
for (const [key, m] of Object.entries(MESSAGES)) {
  if (!/^(nav|page|svc|act)\./.test(key)) continue;
  for (const text of new Set([m.en, m.es ?? m.en])) keysByText.set(text, [...(keysByText.get(text) ?? []), key]);
}
const everyLanguage = (text: string) => (keysByText.get(text) ?? []).flatMap(k => LANGS.map(l => translate(l.id, k)));

/** Every service and every entry of its menu. A service of a single page is one result, with the name of the service. */
export function pageDocs(services: Service[]): SearchDoc[] {
  return services.flatMap(s => {
    const own: SearchDoc = { kind: 'page', console: s.console, title: s.label, sub: s.category, to: s.entries[0].to, words: [...LANGS.map(l => translate(l.id, `svc.${s.id}`)), ...(ALIASES[s.id] ?? [])] };
    if (s.entries.length === 1) return [{ ...own, words: [...own.words, ...everyLanguage(s.entries[0].label), s.entries[0].label] }];
    const entries = s.entries.filter(e => e.label !== s.label).map(e => ({ kind: 'page' as const, console: s.console, title: e.label, sub: s.label, to: e.to, words: [...everyLanguage(e.label), ...(e.hint && e.hint.length < 30 ? [e.hint] : [])] }));
    return [own, ...entries];
  });
}

/** What people do often: links to forms, of the services this person has. */
export function actionDocs(canOpen: (path: string) => boolean, services: Service[], lang: Lang): SearchDoc[] {
  return ACTIONS.flatMap(a => {
    const service = canOpen(a.to) ? serviceOf(a.to, services) : undefined;
    // an application of the portal is only there where it is deployed: its page alone says nothing
    const there = service && (!a.to.startsWith('/console/app/') || service.entries.some(e => e.to === a.to));
    return there ? [{ a, console: service.console }] : [];
  }).map(({ a, console: layer }) => ({
    kind: 'action',
    console: layer,
    title: translate(lang, a.key),
    to: a.to,
    words: LANGS.map(l => translate(l.id, a.key)),
  }));
}

const WHAT = { business: 'shell.business', service: 'shell.service', development: 'shell.development' } as const;

export function entityDocs(items: Entity[], t: (key: string) => string): SearchDoc[] {
  return items.map(e => {
    const kind = classify(e);
    return { kind: 'resource', console: 'portal', title: e.metadata.title ?? e.metadata.name, sub: kind === 'other' ? e.kind : t(WHAT[kind]), to: consoleEntityPath(e), words: [e.metadata.name] };
  });
}

export function vmDocs(view?: ZoneView): SearchDoc[] {
  const seen = new Set<string>();
  return (view?.zones ?? [])
    .flatMap(z => zoneVms(z).map(v => ({ v, zone: z.name })))
    .filter(({ v }) => !seen.has(v.name) && seen.add(v.name))
    .map(({ v, zone }) => ({ kind: 'resource', console: 'infra', title: v.name, sub: `${zone}/${v.program}`, to: vmHref(v.name), words: v.ips ?? [] }));
}

/** 0 the same, 1 starts with it, 2 a word starts with it, 3 holds it; undefined when it does not. */
function rank(text: string, q: string): number | undefined {
  const s = plain(text);
  const i = s.indexOf(q);
  if (i < 0) return undefined;
  if (s === q) return 0;
  if (i === 0) return 1;
  for (let at = i; at >= 0; at = s.indexOf(q, at + 1)) if (!/[a-z0-9]/.test(s[at - 1])) return 2;
  return 3;
}

const KINDS: HitKind[] = ['page', 'action', 'resource'];

/** The best results of each kind. The title counts before the other words, then the order of the consoles. */
export function search(docs: SearchDoc[], text: string, perKind = 5): Hit[] {
  const q = plain(text.trim());
  if (!q) return [];
  const found = docs
    .map(d => {
      const own = rank(d.title, q);
      const other = Math.min(...d.words.map(w => rank(w, q) ?? 9));
      return { d, score: Math.min(own ?? 9, other + 0.5) };
    })
    .filter(x => x.score < 9)
    .sort((a, b) => a.score - b.score || LAYERS.indexOf(a.d.console) - LAYERS.indexOf(b.d.console) || a.d.title.length - b.d.title.length || a.d.title.localeCompare(b.d.title));
  return KINDS.flatMap(k => found.filter(x => x.d.kind === k).slice(0, perKind).map(({ d }) => ({ kind: d.kind, console: d.console, title: d.title, sub: d.sub, to: d.to })));
}
