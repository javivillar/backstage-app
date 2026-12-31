import Alert from '@mui/material/Alert';
import Typography from '@mui/material/Typography';
import { useI18n } from '../../i18n';
import type { Form, RepositoryCheck, Stage } from '../../paas';

/** What the repository has for the stages of the form. It informs or warns: the form goes on in any case. */
export const RepositoryNotice = ({ d, loading, check }: { d: Pick<Form, 'path' | 'format' | 'stages'>; loading: boolean; check?: RepositoryCheck }) => {
  const { t } = useI18n();
  const folders = (stages: Stage[]) => stages.map(s => `${d.path.trim().replace(/\/+$/, '')}/${s}`).join(', ');
  if (loading) return <Typography variant="body2" color="text.secondary" role="status">{t('paas.r.looking')}</Typography>;
  if (!check) return null;
  if (!check.checked) return <Alert severity="info" role="status">{t(`paas.r.${check.why}`, { folders: folders(d.stages) })}</Alert>;
  const of = (state: string) => d.stages.filter(s => check.stages[s] === state);
  const missing = of('missing');
  const empty = of('empty');
  if (!missing.length && !empty.length) return <Alert severity="success" role="status">{t('paas.r.ok', { folders: folders(d.stages) })}</Alert>;
  const there = [...of('ok'), ...check.others];
  return (
    <Alert severity="warning" role="status">
      {[
        missing.length ? t('paas.r.missing', { folders: folders(missing) }) : '',
        missing.length && there.length ? t('paas.r.others', { folders: folders(there) }) : '',
        empty.length ? t(`paas.r.empty.${d.format}`, { folders: folders(empty) }) : '',
        t('paas.r.anyway'),
      ].filter(Boolean).join(' ')}
    </Alert>
  );
};
