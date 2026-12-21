import Box from '@mui/material/Box';
import useMediaQuery from '@mui/material/useMediaQuery';
import { type PropsWithChildren, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useConsoleConfig } from '../config';
import { useFrameState } from '../frameState';
import { useI18n } from '../i18n';
import { layerOf } from '../layers';
import { type ConsoleClassicPage, classicPathForConsole, useConsolePages } from '../pages';
import { usePortalApps, usePortalLinks } from '../portalApps';
import { usePortalPermissions } from '../portalPermissions';
import { buildMenu, buildServices, type Service, serviceOf } from '../services';
import { useConsoleColours, useRq } from '../theme/consoleTheme';
import { ConsoleBar } from './frame/ConsoleBar';
import { ConsoleTag } from './frame/consoles';
import { setFavicon } from './frame/favicon';
import { FrameContext } from './frame/context';
import { FavouritesStrip } from './frame/FavouritesStrip';
import { HelpPanel } from './frame/HelpPanel';
import { ServicesPanel } from './frame/ServicesPanel';
import { SideMenu } from './frame/SideMenu';

/** The classic page that shows the same thing as a page of the console. */
export function classicPathFor(consolePath: string, pages: ConsoleClassicPage[] = []): string {
  const same = classicPathForConsole(consolePath, pages);
  if (same) return same;
  if (consolePath.startsWith('/console/cluster') && !consolePath.startsWith('/console/clusters')) return '/topology';
  if (consolePath.startsWith('/console/infrastructure')) return '/topology';
  return '/home';
}

/** How long the message of a change of console stays in sight. */
const CROSSING_MS = 4000;

/**
 * The frame of the console: the bar in the colour of the current console, with its three tabs; the favourite services;
 * the whole menu of the console; the page; and the help. What the menus list is in services.ts.
 */
export const ConsoleShell = ({ embedded, children }: PropsWithChildren<{ embedded: boolean }>) => {
  const rq = useRq();
  const { t, has } = useI18n();
  const { pathname, state } = useLocation();
  const path = pathname.replace(/\/+$/, '') || '/console';
  const pages = useConsolePages();
  const apps = usePortalApps();
  const links = usePortalLinks();
  const { canOpen } = usePortalPermissions();
  const services = useMemo(() => buildServices({ pages, apps, links, canOpen, t, has, embedded }), [pages, apps, links, canOpen, t, has, embedded]);
  const { favourites, toggle, recents, visit, help, setHelp } = useFrameState(services.map(s => s.id));
  const byId = useMemo(() => new Map(services.map(s => [s.id, s])), [services]);
  const those = (ids: string[]) => ids.map(id => byId.get(id)).filter((s): s is Service => !!s);
  const service = serviceOf(path, services);
  const layer = service?.console ?? layerOf(path, pages);
  const colours = useConsoleColours(layer);
  const last = those(recents);

  // the global CSS of the classic portal restyles MUI buttons and chips; body.rq-console keeps the console out of it
  useEffect(() => {
    document.body.classList.add('rq-console');
    return () => document.body.classList.remove('rq-console');
  }, []);
  useEffect(() => setFavicon(layer), [layer]);
  const id = service?.id;
  useEffect(() => {
    if (id) visit(id);
  }, [id, visit]);

  // crossing to another console by a link or a search result says so; by its tab it is what the person asked for
  const before = useRef(layer);
  const [crossed, setCrossed] = useState(false);
  const byTab = !!(state as { byTab?: boolean } | null)?.byTab;
  useEffect(() => {
    if (before.current === layer) return;
    before.current = layer;
    setCrossed(!byTab);
  }, [layer, byTab]);
  useEffect(() => {
    if (!crossed) return undefined;
    const timer = setTimeout(() => setCrossed(false), CROSSING_MS);
    return () => clearTimeout(timer);
  }, [crossed, layer]);

  // the panel of services: Escape gives the focus back to its button, a click elsewhere or a new page closes it
  const [panel, setPanel] = useState(false);
  const servicesButton = useRef<HTMLButtonElement>(null);
  const helpButton = useRef<HTMLButtonElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const closePanel = useCallback(() => setPanel(false), []);
  useEffect(() => setPanel(false), [path]);
  useEffect(() => {
    if (!panel) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPanel(false);
      servicesButton.current?.focus();
    };
    const onDown = (e: MouseEvent) => {
      if (!top.current?.contains(e.target as Node)) setPanel(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [panel]);

  // beside the page the help is as the person left it; over the page (a narrower screen) it opens when asked for
  const beside = useMediaQuery('(min-width:1200px)', { noSsr: true });
  const [drawer, setDrawer] = useState(false);
  const helpOpen = beside ? help : drawer;
  const showHelp = helpOpen && !embedded;
  const openHelp = (on: boolean) => (beside ? setHelp(on) : setDrawer(on));
  const closeHelp = () => {
    openHelp(false);
    helpButton.current?.focus();
  };
  const { id: cluster, zone } = useConsoleConfig().cluster;
  const menu = useMemo(() => buildMenu(layer, services, { cluster, zone }, t), [layer, services, cluster, zone, t]);
  const showMenu = menu.length > 0;
  const columns = [showMenu && '232px', 'minmax(0, 1fr)'].filter(Boolean).join(' ');
  const wide = embedded ? { bar: 44, frame: 44 } : { bar: 56, frame: 97 };
  return (
    <Box
      className="rq-console-root"
      data-console={layer}
      sx={{
        minHeight: '100vh', bgcolor: rq.frame,
        '--rq-bar': colours.bar, '--rq-deep': colours.deep, '--rq-accent': colours.accent, '--rq-soft': colours.soft,
        // on a narrow screen the bar has three rows and only the last one, the tabs, stays in sight
        '--rq-top': { xs: '44px', md: `${wide.bar}px` }, '--rq-frame': { xs: '171px', md: `${wide.frame}px` },
      }}
    >
      <Box ref={top} component="header" sx={{ position: 'sticky', top: { xs: '-86px', md: 0 }, zIndex: 1200 }}>
        <ConsoleBar
          layer={layer}
          path={path}
          embedded={embedded}
          services={services}
          recents={last}
          canOpen={canOpen}
          classicPath={classicPathFor(path, pages)}
          panelOpen={panel}
          onPanel={() => setPanel(o => !o)}
          servicesButton={servicesButton}
          help={showHelp}
          onHelp={() => openHelp(!helpOpen)}
          helpButton={helpButton}
        />
        {panel && <ServicesPanel layer={layer} services={services} recents={last} favourites={favourites} onStar={toggle} onClose={closePanel} embedded={embedded} />}
      </Box>
      {!embedded && <FavouritesStrip services={those(favourites).filter(s => s.console === layer)} />}
      <Box sx={{ display: 'grid', bgcolor: rq.sheet, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: columns, lg: showHelp ? `${columns} 310px` : columns } }}>
        {showMenu && <SideMenu key={layer} groups={menu} service={service} path={path} />}
        <Box component="main" sx={{ minWidth: 0, minHeight: 'calc(100vh - var(--rq-frame))', boxSizing: 'border-box', borderLeft: { md: showMenu ? `1px solid ${rq.border}` : 0 }, borderRight: { lg: showHelp ? `1px solid ${rq.border}` : 0 }, px: { xs: 2, md: 3.5 }, py: { xs: 2, md: 3 } }}>
          <FrameContext.Provider value={{ services, recents: last }}>{children}</FrameContext.Provider>
        </Box>
        {showHelp && <HelpPanel layer={layer} service={service} assistants={byId.get('assistants')} onClose={closeHelp} over={!beside} />}
      </Box>
      <Box role="status" sx={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 1400 }}>
        {crossed && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25, borderRadius: '8px', bgcolor: rq.sheet, color: rq.ink, border: `1px solid ${rq.border}`, boxShadow: rq.shadow, whiteSpace: 'nowrap' }}>
            {t('frame.nowIn')} <ConsoleTag layer={layer} />
          </Box>
        )}
      </Box>
    </Box>
  );
};
