import { SIGN_IN_LIMITS, type SignInPolicy } from '@internal/backstage-plugin-portal-access-common';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { MAX_CHANGE_REASON } from '../../accessAdmin';
import { useI18n } from '../../i18n';
import { POLICY_FIELDS, policyChanges, policyEffects, policyForm } from '../../keycloakAdmin';

/** The sign-in policy of Keycloak: only what changes is sent, with what it does to people said before. */
export const SignInForm = ({ now, busy, onSend, onCancel }: { now: SignInPolicy; busy: boolean; onSend: (policy: SignInPolicy, reason: string) => void; onCancel: () => void }) => {
  const { t } = useI18n();
  const [form, setForm] = useState(() => policyForm(now));
  const [reason, setReason] = useState('');
  const { changes, wrong } = policyChanges(form, now);
  const changed = POLICY_FIELDS.filter(k => changes[k] !== undefined);
  const ready = changed.length > 0 && !wrong.length && !!reason.trim() && !busy;
  return (
    <Box
      component="form"
      aria-label={t('sad.kc.p.edit')}
      onSubmit={e => {
        e.preventDefault();
        if (ready) onSend(changes, reason.trim());
      }}
      sx={{ display: 'grid', gap: 1.5 }}
    >
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(min(230px, 100%), 1fr))', alignItems: 'start' }}>
        {POLICY_FIELDS.map(k => (
          <TextField
            key={k}
            size="small"
            label={t(`sad.kc.p.${k}`)}
            value={form[k]}
            onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))}
            error={wrong.includes(k)}
            helperText={t('sad.kc.p.range', { low: SIGN_IN_LIMITS[k][0], high: SIGN_IN_LIMITS[k][1] })}
            inputProps={{ inputMode: 'numeric' }}
          />
        ))}
      </Box>
      <Box aria-live="polite">
        <Typography sx={{ fontWeight: 500 }}>{t('sad.form.changes')}</Typography>
        {changed.length ? (
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {changed.map(k => (
              <li key={k}>{t('sad.kc.p.change', { field: t(`sad.kc.p.${k}`), before: now[k] ?? '—', after: changes[k]! })}</li>
            ))}
            {policyEffects(changes, now).map(k => (
              <Box component="li" key={k} sx={{ color: 'text.secondary' }}>
                {t(k)}
              </Box>
            ))}
          </Box>
        ) : (
          <Typography color="text.secondary">{t('sad.form.nothing')}</Typography>
        )}
      </Box>
      <TextField size="small" label={t('sad.kc.reason')} value={reason} onChange={e => setReason(e.target.value)} inputProps={{ maxLength: MAX_CHANGE_REASON }} />
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button type="submit" variant="contained" disabled={!ready}>
          {t('sad.kc.send')}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          {t('sad.kc.cancel')}
        </Button>
      </Box>
    </Box>
  );
};
