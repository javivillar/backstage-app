import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { hostsOf, routesOf } from '../../gateways';
import { useI18n } from '../../i18n';
import { isPending, usePulls } from '../../pulls';
import { MONO } from '../../theme/consoleTheme';
import { EmptyState, Section } from '../ui';
import { Banner, type Check, Checks, Diffs, editText, Split, verdictChecks, weakText } from './parts';
import { type Gw, type Sent, useGatewaysApi } from './useGateway';

/** The applications whose login has to admit a new address, of the routes that are still in the change. */
export function loginsOf(gw: Gw): Array<{ app: string; host: string }> {
  const rows = routesOf(gw.next, Object.keys(gw.next));
  const all = gw.edits.flatMap(e => {
    const row = e.k === 'route' && e.login ? rows.find(r => r.part === e.part && r.route.id === e.route.id) : undefined;
    return row && e.k === 'route' ? hostsOf(row.route).map(host => ({ app: e.login!, host })) : [];
  });
  return all.filter((l, i) => all.findIndex(x => x.app === l.app && x.host === l.host) === i);
}

export const ReviewPage = ({ gw, onSent }: { gw: Gw; onSent: (s: Sent) => void }) => {
  const { t } = useI18n();
  const ask = useGatewaysApi();
  const { g, texts, verdict } = gw;
  const { pulls } = usePulls('cluster', '/pulls?repo=infra');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const back = () => gw.go({});
  if (!Object.keys(texts).length) {
    return (
      <Section title={t('gw.v.title')}>
        <EmptyState title={t('gw.v.nothing')} action={<Button variant="outlined" onClick={back}>{t('gw.back')}</Button>} />
      </Section>
    );
  }
  const weak = verdict.answer?.weak ?? [];
  const logins = loginsOf(gw);
  const other = pulls.some(p => p.branch.startsWith(`console/gateway-${g.id}-`) && isPending(p));
  const fine = verdict.state === 'done' && !Object.keys(verdict.answer?.problems ?? {}).length;
  const checks: Check[] = [
    ...verdictChecks(verdict, t),
    ...(gw.old.length ? [[false, t('gw.draft.outdated')] as Check] : []),
    ...(other ? [[null, t('gw.v.other')] as Check] : []),
  ];
  const ready = gw.can && fine && !gw.old.length && why.trim().length > 3 && !busy;
  const send = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onSent(await ask<Sent>('', { id: g.id, files: texts, base: Object.fromEntries(Object.keys(texts).map(p => [p, gw.rev(p)])), why: why.trim(), logins }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Box component="form" noValidate aria-label={t('gw.v.title')} onSubmit={e => { e.preventDefault(); if (ready) send(); }}>
      {weak.length > 0 && (
        <Banner tone="warn">
          <b>{t('gw.v.weak')}</b> {weak.map(w => weakText(g, w, t)).join(', ')}. {t('gw.v.weakWhy')}
        </Banner>
      )}
      <Split
        side={
          <>
            <Section title={t('gw.v.pull')}>
              {verdict.answer?.title && <Typography lang="en" sx={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{verdict.answer.title}</Typography>}
              <Box component="ul" sx={{ pl: 2.5, my: 1 }}>
                {gw.edits.map((e, i) => <li key={i}>{editText(g, e, t)}</li>)}
              </Box>
              <TextField size="small" fullWidth multiline minRows={2} label={t('gw.v.why')} helperText={t('gw.v.whyHint')} value={why} onChange={e => setWhy(e.target.value)} inputProps={{ maxLength: 1000 }} sx={{ my: 1.5 }} />
              <Checks list={checks} />
              {error && <Typography color="error" role="alert" sx={{ mt: 1, overflowWrap: 'anywhere' }}>{error}</Typography>}
              <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
                <Button type="submit" variant="contained" disabled={!ready}>{t(busy ? 'gw.v.opening' : 'gw.v.open')}</Button>
                <Button variant="outlined" disabled={busy} onClick={back}>{t('gw.v.keep')}</Button>
              </Box>
            </Section>
            {logins.length > 0 && (
              <Section title={t('gw.v.login')}>
                <Typography sx={{ mb: 1 }}>{t('gw.v.loginWhy')}</Typography>
                {logins.map(l => (
                  <Box key={`${l.app} ${l.host}`} sx={{ fontFamily: MONO, fontSize: 12, overflowWrap: 'anywhere' }}>{`${l.app}: https://${l.host}/*`}</Box>
                ))}
              </Section>
            )}
          </>
        }
      >
        <Section title={t('gw.v.diff')}>
          <Diffs g={g} before={Object.fromEntries(Object.entries(g.parts).map(([p, x]) => [p, x.text]))} after={texts} />
        </Section>
      </Split>
    </Box>
  );
};
