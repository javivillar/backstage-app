/**
 * The SBOM that Harbor makes of an image (SPDX JSON, by its scanner), read into the same summary as a CycloneDX one.
 * Its licenses are SPDX expressions; NOASSERTION and NONE say nothing and count as no license.
 */
import { type Component, ecosystemOf, type SbomSummary, summarize, summaryOfComponents } from './cyclonedx';

interface RawPackage {
  SPDXID?: string;
  name?: string;
  versionInfo?: string;
  primaryPackagePurpose?: string;
  licenseConcluded?: string;
  licenseDeclared?: string;
  externalRefs?: Array<{ referenceType?: string; referenceLocator?: string }>;
}
interface RawSpdx {
  spdxVersion?: string;
  name?: string;
  creationInfo?: { created?: string; creators?: string[] };
  documentDescribes?: string[];
  packages?: RawPackage[];
  relationships?: Array<{ spdxElementId?: string; relationshipType?: string; relatedSpdxElement?: string }>;
  hasExtractedLicensingInfos?: Array<{ licenseId?: string; name?: string }>;
}

export const isSpdx = (raw: unknown): boolean => String((raw as RawSpdx | undefined)?.spdxVersion ?? '').startsWith('SPDX-');

export function summarizeSpdx(raw: unknown): SbomSummary {
  if (!isSpdx(raw)) throw new Error('Not an SPDX document');
  const doc = raw as RawSpdx;
  const described = new Set([
    ...(doc.documentDescribes ?? []),
    ...(doc.relationships ?? []).filter(r => r.spdxElementId === 'SPDXRef-DOCUMENT' && r.relationshipType === 'DESCRIBES').map(r => r.relatedSpdxElement),
  ]);
  // LicenseRef-<hash>: the text of a license that is not in the SPDX list, with its name when the scanner knows it
  const named = new Map((doc.hasExtractedLicensingInfos ?? []).map(l => [l.licenseId, l.name]));
  const licenseOf = (p: RawPackage) => {
    const found = [p.licenseConcluded, p.licenseDeclared].find(l => l && l !== 'NOASSERTION' && l !== 'NONE');
    return found?.replace(/LicenseRef-[A-Za-z0-9.-]+/g, id => {
      const name = named.get(id);
      return name && name !== 'NOASSERTION' ? name : id;
    });
  };
  const packages = doc.packages ?? [];
  const components: Component[] = packages.flatMap(p => {
    const purl = p.externalRefs?.find(r => r.referenceType === 'purl')?.referenceLocator;
    // not components: the image itself, and the lock files the scanner found (an APPLICATION with no purl)
    if (!p.name || described.has(p.SPDXID ?? '') || (!purl && p.primaryPackagePurpose === 'APPLICATION')) return [];
    const license = licenseOf(p);
    return [{ name: p.name, version: p.versionInfo || undefined, ecosystem: ecosystemOf({ purl, type: p.primaryPackagePurpose?.toLowerCase() }), purl, licenses: license ? [license] : [] }];
  });
  const subject = packages.find(p => described.has(p.SPDXID ?? ''));
  return {
    format: 'SPDX',
    specVersion: doc.spdxVersion?.replace('SPDX-', ''),
    generatedAt: doc.creationInfo?.created,
    generator: doc.creationInfo?.creators?.find(c => c.startsWith('Tool: '))?.slice('Tool: '.length),
    subject: subject?.name ?? doc.name,
    ...summaryOfComponents(components),
  };
}

export const summarizeAny = (raw: unknown): SbomSummary => (isSpdx(raw) ? summarizeSpdx(raw) : summarize(raw));
