import { Progress } from '@backstage/core-components';
import { useApi } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ChangeEvent, useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { blankLink, BLANK_SPACES, IDE_SERVICE, ideApps, ideBase, ideLink, type IdeApp, spacesLink } from '../ide';
import { useRq } from '../theme/consoleTheme';
import { useGithub } from './EntityBuild';
import { Card } from './NamespaceSections';
import { EmptyState, Id, Pill, TitleRow } from './ui';

/** The applications shown at first: each one asks GitHub for its devfile. */
const SHOWN = 10;
const WINDOW = { target: '_blank', rel: 'noopener noreferrer' };

/** An application: its branch, chosen here, and the button that opens it. Its branches are read when they are asked for. */
const AppRow = ({ app, base }: { app: IdeApp; base: string }) => {
  const { t } = useI18n();
  const rq = useRq();
  const [asked, setAsked] = useState(false);
  const [branch, setBranch] = useState('');
  const branches = useGithub<Array<{ name: string }>>(asked ? `/repos/${app.slug}/branches?per_page=100` : undefined);
  const devfile = useGithub<unknown>(`/repos/${app.slug}/contents/devfile.yaml${branch ? `?ref=${encodeURIComponent(branch)}` : ''}`);
  const own = !!devfile.data && !devfile.error;
  const basic = !!devfile.error?.endsWith(' 404');

  return (
    <Box component="li" sx={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', alignItems: 'center', py: 1.25, borderTop: `1px solid ${rq.border}` }}>
      <Box sx={{ flex: '1 1 220px', minWidth: 0, display: 'grid', gap: 0.25 }}>
        <Typography component="span" variant="body2" color="text.primary" sx={{ fontWeight: 500, overflowWrap: 'anywhere' }}>
          {app.title}
        </Typography>
        <Id>{app.slug}</Id>
      </Box>
      <Box sx={{ flex: '0 1 130px' }}>
        {own && <Pill tone="pos">{t('ide.tools.own')}</Pill>}
        {basic && <Pill title={t('ide.generic')}>{t('ide.tools.basic')}</Pill>}
      </Box>
      <Box
        component="select"
        aria-label={t('ide.branchOf', { name: app.title })}
        value={branch}
        onFocus={() => setAsked(true)}
        onPointerEnter={() => setAsked(true)}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => setBranch(e.target.value)}
        sx={{ font: 'inherit', typography: 'body2', color: 'text.primary', bgcolor: rq.sheet, border: `1px solid ${rq.border}`, borderRadius: '8px', px: 1, height: 36, width: 200, maxWidth: '100%' }}
      >
        <option value="">{t('ide.branch.default')}</option>
        {(branches.data ?? []).map(b => (
          <option key={b.name} value={b.name}>
            {b.name}
          </option>
        ))}
      </Box>
      <Button variant="outlined" href={ideLink(base, app.slug, branch || undefined)} {...WINDOW} aria-label={`${t('ide.open')}: ${app.title}`} title={t('ide.newWindow')}>
        {t('ide.open')}
      </Button>
      {branches.error && (
        <Typography role="status" variant="caption" color="text.secondary" sx={{ flexBasis: '100%' }}>
          {t('ide.noBranches')}
        </Typography>
      )}
    </Box>
  );
};

const Applications = ({ apps, base }: { apps: IdeApp[]; base: string }) => {
  const { t } = useI18n();
  const rq = useRq();
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const wanted = text.trim().toLowerCase();
  const found = apps.filter(a => `${a.title} ${a.slug}`.toLowerCase().includes(wanted));
  const shown = all ? found : found.slice(0, SHOWN);

  if (!apps.length) return <EmptyState title={t('ide.apps.none')} />;
  return (
    <>
      <Box
        component="input"
        type="search"
        aria-label={t('ide.search')}
        placeholder={t('ide.search.hint')}
        value={text}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.target.value)}
        sx={{ font: 'inherit', color: 'text.primary', bgcolor: rq.sheet, border: `1px solid ${rq.border}`, borderRadius: '8px', px: 1.25, height: 36, width: 360, maxWidth: '100%' }}
      />
      {found.length === 0 && <EmptyState title={t('ide.apps.notFound')} />}
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {shown.map(a => (
          <AppRow key={a.slug} app={a} base={base} />
        ))}
      </Box>
      {found.length > shown.length && (
        <Button variant="text" onClick={() => setAll(true)} sx={{ justifySelf: 'start' }}>
          {t('ide.apps.all', { n: found.length })}
        </Button>
      )}
    </>
  );
};

/** Portal › Development › IDE: a blank space with the tools of a language, or the code of an application. */
export const IdePage = () => {
  const { t } = useI18n();
  const rq = useRq();
  const catalog = useApi(catalogApiRef);
  const [state, setState] = useState<{ loading: boolean; base?: string; apps: IdeApp[]; error?: string }>({ loading: true, apps: [] });
  useEffect(() => {
    let alive = true;
    catalog.getEntities({ filter: { kind: 'component' }, fields: ['kind', 'metadata', 'spec'] }).then(
      ({ items }) => alive && setState({ loading: false, base: ideBase(items.filter(e => e.metadata.name === IDE_SERVICE), 'default'), apps: ideApps(items) }),
      e => alive && setState({ loading: false, apps: [], error: (e as Error).message }),
    );
    return () => {
      alive = false;
    };
  }, [catalog]);
  const { base, apps } = state;
  const spaces = useMemo(
    () => base && (
      <Button variant="outlined" href={spacesLink(base)} {...WINDOW} title={t('ide.newWindow')}>
        {t('ide.mine')}
      </Button>
    ),
    [base, t],
  );

  return (
    <>
      <TitleRow crumbs={[[t('nav.portal'), '/console'], [t('nav.development')], [t('nav.ide')]]} title={t('nav.ide')} sub={t('ide.page.sub')} actions={spaces} />
      {state.loading && <Progress />}
      {state.error && <EmptyState tone="neg" title={t('ide.error')}>{state.error}</EmptyState>}
      {!state.loading && !state.error && !base && <EmptyState title={t('ide.none')}>{t('ide.none.text')}</EmptyState>}
      {base && (
        <Box sx={{ display: 'grid', gap: 3 }}>
          <Card title={t('ide.blank')} sub={t('ide.blank.sub')}>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
              {BLANK_SPACES.map(k => (
                <Box key={k} sx={{ border: `1px solid ${rq.border}`, borderRadius: '8px', p: 1.75, display: 'grid', gap: 1, gridTemplateRows: 'auto 1fr auto' }}>
                  <Typography component="h3" variant="h6">
                    {t(`ide.blank.${k}`)}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t(`ide.blank.${k}.has`)}
                  </Typography>
                  <Button variant="contained" disableElevation href={blankLink(base, k)} {...WINDOW} aria-label={`${t('ide.blank.open')}: ${t(`ide.blank.${k}`)}`} title={t('ide.newWindow')} sx={{ justifySelf: 'start' }}>
                    {t('ide.blank.open')}
                  </Button>
                </Box>
              ))}
            </Box>
          </Card>
          <Card title={t('ide.apps')} sub={t('ide.apps.sub')}>
            <Applications apps={apps} base={base} />
          </Card>
          <Card title={t('ide.before')}>
            <Box component="ul" sx={{ m: 0, pl: 2.5, typography: 'body2', color: 'text.secondary', display: 'grid', gap: 0.5 }}>
              {['ide.who', 'ide.github', 'ide.backup', 'ide.limits'].map(k => (
                <li key={k}>{t(k)}</li>
              ))}
            </Box>
          </Card>
        </Box>
      )}
    </>
  );
};
