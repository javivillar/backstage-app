import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { type ReactNode } from 'react';
import { useI18n } from '../../i18n';
import type { MailboxState, ProgrammeState } from '../../mailbox';
import { useRq } from '../../theme/consoleTheme';
import { choose, EmptyState, Facts, Id, Pill, Row, Section, type Tone } from '../ui';
import { type Actions, Arrow, LEVEL_TONE, useFormat } from './parts';

type Step = { title: string; lines: string[]; word?: string; tone?: Tone; dark?: boolean };

/** One step of the way of a file. The state is a word, and the colour only goes with it. */
const StepBox = ({ s }: { s: Step }) => {
  const rq = useRq();
  const colour = { pos: rq.positive, neg: rq.negative, warn: rq.warning, info: rq.data, neu: rq.muted }[s.tone ?? 'neu'];
  return (
    <Box sx={{ flex: '1 1 0', minWidth: 0, border: `1px solid ${s.tone === 'neg' ? rq.negative : rq.control}`, borderRadius: '8px', bgcolor: s.dark ? rq.primary : rq.sheet, color: s.dark ? rq.onPrimary : rq.ink, p: 1.25, display: 'grid', gap: 0.25, alignContent: 'start', overflowWrap: 'anywhere' }}>
      <Box component="span" sx={{ fontWeight: 600, fontSize: 13 }}>
        {s.title}
      </Box>
      {s.lines.map((l, i) => (
        <Typography key={i} variant="caption" sx={{ color: s.dark ? 'inherit' : 'text.secondary' }}>
          {l}
        </Typography>
      ))}
      {s.word && (
        <Typography variant="caption" sx={{ color: s.dark ? 'inherit' : colour, fontWeight: 500 }}>
          {s.word}
        </Typography>
      )}
    </Box>
  );
};

const SOURCES = 3;

/** The five steps of a file of one programme, with what is known of each. */
function useSteps(p: ProgrammeState, now: Date, fresh: boolean, cut: boolean): Step[] {
  const { t } = useI18n();
  const f = useFormat();
  const vars = { p: p.name };
  const unknown = { word: t('mbx.unknown'), tone: 'neu' as const };

  const networks = (): Step => {
    const title = t('mbx.w.networks', vars);
    // of a list that was cut, nobody knows whether it was empty
    if (!p.sources || (cut && !p.sources.length)) return { title, lines: [t('mbx.w.networksUnknown')], ...unknown };
    if (!p.sources.length) return { title, lines: [], word: t('mbx.w.noNetwork'), tone: 'warn' };
    const more = p.sources.length - SOURCES;
    return { title, lines: [...p.sources.slice(0, SOURCES), ...(more > 0 ? [t('mbx.w.more', { n: more })] : []), ...(cut ? [t('mbx.w.maybeMore')] : []), t('mbx.w.networksSub')] };
  };
  const gateway = (): Step => ({
    title: t('mbx.w.gateway'), lines: [t('mbx.w.gatewaySub')],
    ...(p.connected === undefined ? unknown : { word: t(p.connected ? 'mbx.w.connected' : 'mbx.w.notConnected'), tone: p.connected ? ('pos' as const) : ('warn' as const) }),
  });
  const keycloak = (): Step => {
    const out = p.users.filter(u => u.keycloak && u.keycloak !== 'ok').length;
    const lines = [t('mbx.w.keycloakSub')];
    if (p.git === 'ok') lines.push(f.many('mbx.w.users', p.users.length));
    if (out) lines.push(p.users.length === 1 ? t('mbx.w.outOnly') : f.many('mbx.w.out', out));
    return { title: t('mbx.w.keycloak', vars), lines, ...(p.keycloak ? { word: t(`mbx.w.kc.${p.keycloak}`), tone: p.keycloak === 'ok' ? ('pos' as const) : ('neg' as const) } : unknown) };
  };
  const folders = (): Step => {
    const title = t('mbx.w.folders', vars);
    if (p.git !== 'ok') return { title, dark: true, lines: [], word: p.git === 'missing' ? t('mbx.g.missing', vars) : t('mbx.unknown') };
    if (!p.channels.length) return { title, dark: true, lines: [t('mbx.w.noChannels')] };
    return { title, dark: true, lines: [f.many('mbx.w.channels', p.channels.length), f.many('mbx.w.hours', Math.max(...p.channels.map(c => c.keepHours)))] };
  };
  const backup = (): Step => {
    const has = (k: string) => p.issues.some(i => i.key.startsWith(k));
    const last = fresh ? p.archive?.last_collected : undefined;
    const state = choose<{ word: string; tone: Tone }>(
      [
        [has('mbx.i.noBackup'), { word: t('mbx.w.noBackup'), tone: 'warn' }],
        [has('mbx.i.outbox'), { word: t('mbx.w.late'), tone: 'neg' }],
        [has('mbx.i.collector'), { word: t(`mbx.kc.${p.collector}`), tone: 'neg' }],
        [last, { word: t('mbx.w.collected', { time: f.ago((last ?? 0) * 1000, now) }), tone: 'pos' }],
      ],
      unknown,
    );
    const lines = p.kept ? [f.many('mbx.w.days', p.kept.days)] : [];
    if (p.git === 'ok' && !p.kept) return { title: t('mbx.w.backup', vars), lines: [t('mbx.w.noArchive')] };
    return { title: t('mbx.w.backup', vars), lines, ...state };
  };
  return [networks(), gateway(), keycloak(), folders(), backup()];
}

const Lane = ({ p, now, fresh, cut }: { p: ProgrammeState; now: Date; fresh: boolean; cut: boolean }) => {
  const { t } = useI18n();
  const steps = useSteps(p, now, fresh, cut);
  return (
    <Box data-testid={`mbx-lane-${p.name}`} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1 }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography component="h3" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
          {p.name}
        </Typography>
        <Pill tone={LEVEL_TONE[p.level]}>{t(`mbx.level.${p.level}`)}</Pill>
      </Box>
      <Box component="ol" aria-label={t('mbx.wayOf', { p: p.name })} sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: { xs: 'column', lg: 'row' }, gap: 1, alignItems: 'stretch' }}>
        {steps.map((s, i) => (
          <Box component="li" key={i} sx={{ display: 'flex', flexDirection: { xs: 'column', lg: 'row' }, gap: 1, flex: '1 1 0', minWidth: 0 }}>
            {i > 0 && <Arrow />}
            <StepBox s={s} />
          </Box>
        ))}
      </Box>
    </Box>
  );
};

type Piece = { mb: number; label: string; colour: string; opacity: number };

/** What is given out of the disk, as one bar and its list. The rest that the file system keeps is not reported, so it is not drawn. */
const Space = ({ state, actions }: { state: MailboxState; actions?: Actions }) => {
  const { t } = useI18n();
  const rq = useRq();
  const f = useFormat();
  const given = state.programmes.filter(p => p.limit !== undefined);
  const sum = given.reduce((a, p) => a + p.limit!, 0);
  const total = Math.max(state.disk.total ?? 0, sum);
  const colours = [rq.data, rq.warning, rq.positive, rq.negative];
  const pieces: Piece[] = given.flatMap((p, i): Piece[] => {
    const colour = colours[i % colours.length];
    if (p.room) {
      return [
        { mb: p.room.channels, label: t('mbx.space.channels', { p: p.name }), colour, opacity: 1 },
        { mb: p.room.outbox, label: t('mbx.space.outbox', { p: p.name }), colour, opacity: 0.55 },
        { mb: Math.max(p.room.free, 0), label: t('mbx.space.free', { p: p.name }), colour, opacity: 0.2 },
      ];
    }
    return [{ mb: p.limit!, label: t(p.git === 'missing' ? 'mbx.space.free' : 'mbx.space.whole', { p: p.name }), colour, opacity: 0.2 }];
  });
  if (state.disk.total && total > sum) pieces.push({ mb: total - sum, label: t('mbx.space.rest'), colour: rq.control, opacity: 0.15 });
  const used = () => {
    if (state.disk.used === undefined) return t('mbx.space.usedUnknown');
    const now = state.news.state === 'fresh' && state.hostOld === undefined;
    return t(now ? 'mbx.space.used' : 'mbx.space.usedOld', { size: f.size(state.disk.used) });
  };
  const blind = state.zoneFile === 'unread' || state.zoneFile === 'unknown';
  return (
    <Section title={t('mbx.space')} action={actions?.({ at: 'space' })}>
      {given.length === 0 ? (
        <EmptyState title={t(blind ? 'mbx.space.unknown' : 'mbx.space.none')}>{blind ? t('mbx.space.unknownWhy') : undefined}</EmptyState>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
          <Box aria-hidden sx={{ display: 'flex', height: 18, borderRadius: '4px', overflow: 'hidden', gap: '1px' }}>
            {pieces.filter(s => s.mb > 0).map((s, i) => (
              <Box key={i} sx={{ width: `${(s.mb / total) * 100}%`, bgcolor: s.colour, opacity: s.opacity }} />
            ))}
          </Box>
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.5, fontSize: 13 }}>
            {pieces.map((s, i) => (
              <Box component="li" key={i} sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                <Box component="span" aria-hidden sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: s.colour, opacity: s.opacity, flex: 'none' }} />
                <span>{s.label}</span> <b>{f.size(s.mb)}</b>
              </Box>
            ))}
          </Box>
          {given.filter(p => p.room && p.room.free < 0).map(p => (
            <Typography key={p.name} variant="body2" sx={{ color: rq.negative }}>
              {t('mbx.space.over', { p: p.name, size: f.size(-p.room!.free) })}
            </Typography>
          ))}
          {state.disk.total !== undefined && sum > state.disk.total && (
            <Typography variant="body2" sx={{ color: rq.negative }}>
              {t('mbx.space.tooMuch', { given: f.size(sum), disk: f.size(state.disk.total) })}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            {[state.disk.total ? t('mbx.space.disk', { size: f.size(state.disk.total) }) : t('mbx.space.noDisk'), t('mbx.space.given'), used()].join(' ')}
          </Typography>
        </Box>
      )}
    </Section>
  );
};

/** The whole mailbox: the way of a file of each programme, the space and the server. */
export const Overview = ({ state, address, image, now, actions }: { state: MailboxState; address?: string; image?: string; now: Date; actions?: Actions }) => {
  const { t, lang } = useI18n();
  const f = useFormat();
  const fresh = state.news.state === 'fresh' && state.hostOld === undefined;
  const names = new Intl.ListFormat(lang).format(state.config.parts.map(p => (p === 'zone' ? t('mbx.part.zone') : p)));
  const large = f.known(state.queued, n => (n ? t('mbx.s.wait', { n }) : t('mbx.s.noneWait')));
  const id = (x?: string): ReactNode => (x ? <Id>{x}</Id> : t('mbx.unknown'));
  return (
    <>
      <Section title={t('mbx.way')} meta={t('mbx.wayMeta')}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 3 }}>
          {state.programmes.map(p => (
            <Lane key={p.name} p={p} now={now} fresh={fresh} cut={state.cut} />
          ))}
          {!state.programmes.length && <EmptyState title={t('mbx.noProgramme')}>{t('mbx.noProgrammeWhy')}</EmptyState>}
        </Box>
      </Section>
      <Row spans={[6, 6]}>
        <Space state={state} actions={actions} />
        <Section title={t('mbx.server')}>
          <Facts
            items={[
              [t('mbx.s.address'), id(address)],
              [t('mbx.s.image'), id(image)],
              [t('mbx.s.config'), t(state.config.state === 'held' && !names ? 'mbx.c.heldSome' : `mbx.c.${state.config.state}`, { parts: names })],
              [t('mbx.s.large'), large],
              [t('mbx.s.report'), f.known(state.news.at, at => f.ago(at, now))],
            ]}
          />
        </Section>
      </Row>
    </>
  );
};
