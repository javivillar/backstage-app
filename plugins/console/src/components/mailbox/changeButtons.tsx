import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n';
import type { MailboxState } from '../../mailbox';
import type { FormKind, Target } from '../../mailboxForms';
import { useRq } from '../../theme/consoleTheme';
import type { Actions } from './parts';

/** The form that a button opens: its kind, the file that it edits (part) and the object; connect: the steps for a new programme. */
export type Opened = { kind: FormKind | 'connect'; part: string; target?: Target };

const LOOKS = {
  main: { variant: 'contained', sx: { whiteSpace: 'nowrap' } },
  head: { variant: 'outlined', sx: {} },
  small: { variant: 'outlined', sx: { whiteSpace: 'nowrap' } },
  text: { variant: 'text', sx: { minWidth: 0, px: 0.75 } },
  // as narrow as they can be: a card has three columns
  name: { variant: 'text', sx: { minWidth: 0, px: 0, justifyContent: 'start', textAlign: 'left', overflowWrap: 'anywhere' } },
  cross: { variant: 'text', sx: { minWidth: 24, px: 0, flex: 'none', fontSize: 18, lineHeight: 1.2 } },
} as const;

/**
 * The buttons of the changes, in the places that the pages leave (Place). Only for who may ask for one, and never over a file
 * that cannot be read: its form could not be sent. Each one has an id that does not change, so the focus comes back to it.
 */
export function useChangeButtons(state: MailboxState, on: boolean, open: (what: Opened) => void): Actions | undefined {
  const { t } = useI18n();
  const rq = useRq();
  if (!on || state.zoneFile === 'unread') return undefined;
  /** look: main or head of a page, small, text in a card, the name of a member, or the cross beside it. name: when the text alone does not say what it is of */
  const button = (what: Opened, text: string, { look = 'small', name, side = '' }: { look?: keyof typeof LOOKS; name?: string; side?: string } = {}) => (
    <Button
      key={`${what.kind}${text}`}
      id={['mbx', what.kind, what.part, what.target?.channel, what.target?.user, side].filter(Boolean).join('-')}
      size={look === 'main' || look === 'head' ? 'medium' : 'small'}
      variant={LOOKS[look].variant}
      aria-label={name}
      onClick={() => open(what)}
      sx={{ ...LOOKS[look].sx, ...(LOOKS[look].variant === 'text' && { color: rq.info.fg }) }}
    >
      {text}
    </Button>
  );
  const row = (...buttons: ReactNode[]) => <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, minWidth: 0 }}>{buttons}</Box>;
  const space = { kind: 'space.set', part: 'zone' } as const;

  return place => {
    if (place.at === 'space') return button(space, t('mbx.do.change'), { name: t('mbx.do.changeSpace'), side: 'card' });
    if (place.at === 'page' && place.tab === 'overview') return <>{button({ kind: 'connect', part: 'zone' }, t('mbf.s.title'), { look: 'head' })}{button(space, t('mbf.t.space.set'), { look: 'head' })}</>;
    const part = place.programme;
    const p = state.programmes.find(x => x.name === part);
    if (!part || !p || p.git === 'unread' || p.git === 'unknown') return null;
    switch (place.at) {
      case 'page':
        if (place.tab === 'channels') return button({ kind: 'channel.add', part }, t('mbx.do.channel'), { look: 'main' });
        if (place.tab === 'users') return button({ kind: 'user.add', part }, t('mbx.do.user'), { look: 'main' });
        if (place.tab !== 'archive') return null;
        // the other two change an archive that is there
        if (!p.kept) return button({ kind: 'archive.set', part }, t('mbx.do.archive'), { look: 'main' });
        return <>{button({ kind: 'archive.key', part }, t('mbx.do.key'), { look: 'head' })}{button({ kind: 'archive.collector', part }, t('mbx.do.collector'), { look: 'head' })}{button({ kind: 'archive.set', part }, t('mbx.do.keep'), { look: 'head' })}</>;
      case 'channel': {
        const { channel } = place;
        const target = { channel };
        return row(button({ kind: 'channel.change', part, target }, t('mbx.do.change'), { look: 'text', name: t('mbf.t.channel.change', target) }), button({ kind: 'channel.remove', part, target }, t('mbx.do.remove'), { look: 'text', name: t('mbf.t.channel.remove', target) }));
      }
      case 'members':
        return button({ kind: 'member.set', part, target: { channel: place.channel } }, t('mbx.do.member'), { name: t('mbf.t.member.set', { channel: place.channel }) });
      case 'member': {
        const { user, channel, side } = place;
        const what = { part, target: { user, channel } };
        const vars = { name: user, channel };
        return <>{button({ kind: 'member.set', ...what }, user, { look: 'name', name: t('mbf.t.member.change', vars), side })}{button({ kind: 'member.remove', ...what }, '×', { look: 'cross', name: t('mbf.t.member.remove', vars), side })}</>;
      }
      default: {
        const { user } = place;
        const what = { part, target: { user } };
        const keys = p.users.find(u => u.name === user)?.keys ?? 0;
        return row(
          button({ kind: 'user.key.add', ...what }, t('mbx.do.addKey'), { name: t('mbf.t.user.key.add', { name: user }) }),
          // the only key cannot be taken away: a user has one at least
          keys > 1 && button({ kind: 'user.key.remove', ...what }, t('mbx.do.removeKey'), { name: t('mbf.t.user.key.remove', { name: user }) }),
          button({ kind: 'user.remove', ...what }, t('mbx.do.remove'), { name: t('mbf.t.user.remove', { name: user }) }),
        );
      }
    }
  };
}
