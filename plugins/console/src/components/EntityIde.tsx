import { Link, Progress } from '@backstage/core-components';
import { useEntity } from '@backstage/plugin-catalog-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { type ChangeEvent, useState } from 'react';
import { useI18n } from '../i18n';
import { ideLink, useIdeUrl } from '../ide';
import { useRq } from '../theme/consoleTheme';
import { DeployToDev } from './DeployToDev';
import { repoSlug, useGithub } from './EntityBuild';
import { Card } from './NamespaceSections';
import { EmptyState, Id } from './ui';

/** The tab IDE of a business application: a branch of its repository, opened in the IDE service of the program. */
export const EntityIdeContent = () => {
  const { t } = useI18n();
  const rq = useRq();
  const { entity } = useEntity();
  const slug = repoSlug(entity);
  const ide = useIdeUrl(entity);
  const [chosen, setChosen] = useState<string>();
  const repo = useGithub<{ default_branch: string }>(slug && `/repos/${slug}`);
  const branches = useGithub<Array<{ name: string }>>(slug && `/repos/${slug}/branches?per_page=100`);
  const branch = chosen ?? repo.data?.default_branch;
  const devfile = useGithub<unknown>(slug && branch ? `/repos/${slug}/contents/devfile.yaml?ref=${encodeURIComponent(branch)}` : undefined);

  if (ide.loading) return <Progress />;
  if (ide.error) return <EmptyState tone="neg" title={t('ide.error')}>{ide.error}</EmptyState>;
  if (!ide.url || !slug) return <EmptyState title={t('ide.none')}>{t('ide.none.text')}</EmptyState>;

  // the default branch goes first: GitHub gives only a hundred, by name
  const names = [...new Set([repo.data?.default_branch, ...(branches.data ?? []).map(b => b.name)])].filter((n): n is string => !!n);
  const notes = [
    (repo.error || branches.error) && t('ide.noBranches'),
    branch && devfile.error?.endsWith(' 404') && t('ide.generic'),
  ].filter(Boolean);
  // a business application is called as its file of the app-of-apps; only its instances have the annotation
  const app = entity.metadata.annotations?.['refresquito.io/application'] ?? entity.metadata.name;
  return (
    <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
      <Card title={t('ide.title')} sub={t('ide.sub')}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '12px 20px', alignItems: 'flex-end', typography: 'body2', color: 'text.primary' }}>
          <Box>
            <Typography variant="body2" color="text.secondary">
              {t('ide.repository')}
            </Typography>
            <Link to={`https://github.com/${slug}`}>
              <Id>{slug}</Id>
            </Link>
          </Box>
          {branch && (
            <Box component="label" sx={{ display: 'grid', gap: 0.25 }}>
              <Typography component="span" variant="body2" color="text.secondary">
                {t('ide.branch')}
              </Typography>
              <Box
                component="select"
                value={branch}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => setChosen(e.target.value)}
                sx={{ font: 'inherit', color: 'text.primary', bgcolor: rq.sheet, border: `1px solid ${rq.border}`, borderRadius: '8px', px: 1, height: 36, minWidth: 220, maxWidth: '100%' }}
              >
                {names.map(n => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Box>
            </Box>
          )}
          <Button variant="contained" href={ideLink(ide.url, slug, branch)} target="_blank" rel="noopener noreferrer" title={t('ide.newWindow')}>
            {t('ide.open')}
          </Button>
        </Box>
        {notes.map(n => (
          <Typography key={String(n)} role="status" variant="body2" color="text.primary">
            {n}
          </Typography>
        ))}
        <Box component="ul" sx={{ m: 0, pl: 2.5, typography: 'body2', color: 'text.secondary' }}>
          <li>{t('ide.who')}</li>
          <li>{t('ide.github')}</li>
          <li>{t('ide.backup')}</li>
        </Box>
      </Card>
      <DeployToDev app={app} />
    </Box>
  );
};
