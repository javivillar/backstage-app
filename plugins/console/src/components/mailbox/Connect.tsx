import { Link } from '@backstage/core-components';
import { COLLECTOR } from '@internal/backstage-plugin-mailbox-common';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../../i18n';
import { isProgramme } from '../../mailboxForms';
import { useRq } from '../../theme/consoleTheme';
import { Id, Pill, Section } from '../ui';
import { useFocusHere } from './formParts';

/** A command to run on a machine, with a button that copies it. */
const Command = ({ text }: { text: string }) => {
  const { t } = useI18n();
  const rq = useRq();
  const [done, setDone] = useState<{ text: string; ok: boolean }>();
  const result = done?.text === text ? done : undefined;
  const copy = async () => {
    try {
      // without https a browser has no clipboard at all
      await navigator.clipboard.writeText(text);
      setDone({ text, ok: true });
    } catch {
      setDone({ text, ok: false });
    }
  };
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.5 }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', bgcolor: rq.raised, border: `1px solid ${rq.border}`, borderRadius: '8px', pl: 1.5, pr: 0.5, py: 0.5 }}>
        <Box component="pre" sx={{ m: 0, flex: '1 1 auto', minWidth: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><Id>{text}</Id></Box>
        <Button size="small" onClick={copy} aria-label={t('mbf.s.copyWhat', { what: text })}>
          {t('mbf.s.copy')}
        </Button>
      </Box>
      <Typography variant="caption" role="status" color={result?.ok === false ? 'error' : 'text.secondary'}>
        {result && t(result.ok ? 'mbf.s.copied' : 'mbf.s.copyFailed')}
        {!result && text.includes('<') && t('mbf.s.fill')}
      </Typography>
    </Box>
  );
};

export type ConnectStep = 'space' | 'gateway' | 'backup' | 'file' | 'keycloak';
type Props = {
  zone: string; program: string;
  /** allowed && writable of the backend */
  writable: boolean;
  /** the programme to start with, and those that have space in the mailbox (merged) */
  programme?: string; programmes?: string[];
  /** the IPv4 address of the M2M gateway and its page in the console; the command says <gateway> when it is not known */
  gatewayAddress?: string; gatewayTo?: string;
  /** what is known to be done for a programme; what is not known is not said */
  done?: (programme: string) => Partial<Record<ConnectStep, boolean>>;
  /** it is a part of the page, and was not opened: it does not take the focus */
  inPage?: boolean;
  /** open the form of the space, with the name that was typed */
  onSpace: (programme?: string) => void;
  /** open the form of the archive of the programme */
  onStart: (programme: string) => void;
};

/** How a programme starts to use the mailbox: five steps, some in the console and some by hand. */
export const Connect = ({ zone, program, writable, programme = '', programmes = [], gatewayAddress, gatewayTo, done, inPage, onSpace, onStart }: Props) => {
  const { t } = useI18n();
  const rq = useRq();
  const here = useFocusHere(!inPage);
  const [typed, setTyped] = useState(programme);
  const name = typed.trim();
  const good = isProgramme(name);
  // only a name goes into a command
  const shown = good ? name : '<programme>';
  const id = `${zone}/${program}`;
  const known = good && done ? done(name) : {};
  const space = programmes.includes(name);
  const steps: Array<{ step: ConnectStep; does?: ReactNode; more?: string[]; after?: string[] }> = [
    { step: 'space', does: writable && <Button id="mbf-connect-space" variant="outlined" size="small" onClick={() => onSpace(good ? name : undefined)}>{t('mbf.s.spaceGo')}</Button> },
    { step: 'gateway', does: gatewayTo && <Link to={gatewayTo}>{t('mbf.s.gatewayGo')}</Link> },
    { step: 'backup', more: [t('mbf.s.backupHost', { id })], after: [t('mbf.s.backupKey'), t('mbf.s.backupDays')], does: <Command text={`sudo refresquito-backup mailbox setup ${shown} --host ${gatewayAddress ?? '<gateway>'} --user ${shown}.${COLLECTOR}`} /> },
    { step: 'file', more: good && !space ? [t('mbf.s.fileFirst')] : [], does: writable && <Button id="mbf-connect-start" variant="outlined" size="small" disabled={!space} onClick={() => onStart(name)}>{t('mbf.s.fileGo')}</Button> },
    { step: 'keycloak', more: [t('mbf.s.keycloakNeeds')], after: [t('mbf.s.keycloakAfter')], does: <Command text={`sudo ./configuration.py mailbox-keycloak ${zone} ${shown} > ~/mailbox-${shown}.txt`} /> },
  ];
  return (
    <Box ref={here} tabIndex={-1} role="region" aria-label={t('mbf.s.title')} sx={{ outline: 'none', minWidth: 0 }}>
      <Section title={t('mbf.s.title')}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
          <Typography color="text.secondary">{t('mbf.s.sub', { zone })}</Typography>
          <TextField size="small" label={t('mbf.s.programme')} value={typed} onChange={e => setTyped(e.target.value)} error={!!name && !good} helperText={t(name && !good ? 'mbf.s.badName' : 'mbf.s.programmeHelp')} inputProps={{ autoComplete: 'off', autoCapitalize: 'none', spellCheck: false }} sx={{ maxWidth: 360 }} />
          <div>
            <Typography component="h3" id="mbf-before" sx={{ fontSize: 14, fontWeight: 600 }}>{t('mbf.s.before')}</Typography>
            <Box component="ul" aria-labelledby="mbf-before" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
              <li>{t('mbf.s.beforeServers')}</li>
              <li>{t('mbf.s.beforeKeys')}</li>
            </Box>
          </div>
          <Box component="ol" aria-label={t('mbf.s.steps')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {steps.map(({ step, does, more = [], after = [] }, i) => (
              <Box component="li" key={step} sx={{ display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr)', gap: 1.75, py: 1.75, borderTop: i ? `1px solid ${rq.rule}` : 0 }}>
                <Box aria-hidden sx={{ width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: rq.info.bg, color: rq.info.fg, fontWeight: 600 }}>{i + 1}</Box>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 0.75 }}>
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Typography component="h3" sx={{ fontSize: 14, fontWeight: 600 }}>{t(`mbf.s.${step}`)}</Typography>
                    {known[step] && <Pill tone="pos">{t('mbf.s.done')}</Pill>}
                  </Box>
                  <Typography>{t(`mbf.s.${step}Why`, { id })}</Typography>
                  {more.map(x => <Typography key={x} color="text.secondary">{x}</Typography>)}
                  {does && <Box>{does}</Box>}
                  {after.map(x => <Typography key={x}>{x}</Typography>)}
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
      </Section>
    </Box>
  );
};
