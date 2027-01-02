import { Link } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { type AdminServer, canChange, type Delivery, jumpDelivery, type Situation } from '../../clusterServersAdmin';
import { useI18n } from '../../i18n';
import { gib, serverIfaces } from '../../servers';
import type { ReconcileStep, ServerFile } from '../../zone';
import { EmptyState, Facts, Id, Pill, Section, type Tone } from '../ui';

const TONE: Record<Situation, Tone> = { unknown: 'neu', absent: 'neu', asked: 'info', creating: 'info', failed: 'neg', 'deleted-kept': 'neu', off: 'warn', changing: 'info', starting: 'warn', running: 'pos' };
const DELIVERY_TONE: Record<Delivery, Tone> = { delivered: 'pos', pending: 'info', failed: 'neg', unverifiable: 'neu' };
export type Who = { allowed: boolean; writable?: boolean };

export const SituationPill = ({ s }: { s: AdminServer }) => {
  const { t } = useI18n();
  return <Pill tone={TONE[s.situation]}>{t(`sad.st.${s.situation}`)}</Pill>;
};

/** A server that is not there: what the cluster lacks without it, what the host says, and where it is created. */
const Missing = ({ s, zone, program, who }: { s: AdminServer; zone: string; program: string; who?: Who }) => {
  const { t } = useI18n();
  const canAsk = s.situation === 'absent' || s.situation === 'deleted-kept';
  const market = `/console/infrastructure/marketplace?tab=servers&zone=${encodeURIComponent(zone)}&programme=${encodeURIComponent(program)}`;
  return (
    <EmptyState
      title={t(`sad.none.${s.kind}`)}
      tone={s.situation === 'failed' ? 'neg' : 'neu'}
      action={
        <>
          {canAsk && who?.allowed && who.writable && (
            <Button size="small" variant="outlined" component={Link as any} to={market}>
              {t('sad.create')}
            </Button>
          )}
          {s.pull && <Link to={s.pull.url}>{t('sad.seePull', { n: s.pull.number })}</Link>}
        </>
      }
    >
      <div>{t(`sad.noneWhy.${s.kind}`)}</div>
      {s.situation === 'asked' && <div>{t('sad.asked')}</div>}
      {s.situation === 'creating' && <div>{t('sad.creating')}</div>}
      {s.detail && <div>{t('sad.hostSays', { detail: s.detail })}</div>}
      {canAsk && s.keptDisks.map(d => <div key={d.name}>{t('sad.kept', { name: d.name, gb: d.gb })}</div>)}
      {canAsk && !(who?.allowed && who.writable) && <div>{t('sad.askAdmin')}</div>}
    </EmptyState>
  );
};

/** One server: what the host last had of it, or that it is not there. children: the changes of the ones that can be changed. */
export const ServerSection = ({ s, zone, program, who, file, step, children }: { s: AdminServer; zone: string; program: string; who?: Who; file?: ServerFile; step?: ReconcileStep; children?: ReactNode }) => {
  const { t } = useI18n();
  const { server } = s;
  const frame = (body: ReactNode) => (
    <div data-testid={`sad-${s.kind}`}>
      <Section id={`server-${s.kind}`} title={t(`srv.kind.${s.kind}`)} meta={<SituationPill s={s} />}>
        {body}
      </Section>
    </div>
  );
  if (!server) return frame(s.situation === 'unknown' ? <Typography color="text.secondary">{t('sad.st.unknown')}</Typography> : <Missing s={s} zone={zone} program={program} who={who} />);
  const delivery = s.kind === 'jump' && s.situation !== 'unknown' ? jumpDelivery(file, server, step) : undefined;
  const can = canChange(s, who);
  const items: Array<[ReactNode, ReactNode]> = [
    ...serverIfaces(s.kind).map((i): [ReactNode, ReactNode] => [`${t('sad.f.address')} · ${t(`net.role.${i.role}`)}`, <Id key={i.eth}>{server.addresses[i.role as 'admin'] ?? '—'}</Id>]),
    [t('sad.f.names'), server.aliases.length ? <Id key="n">{server.aliases.join(' · ')}</Id> : '—'],
    [t('sad.f.image'), <Id key="i">{server.image ?? '—'}</Id>],
    [t('sad.f.size'), `${server.cpu ?? '—'} vCPU · ${gib(server.memoryMb)}`],
  ];
  if (s.kind === 'jump') {
    const names = server.operators ?? [];
    items.push(
      [
        t('sad.f.operators'),
        names.length ? (
          <Box key="o" component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 0.5 }}>
            {names.map(n => (
              <li key={n}>
                <b style={{ fontWeight: 500 }}>{n}</b> <Id>{server.operatorKeys?.find(k => k.name === n)?.fingerprint || t('sad.noKey')}</Id>
              </li>
            ))}
          </Box>
        ) : (
          '—'
        ),
      ],
      [t('sad.f.networks'), server.adminCidrs?.length ? <Id key="c">{server.adminCidrs.join(' · ')}</Id> : '—'],
      [t('sad.f.key'), server.keyFingerprint ? <Id key="k">{server.keyFingerprint}</Id> : '—'],
    );
    if (s.byHand) items.push([t('sad.f.delivery'), t('sad.byHand')]);
    if (delivery) items.push([t('sad.f.delivery'), <span key="d"><Pill tone={DELIVERY_TONE[delivery]}>{t(`sad.dl.${delivery}`)}</Pill>{delivery === 'failed' && step?.detail ? ` ${t('sad.hostSays', { detail: step.detail })}` : ''}</span>]);
  }
  if (server.checks.length) {
    const tone = (ok: boolean | null): Tone => {
      if (ok === null) return 'neu';
      return ok ? 'pos' : 'neg';
    };
    items.push([
      t('sad.f.checks'),
      <Box key="ch" sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
        {server.checks.map(c => (
          // an old answer is not coloured: nobody knows whether it still holds
          <Pill key={c.id} tone={s.situation === 'unknown' || s.situation === 'off' || s.situation === 'changing' ? 'neu' : tone(c.ok)}>
            {c.label}
            {c.ok !== true && ` · ${c.detail || t('srv.check.unknown')}`}
          </Pill>
        ))}
      </Box>,
    ]);
  }
  return frame(
    <Box sx={{ display: 'grid', gap: 2 }}>
      {s.situation === 'off' && <Typography>{t('sad.off')}</Typography>}
      {s.situation === 'changing' && <Typography>{t('sad.changing')}</Typography>}
      <Facts labelWidth={190} items={items} />
      {s.openSteps.length > 0 && (
        <Box>
          <Typography sx={{ fontWeight: 500 }}>{t('sad.steps')}</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {s.openSteps.map(x => (
              <li key={x.key}>{t(x.key, { zone, program, address: server.addresses.public ?? '—' })}</li>
            ))}
          </Box>
        </Box>
      )}
      {s.kind === 'core' && <Typography color="text.secondary">{t('sad.stateOnly')}</Typography>}
      {(s.kind === 'jump' || (s.kind === 'backup' && server.config)) && (can === 'here-not' || can === 'not-you') && <Typography color="text.secondary">{t(`sad.can.${can}`)}</Typography>}
      {(s.kind === 'backup' || s.kind === 'core' || (s.kind === 'jump' && can === 'yes')) && children}
    </Box>,
  );
};
