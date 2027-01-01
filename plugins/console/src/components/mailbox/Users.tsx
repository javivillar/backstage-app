import Box from '@mui/material/Box';
import { useI18n } from '../../i18n';
import { MONO } from '../../theme/consoleTheme';
import { Table } from '../NetworkPage';
import { EmptyState, Section } from '../ui';
import { KeycloakPill, NoFile, Notice, type ProgrammeProps, useFormat } from './parts';

export const Users = ({ state, p, zone, program, now, actions }: ProgrammeProps) => {
  const { t, lang } = useI18n();
  const f = useFormat();
  if (p.git !== 'ok') return <NoFile p={p} />;
  const out = p.users.filter(u => u.keycloak && u.keycloak !== 'ok');
  const last = (x: number | 'never' | undefined) => (x === 'never' ? t('mbx.u.never') : f.known(x, at => f.ago(at, now)));
  const head = ['user', 'keycloak', 'channels', 'last', 'keys', ...(actions ? ['actions'] : [])].map(k => t(`mbx.u.${k}`));
  return (
    <>
      {out.length > 0 && (
        <Notice tone="warn" title={t(out.length === 1 ? 'mbx.u.cannot1' : 'mbx.u.cannot', { names: new Intl.ListFormat(lang).format(out.map(u => u.name)) })}>
          <span>{t(out.length === 1 ? 'mbx.u.cannotWhy1' : 'mbx.u.cannotWhy', { p: p.name, id: `${zone}/${p.name}`, group: state.name ? `sftp-${zone}-${program}-${state.name}` : `sftp-${zone}-${program}-…` })}</span>
        </Notice>
      )}
      <Section title={f.many('mbx.u.count', p.users.length)} meta={p.users.length > 0 && t('mbx.u.meta')} flush>
        {p.users.length === 0 ? (
          <EmptyState title={t('mbx.u.none', { p: p.name })} />
        ) : (
          <Table
            head={head}
            rows={p.users.map(u => [
              // narrow on a phone, so that the state beside it is in sight
              <Box sx={{ minWidth: 110, maxWidth: { xs: 150, md: 'none' }, overflowWrap: 'anywhere' }}>
                <b>{u.name}</b>
                <Box sx={{ fontFamily: MONO, fontSize: 12, color: 'text.secondary' }}>{`${p.name}.${u.name}`}</Box>
              </Box>,
              <KeycloakPill now={u.keycloak} before={u.before} />,
              u.channels.length ? (
                <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                  {u.channels.map(c => (
                    <li key={c.name}>
                      {c.name}{' '}
                      <Box component="span" sx={{ color: 'text.secondary' }}>
                        ({t(`mbx.can.${c.can}`)})
                      </Box>
                    </li>
                  ))}
                </Box>
              ) : (
                t('mbx.u.noChannel')
              ),
              last(u.lastLogin),
              u.keys,
              ...(actions ? [actions({ at: 'user', programme: p.name, user: u.name })] : []),
            ])}
          />
        )}
      </Section>
    </>
  );
};
