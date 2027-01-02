import { Link, Progress } from '@backstage/core-components';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Typography from '@mui/material/Typography';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { type Detections, type Gateway, GATEWAYS, type GatewaysAnswer, gatewayState, partId, partsOf, syncOf } from '../../gateways';
import { useI18n } from '../../i18n';
import { useClusterGet } from '../../namespace';
import { PendingChanges } from '../PendingChanges';
import { EmptyState, Pill, Section, TitleRow } from '../ui';
import { CertificatesTab } from './certificates';
import { ClientFormPage, ClientsTab } from './clients';
import { BlockFormPage, ExceptionFormPage, PolicyFormPage, RouteFormPage, SourceFormPage } from './forms';
import { Banner, Choice, editText, partText, SyncFlow, weakText } from './parts';
import { PluginFormPage, PluginsTab } from './plugins';
import { ReviewPage } from './ReviewPage';
import { AccessTab, CorazaTab, FileTab, HistoryTab, RoutesTab } from './tabs';
import { type Doing, type Gw, type Sent, TABS, useGateway, useGateways } from './useGateway';

/** The edits that wait to be asked for, all in one pull request. */
const Draft = ({ gw }: { gw: Gw }) => {
  const { t } = useI18n();
  if (!gw.edits.length || !gw.can) return null;
  const weak = gw.verdict.answer?.weak ?? [];
  return (
    <Section
      title={`${t('gw.draft')} (${gw.edits.length})`}
      action={
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button size="small" onClick={gw.discard}>{t('gw.draft.discard')}</Button>
          <Button size="small" variant="contained" onClick={() => gw.go({ do: 'review' })}>{t('gw.draft.review')}</Button>
        </Box>
      }
    >
      <Box component="ul" aria-label={t('gw.draft')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {gw.edits.map((e, i) => {
          const what = editText(gw.g, e, t);
          return (
            <Box component="li" key={i} sx={{ display: 'flex', gap: 1, justifyContent: 'space-between', alignItems: 'center' }}>
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {what}
                {gw.old.includes(e) && <Typography variant="caption" color="error" component="div">{t(gw.lost.includes(e) ? 'gw.draft.lost' : 'gw.draft.outdated')}</Typography>}
              </Box>
              <Button size="small" aria-label={t('gw.draft.undoThis', { what })} onClick={() => gw.undo(i)}>{t('gw.draft.undo')}</Button>
            </Box>
          );
        })}
      </Box>
      {weak.length > 0 && (
        <Box sx={{ mt: 1, overflowWrap: 'anywhere' }}>
          <Pill tone="warn">{t('gw.weak')}</Pill> {weak.map(w => weakText(gw.g, w, t)).join(', ')}
        </Box>
      )}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0 }}>{t('gw.draft.why')}</Typography>
    </Section>
  );
};

/** What came of asking: the pull request, and the one of each login. */
const SentNote = ({ sent }: { sent: Sent }) => {
  const { t } = useI18n();
  return (
    <Banner>
      <Box role="status">
        <Link to={sent.pull.url}>{t('gw.v.sent', { n: sent.pull.number })}</Link>
        {sent.logins.map(l => (
          <div key={l.app}>
            {l.pull && <Link to={l.pull.url}>{t('gw.v.loginSent', { app: l.app, n: l.pull.number })}</Link>}
            {!l.pull && t(l.why === 'already' ? 'gw.v.loginAlready' : 'gw.v.loginManual', { app: l.app })}
          </div>
        ))}
      </Box>
    </Banner>
  );
};

const FORMS: Record<Exclude<Doing, 'review'>, (p: { gw: Gw }) => JSX.Element> = { route: RouteFormPage, source: SourceFormPage, waf: PolicyFormPage, exception: ExceptionFormPage, block: BlockFormPage, client: ClientFormPage, plugin: PluginFormPage };

const Tabbed = ({ gw, day }: { gw: Gw; day?: Detections }) => {
  switch (gw.tab) {
    case 'access':
      return <AccessTab gw={gw} />;
    case 'coraza':
      return <CorazaTab gw={gw} day={day} />;
    case 'clients':
      return <ClientsTab gw={gw} />;
    case 'plugins':
      return <PluginsTab gw={gw} />;
    case 'certificates':
      return <CertificatesTab gw={gw} />;
    case 'file':
      return <FileTab gw={gw} />;
    case 'history':
      return <HistoryTab gw={gw} />;
    default:
      return <RoutesTab gw={gw} day={day} />;
  }
};

const GatewayBody = ({ g, answer, reload }: { g: Gateway; answer: GatewaysAnswer; reload: () => void }) => {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const gw = useGateway(g, answer);
  const [sent, setSent] = useState<Sent>();
  const { data: day } = useClusterGet<Detections>(`/infra/gateways/${encodeURIComponent(g.id)}/detections?days=1`, 300_000);
  const s = syncOf(g, answer);
  const state = gatewayState(g, s);
  const at = `${gw.doing} ${gw.of} ${gw.id} ${gw.rule} ${gw.target}`;
  const body = useRef<HTMLDivElement>(null);
  const was = useRef(at);
  useEffect(() => {
    if (was.current === at) return;
    was.current = at;
    if (gw.doing) window.scrollTo?.(0, 0);
    // the button that brought here is gone: the keyboard goes on from what is shown now
    body.current?.focus({ preventScroll: true });
  }, [at, gw.doing]);
  const names = new Intl.ListFormat(lang).format(g.programmes.length ? g.programmes.map(p => partId(g, p.name)) : [partId(g, g.program)]);
  const doing = gw.can ? gw.doing : undefined;
  const Form = doing && doing !== 'review' ? FORMS[doing] : undefined;
  const crumbs: Array<[string, string?]> = [[t('nav.platform'), '/console/infrastructure/platform'], [t('nav.interconnection'), '/console/infrastructure/interconnection'], [t('nav.gateways'), GATEWAYS], [partId(g, g.program)]];
  return (
    <>
      <TitleRow
        crumbs={crumbs}
        title={partId(g, g.program)}
        pills={<><Pill plain tone="info">{g.traffic.toUpperCase()}</Pill><Pill tone={state.tone}>{t(state.key)}</Pill></>}
        sub={t(`gw.sub.${g.traffic}`, { names })}
        actions={<Choice label={t('nav.gateways')} value={g.traffic} onPick={v => navigate(`${GATEWAYS}/${g.zone}-${g.program}-${v}`)} options={[['u2m', <span key="u"><b>U2M</b> {t('gw.people')}</span>], ['m2m', <span key="m"><b>M2M</b> {t('gw.machines')}</span>]]} />}
      />
      <Box ref={body} tabIndex={-1} sx={{ outline: 'none' }}>
        {sent && <SentNote sent={sent} />}
        {Form && <Form key={at} gw={gw} />}
        {doing === 'review' && (
          <ReviewPage
            gw={gw}
            onSent={x => {
              setSent(x);
              gw.discard();
              gw.go({});
              reload();
            }}
          />
        )}
        {!doing && (
          <>
            <SyncFlow g={g} s={s} />
            {!g.vms.length && <Banner>{t('gw.noServer')}</Banner>}
            {s.refused.map(r => (
              <Banner key={r.part} tone="neg" alert>
                <b>{t('gw.refused', { part: partText(g, r.part, t) })}</b>
                <Box component="ul" lang="en" sx={{ my: 0.5, pl: 2.5 }}>{r.problems.map(p => <li key={p}>{p}</li>)}</Box>
                {t('gw.refusedWhy')}
              </Banner>
            ))}
            {gw.broken.map(part => (
              <Banner key={part} tone="neg" alert>
                <b>{t('gw.broken', { part: partText(g, part, t) })}</b> {t('gw.brokenWhy')}
              </Banner>
            ))}
            {!gw.can && <Banner>{t(answer.allowed ? 'gw.portalReadOnly' : 'gw.readOnly')}</Banner>}
            <Draft gw={gw} />
            <PendingChanges plugin="cluster" path="/pulls?repo=infra" match={`console/gateway-${g.id}-`} refresh={sent?.pull.number} applies={t('gw.applies')} always={gw.can} onCancelled={reload} />
            {g.traffic === 'u2m' && <PendingChanges plugin="cluster" path="/pulls?repo=logins" refresh={sent?.pull.number} applies={t('gw.loginApplies')} />}
            <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', my: 2 }}>
              <Tabs value={gw.tab} onChange={(_, tab) => gw.go({ tab })} variant="scrollable" scrollButtons="auto" aria-label={t('gw.sections')} sx={{ minWidth: 0 }}>
                {TABS.map(x => <Tab key={x} value={x} label={t(`gw.tab.${x}`)} />)}
              </Tabs>
              {gw.tab !== 'history' && <Choice label={t('gw.programme')} value={gw.part} onPick={part => gw.go({ part })} options={[['all', t('gw.all')], ...partsOf(g).map((p): [string, string] => [p, p === 'zone' ? t('gw.zone') : p])]} />}
            </Box>
            <Tabbed gw={gw} day={day} />
          </>
        )}
      </Box>
    </>
  );
};

/** Platform › Gateways › one gateway: its routes, who enters, Coraza, its file and its versions, changed by pull request. */
export const GatewayPage = () => {
  const { t } = useI18n();
  const { id = '' } = useParams();
  const { data, error, loading, reload } = useGateways();
  const g = data?.gateways.find(x => x.id === id);
  return (
    <Box sx={{ maxWidth: 1240, minWidth: 0 }}>
      {loading && !data && <Progress />}
      {error && <Banner tone="neg" alert>{t('gw.unread')}: {error}</Banner>}
      {data && !g && (
        <Section>
          <EmptyState title={t('gw.notFound')} action={<Button variant="outlined" component={Link as any} to={GATEWAYS}>{t('nav.gateways')}</Button>} />
        </Section>
      )}
      {/* another gateway has its own change in preparation */}
      {data && g && <GatewayBody key={g.id} g={g} answer={data} reload={reload} />}
    </Box>
  );
};
