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
  const head = ['user', 'login', 'keys', 'channels', 'keycloak', 'last', ...(actions ? ['actions'] : [])].map(k => t(`mbx.u.${k}`));
  return (
    <>
      {out.length > 0 && (
        <Notice tone="warn" title={t('mbx.u.cannot', { names: new Intl.ListFormat(lang).format(out.map(u => u.name)) })}>
          <span>{t('mbx.u.cannotWhy', { p: p.name, id: `${zone}/${p.name}`, group: state.name ? `sftp-${zone}-${program}-${state.name}` : `sftp-${zone}-${program}-…` })}</span>
        </Notice>
      )}
      <Section title={p.users.length === 1 ? t('mbx.u.count1') : t('mbx.u.count', { n: p.users.length })} flush>
        {p.users.length === 0 ? (
          <EmptyState title={t('mbx.u.none', { p: p.name })} />
        ) : (
          <Table
            head={head}
            rows={p.users.map(u => [
              <Box component="b" sx={{ overflowWrap: 'break-word' }}>{u.name}</Box>,
              <Box component="span" sx={{ fontFamily: MONO, fontSize: 13, overflowWrap: 'break-word' }}>{`${p.name}.${u.name}`}</Box>,
              u.keys,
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
              <KeycloakPill now={u.keycloak} before={u.before} />,
              last(u.lastLogin),
              ...(actions ? [actions({ at: 'user', programme: p.name, user: u.name })] : []),
            ])}
          />
        )}
      </Section>
    </>
  );
};
