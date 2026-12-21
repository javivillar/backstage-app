import BadgeIcon from '@mui/icons-material/Badge';
import ExpandMore from '@mui/icons-material/ExpandMore';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import LaunchIcon from '@mui/icons-material/Launch';
import MenuIcon from '@mui/icons-material/Menu';
import ReportProblemIcon from '@mui/icons-material/ReportProblem';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { NAV_ICONS } from '../../navIcons';
import { type Entry, entryOf, type MenuGroup, type Service } from '../../services';
import { useRq } from '../../theme/consoleTheme';

/** Icons of the applications of the portal (console.portalApps[].icon). */
const APP_ICONS: Record<string, typeof LaunchIcon> = { incidents: ReportProblemIcon, accreditation: BadgeIcon, compliance: FactCheckIcon };

/** A menu with more groups than this folds them: the portal; the other two are short and show everything. */
const FOLD_FROM = 4;
/** The groups the person opened or closed, by the path of their first entry; kept in the browser. */
const NAV_KEY = 'refresquito.console.nav';
function navChoices(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(NAV_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

const MenuLink = ({ e, on }: { e: Entry; on: boolean }) => {
  const rq = useRq();
  const Icon = (e.icon && APP_ICONS[e.icon]) || (NAV_ICONS[e.to] ?? NAV_ICONS[e.to.replace('/console/manage/', '/console/')] ?? LaunchIcon);
  const link = (
    <Box
      component={RouterLink}
      to={e.to}
      aria-current={on ? 'page' : undefined}
      sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.25, py: 0.875, borderRadius: '6px', textDecoration: 'none', fontWeight: on ? 600 : 400, color: `${on ? rq.ink : rq.muted} !important`, bgcolor: on ? 'var(--rq-soft)' : 'transparent', '&:hover': { bgcolor: on ? 'var(--rq-soft)' : rq.raised } }}
    >
      <Icon aria-hidden sx={{ fontSize: 18, flex: 'none', color: on ? 'var(--rq-accent)' : rq.muted }} />
      {e.label}
    </Box>
  );
  return e.hint ? <Tooltip title={e.hint} placement="right" arrow describeChild>{link}</Tooltip> : link;
};

/** A group that folds starts open when it is the first one or holds the page shown; a closed one that holds it is marked. */
const Group = ({ group, current, foldable, first }: { group: MenuGroup; current?: string; foldable: boolean; first: boolean }) => {
  const rq = useRq();
  const id = group.entries[0].to;
  const holds = group.entries.some(e => e.to === current);
  const [choice, setChoice] = useState<boolean | undefined>(() => navChoices()[id]);
  const open = !foldable || (choice ?? (holds || first));
  const toggle = () => {
    setChoice(!open);
    try {
      localStorage.setItem(NAV_KEY, JSON.stringify({ ...navChoices(), [id]: !open }));
    } catch {
      /* kept for this visit only */
    }
  };
  const marked = holds && !open;
  const heading = { px: 1.25, py: 0.75, fontSize: 13, lineHeight: '18px', fontWeight: 600, color: rq.ink };
  return (
    <Box component="nav" aria-label={group.title} sx={{ display: 'grid', gap: '2px', mb: open ? 1.5 : 0.25 }}>
      {foldable ? (
        <Box component="h2" sx={{ m: 0 }}>
          <Box
            component="button"
            type="button"
            aria-expanded={open}
            onClick={toggle}
            sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 0.75, borderRadius: '6px', ...heading, '&:hover': { bgcolor: rq.raised }, '&:focus-visible': { outline: '2px solid var(--rq-accent)', outlineOffset: -2 } }}
          >
            {marked && <Box component="span" aria-hidden sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'var(--rq-accent)' }} />}
            {group.title}
            <ExpandMore aria-hidden sx={{ ml: 'auto', fontSize: 18, color: rq.muted, transform: open ? 'none' : 'rotate(-90deg)' }} />
          </Box>
        </Box>
      ) : (
        <Box component="h2" sx={{ m: 0, ...heading }}>{group.title}</Box>
      )}
      {open && group.entries.map(e => <MenuLink key={e.to} e={e} on={e.to === current} />)}
    </Box>
  );
};

/** Every page of the current console, in its groups. On a narrow screen, behind a button. */
export const SideMenu = ({ groups, service, path }: { groups: MenuGroup[]; service?: Service; path: string }) => {
  const rq = useRq();
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [path]);
  const current = service && entryOf(path, service)?.to;
  return (
    <Box
      component="aside"
      sx={{
        overflow: 'auto', px: 1.25, py: { xs: 0.75, md: 1.5 }, bgcolor: rq.sheet, boxSizing: 'border-box',
        borderBottom: { xs: `1px solid ${rq.border}`, md: 0 },
        position: { md: 'sticky' }, top: { md: 'var(--rq-top)' }, alignSelf: 'start', maxHeight: { md: 'calc(100vh - var(--rq-top))' }, minHeight: { md: 'calc(100vh - var(--rq-frame))' },
      }}
    >
      <Box
        component="button"
        type="button"
        aria-expanded={shown}
        onClick={() => setShown(o => !o)}
        sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', display: { xs: 'flex', md: 'none' }, alignItems: 'center', gap: 1.25, px: 1.25, minHeight: 44, fontWeight: 600, color: rq.ink, '&:focus-visible': { outline: '2px solid var(--rq-accent)', outlineOffset: -2 } }}
      >
        <MenuIcon aria-hidden sx={{ fontSize: 20 }} />
        {t('shell.menu')}
        <ExpandMore aria-hidden sx={{ ml: 'auto', fontSize: 20, transform: shown ? 'rotate(180deg)' : 'none' }} />
      </Box>
      <Box sx={{ display: { xs: shown ? 'block' : 'none', md: 'block' } }}>
        {groups.map((g, i) => <Group key={g.entries[0].to} group={g} current={current} foldable={groups.length > FOLD_FROM} first={i === 0} />)}
      </Box>
    </Box>
  );
};
