import { stringifyEntityRef } from '@backstage/catalog-model';
import { Progress } from '@backstage/core-components';
import { useEntity } from '@backstage/plugin-catalog-react';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { isManagedNamespace, type SbomSource, sbomSources } from '../annotations';
import { useRunningImages } from '../api';

/**
 * What the SBOM tab shows: the images and releases the catalog says or, for a managed namespace, the images it runs
 * now, which only its namespace knows.
 */
export const WithSources = ({ children }: { children: (sources: SbomSource[]) => ReactNode }) => {
  const { entity } = useEntity();
  const managed = isManagedNamespace(entity);
  const { loading, error, images } = useRunningImages(managed ? stringifyEntityRef(entity) : undefined);
  if (!managed) return <>{children(sbomSources(entity))}</>;
  if (loading) return <Progress />;
  if (error) return <Typography color="error">The images of its namespace could not be read: {error}</Typography>;
  if (!images.length) return <Typography color="text.secondary">Nothing is deployed in its namespace yet, so there is no image to show.</Typography>;
  return <>{children(images.map(ref => ({ kind: 'image', ref })))}</>;
};
