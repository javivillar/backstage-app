import type { Entity } from '@backstage/catalog-model';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import SearchIcon from '@mui/icons-material/Search';
import Box from '@mui/material/Box';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { actionDocs, entityDocs, type Hit, pageDocs, search, vmDocs } from '../../search';
import type { Service } from '../../services';
import { useRq } from '../../theme/consoleTheme';
import type { ZoneView } from '../../zone';
import { ConsoleTag } from './consoles';

const FIELDS = ['kind', 'metadata.name', 'metadata.namespace', 'metadata.title', 'metadata.annotations', 'metadata.labels', 'spec.type', 'spec.system'];
const KINDS = ['component', 'api', 'system', 'resource', 'group'];
type Source<T> = { value?: T; failed?: boolean };

/** Reads the catalogue and the VMs once, when asked (first focus of the box). */
function useResources(wanted: boolean, withVms: boolean) {
  const catalog = useApi(catalogApiRef);
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  const [entities, setEntities] = useState<Source<Entity[]>>({});
  const [zone, setZone] = useState<Source<ZoneView>>({});
  useEffect(() => {
    if (!wanted) return undefined;
    let alive = true;
    catalog.getEntities({ filter: { kind: KINDS }, fields: FIELDS }).then(
      r => alive && setEntities({ value: r.items }),
      () => alive && setEntities({ failed: true }),
    );
    if (withVms) {
      (async () => {
        const res = await fetch(`${await discovery.getBaseUrl('cluster')}/zone`);
        if (!res.ok) throw new Error(res.statusText);
        return (await res.json()) as ZoneView;
      })().then(
        value => alive && setZone({ value }),
        () => alive && setZone({ failed: true }),
      );
    }
    return () => {
      alive = false;
    };
  }, [wanted, withVms, catalog, discovery, fetch]);
  return { entities, zone };
}

const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** One box for the pages, the actions and the resources of the three consoles. Alt+S, or / outside a field, opens it. */
export const SearchBox = ({ services, recents, canOpen, embedded }: { services: Service[]; recents: Service[]; canOpen: (p: string) => boolean; embedded: boolean }) => {
  const { t, lang } = useI18n();
  const rq = useRq();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [wanted, setWanted] = useState(false);
  const { entities, zone } = useResources(wanted, !embedded);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const alt = e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS';
      const slash = e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey && !typing(e.target);
      if (!alt && !slash) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fixed = useMemo(() => [...pageDocs(services), ...actionDocs(canOpen, services, lang)], [services, canOpen, lang]);
  const resources = useMemo(() => [...entityDocs(entities.value ?? [], t), ...vmDocs(zone.value)], [entities.value, zone.value, t]);
  const typed = text.trim();
  const hits: Hit[] = useMemo(() => {
    if (typed) return search([...fixed, ...resources], typed);
    const last = recents.slice(0, 5).map<Hit>(s => ({ kind: 'page', console: s.console, title: s.label, sub: s.category, to: s.entries[0].to }));
    return [...last, ...fixed.filter(d => d.kind === 'action').slice(0, 3)];
  }, [typed, fixed, resources, recents]);
  const at = Math.min(active, hits.length - 1);

  const go = useCallback((h: Hit) => {
    setOpen(false);
    setText('');
    input.current?.blur();
    navigate(h.to);
  }, [navigate]);
  const groupTitle = (h: Hit) => t(!typed && h.kind === 'page' ? 'frame.recent' : `search.${h.kind}`);
  const waits = (s: Source<unknown>) => !s.value && !s.failed;
  const reading = !!typed && wanted && (waits(entities) || (!embedded && waits(zone)));

  return (
    <Box sx={{ position: 'relative', flex: '1 1 200px', maxWidth: { md: 460 }, minWidth: { md: 150 }, mx: { md: 'auto' }, order: { xs: 8, md: 0 }, width: { xs: '100%', md: 'auto' }, flexBasis: { xs: '100%', md: 200 } }}>
      <SearchIcon aria-hidden sx={{ position: 'absolute', left: 9, top: 9, fontSize: 20, color: '#fff', zIndex: 1, pointerEvents: 'none' }} />
      <Box
        ref={input}
        component="input"
        type="text"
        role="combobox"
        aria-label={t('search.label')}
        aria-expanded={open}
        aria-controls="rq-search"
        aria-autocomplete="list"
        aria-activedescendant={open && hits.length ? `rq-hit-${at}` : undefined}
        aria-keyshortcuts="Alt+S /"
        autoComplete="off"
        placeholder={t('search.placeholder')}
        value={text}
        onFocus={() => {
          setWanted(true);
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            const next = Math.max(0, Math.min(hits.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
            setActive(next);
            document.getElementById(`rq-hit-${next}`)?.scrollIntoView?.({ block: 'nearest' });
          } else if (e.key === 'Enter' && open && hits[at]) go(hits[at]);
          else if (e.key === 'Escape') {
            if (open) setOpen(false);
            else setText('');
          }
        }}
        sx={{ width: '100%', boxSizing: 'border-box', height: 38, pl: 4.5, pr: { xs: 1.5, lg: 7 }, font: 'inherit', fontSize: { xs: 16, md: 14 }, color: '#fff', bgcolor: 'var(--rq-deep)', border: '1px solid rgba(255,255,255,.5)', borderRadius: '6px', textOverflow: 'ellipsis', '&::placeholder': { color: 'rgba(255,255,255,.78)', opacity: 1 }, '&:focus': { outline: '2px solid #fff', outlineOffset: 1 } }}
      />
      <Box component="kbd" aria-hidden sx={{ display: { xs: 'none', lg: 'block' }, position: 'absolute', right: 8, top: 9, fontSize: 12, lineHeight: '18px', fontFamily: 'inherit !important', px: 0.625, border: '1px solid rgba(255,255,255,.45)', borderRadius: '4px', color: '#fff', pointerEvents: 'none' }}>Alt+S</Box>
      {open && (
        // the list takes the click before the box loses the focus
        <Box onMouseDown={e => e.preventDefault()} sx={{ position: 'absolute', top: '100%', left: 0, right: 0, mt: 0.75, minWidth: { md: 480 }, maxHeight: 'calc(100vh - 90px)', overflow: 'auto', bgcolor: rq.sheet, color: rq.ink, border: `1px solid ${rq.border}`, borderRadius: '8px', boxShadow: rq.shadow, p: 0.75, zIndex: 3 }}>
          <Box component="ul" role="listbox" id="rq-search" aria-label={t('search.results')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {hits.map((h, i) => (
              <Box component="li" role="presentation" key={`${h.kind}-${h.to}-${h.title}`}>
                {(i === 0 || hits[i - 1].kind !== h.kind) && <Box role="presentation" sx={{ px: 1.25, pt: 1, pb: 0.5, fontSize: 12, fontWeight: 500, color: rq.muted }}>{groupTitle(h)}</Box>}
                <Box role="option" id={`rq-hit-${i}`} aria-selected={i === at} onClick={() => go(h)} onMouseMove={() => setActive(i)} sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minHeight: 40, px: 1.25, borderRadius: '6px', cursor: 'pointer', bgcolor: i === at ? rq.active : 'transparent' }}>
                  <Box component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                    {h.title}
                    {h.sub && <Box component="span" sx={{ color: rq.muted, ml: 1 }}>{h.sub}</Box>}
                  </Box>
                  <ConsoleTag layer={h.console} />
                </Box>
              </Box>
            ))}
          </Box>
          <Box role="status" sx={{ color: rq.muted, '& > p': { m: 0, px: 1.25, py: 1 } }}>
            {typed && !hits.length && !reading && <p>{t('search.nothing', { text: typed })}</p>}
            {reading && <p>{t('search.reading')}</p>}
            {entities.failed && <p>{t('search.noCatalogue')}</p>}
            {zone.failed && <p>{t('search.noVms')}</p>}
          </Box>
        </Box>
      )}
    </Box>
  );
};
