import Typography from '@mui/material/Typography';
import { hostsOf, partId, routesOf, syncOf } from '../../gateways';
import { useI18n } from '../../i18n';
import { Table } from '../NetworkPage';
import { Facts, Id, Pill, Section } from '../ui';
import type { Gw } from './useGateway';

/** The certificate of the gateway, to look at: it asks for it and renews it by itself. */
export const CertificatesTab = ({ gw }: { gw: Gw }) => {
  const { t } = useI18n();
  const { applied } = syncOf(gw.g, gw.answer);
  const live = new Set(routesOf(gw.live, Object.keys(gw.live)).flatMap(r => hostsOf(r.route)));
  const rows = routesOf(gw.next, gw.parts).flatMap(r => hostsOf(r.route).map(host => ({ r, host })));
  const covered = (part: string, host: string) => {
    // a file that the host refused, or has not taken yet, is not in the gateway whatever the rest says
    const file = gw.g.state?.parts[part];
    const waits = applied !== 'unknown' && !!gw.g.parts[part] && (!file || file.git !== file.published || file.problems.length > 0);
    if (!live.has(host) || applied === 'wait' || waits) return <Pill tone="info">{t('gw.ct.wait')}</Pill>;
    return applied === 'ok' ? <Pill tone="pos">{t('gw.ct.yes')}</Pill> : <Pill tone="warn">{t('gw.ct.unknown')}</Pill>;
  };
  return (
    <>
      <Section title={t('gw.ct.title')}>
        <Facts items={[[t('gw.ct.renewal'), t('gw.ct.renewalWhat')], [t('gw.ct.until'), t('gw.ct.untilUnknown')]]} />
      </Section>
      <Section title={t('gw.ct.names')}>
        {!rows.length && <Typography color="text.secondary">{t('gw.c.noRoutes')}</Typography>}
        {rows.length > 0 && (
          <Table
            head={[t('gw.r.address'), t('gw.r.route'), t('gw.programme'), t('gw.ct.in')]}
            rows={rows.map(({ r, host }) => [<Id key="h">{host}</Id>, r.route.id, r.part === 'zone' ? t('gw.zone') : partId(gw.g, r.part), <span key="c">{covered(r.part, host)}</span>])}
          />
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, mb: 0 }}>{t('gw.ct.noUpload')}</Typography>
      </Section>
    </>
  );
};
