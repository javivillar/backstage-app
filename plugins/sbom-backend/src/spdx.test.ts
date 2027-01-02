import { findSbom, RegistryClient } from './registry';
import { summarizeAny, summarizeSpdx } from './spdx';

/** An SBOM as Trivy writes it for Harbor: the image, its OS, a lock file and the packages. */
const purl = (p: string) => [{ referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: p }];
const SPDX = {
  spdxVersion: 'SPDX-2.3',
  name: 'harbor.x/app-inventory/web',
  creationInfo: { created: '2026-12-29T09:52:20Z', creators: ['Organization: aquasecurity', 'Tool: trivy-0.68.1'] },
  packages: [
    { SPDXID: 'SPDXRef-ContainerImage-1', name: 'harbor.x/app-inventory/web', primaryPackagePurpose: 'CONTAINER', externalRefs: purl('pkg:oci/web@sha256%3Aab') },
    { SPDXID: 'SPDXRef-OperatingSystem-1', name: 'alpine', versionInfo: '3.23', primaryPackagePurpose: 'OPERATING-SYSTEM' },
    { SPDXID: 'SPDXRef-Application-1', name: 'app/package-lock.json', primaryPackagePurpose: 'APPLICATION' },
    { SPDXID: 'SPDXRef-Package-1', name: 'musl', versionInfo: '1.2.5', licenseConcluded: 'MIT', externalRefs: purl('pkg:apk/alpine/musl@1.2.5'), primaryPackagePurpose: 'LIBRARY' },
    { SPDXID: 'SPDXRef-Package-2', name: 'left-pad', versionInfo: '1.3.0', licenseConcluded: 'NOASSERTION', licenseDeclared: 'WTFPL', externalRefs: purl('pkg:npm/left-pad@1.3.0') },
    { SPDXID: 'SPDXRef-Package-3', name: 'odd', versionInfo: '1', licenseConcluded: 'NOASSERTION', licenseDeclared: 'NONE', externalRefs: purl('pkg:npm/odd@1') },
    { SPDXID: 'SPDXRef-Package-4', name: 'own', versionInfo: '2', licenseConcluded: 'LicenseRef-ab12 AND MIT', externalRefs: purl('pkg:npm/own@2') },
  ],
  relationships: [{ spdxElementId: 'SPDXRef-DOCUMENT', relationshipType: 'DESCRIBES', relatedSpdxElement: 'SPDXRef-ContainerImage-1' }],
  hasExtractedLicensingInfos: [{ licenseId: 'LicenseRef-ab12', name: 'Own licence' }],
};

describe('an SPDX document', () => {
  it('gives the same summary as a CycloneDX one', () => {
    const s = summarizeSpdx(SPDX);
    expect(s).toMatchObject({ format: 'SPDX', specVersion: '2.3', generator: 'trivy-0.68.1', subject: 'harbor.x/app-inventory/web', total: 5, ecosystems: { apk: 1, npm: 3, 'operating-system': 1 } });
    expect(s.components.map(c => [c.name, c.licenses])).toEqual([['musl', ['MIT']], ['left-pad', ['WTFPL']], ['odd', []], ['own', ['Own licence AND MIT']], ['alpine', []]]);
    expect(s.licenses['(none)']).toBe(2);
  });
  it('is told apart from a CycloneDX one', () => {
    expect(summarizeAny({ bomFormat: 'CycloneDX', components: [] }).total).toBe(0);
    expect(() => summarizeAny({ hello: 1 })).toThrow(/CycloneDX/);
  });
});

// the manifest is the real answer of Harbor (2026-12-29): no artifactType, a config of its own, a layer that says tar
const hex = (c: string) => `sha256:${c.repeat(64)}`;
const [IMAGE, SBOM, SIGNATURE, LAYER] = ['a', 'b', 'c', 'd'].map(hex);
const HARBOR = {
  schemaVersion: 2, mediaType: 'application/vnd.oci.image.manifest.v1+json',
  config: { mediaType: 'application/vnd.goharbor.harbor.sbom.v1', size: 273, digest: hex('e') },
  layers: [{ mediaType: 'application/vnd.oci.image.layer.v1.tar', size: 67209, digest: LAYER }],
  annotations: { created: '2026-12-29T09:52:20Z', 'created-by': 'Harbor', 'org.opencontainers.artifact.created': '2026-12-29T09:52:20Z' },
};
function harbor(opts: { said?: string; accessories?: boolean; status?: number; image?: number } = {}) {
  const { said, accessories = true, status = 200, image = 200 } = opts;
  const answer = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });
  const refused = () => new Response('{}', { status, headers: { 'www-authenticate': 'Bearer realm="https://harbor.x/service/token",service="harbor-registry"' } });
  return new RegistryClient(() => undefined, (async (input: string | URL) => {
    if (String(input).startsWith('https://harbor.x/service/token')) return answer({ token: 'T' });
    const path = String(input).replace('https://harbor.x/v2/app-inventory/web', '');
    if (path.startsWith(`/referrers/${IMAGE}`)) {
      // Harbor gives a token to anybody, and refuses with it
      if (status !== 200) return refused();
      const found = [{ digest: SIGNATURE, artifactType: 'application/vnd.dev.cosign.artifact.sig.v1+json' }, { digest: SBOM, ...(said ? { artifactType: said } : {}) }];
      return answer({ manifests: accessories && !path.includes('artifactType') ? found : [] });
    }
    if (path === `/manifests/${SBOM}`) return answer(HARBOR);
    if (path === `/blobs/${LAYER}`) return answer(SPDX);
    if (path === `/manifests/${IMAGE}`) return answer({}, image);
    if (path.startsWith('/manifests/sha256-')) return status === 200 ? answer({}, 404) : refused();
    return answer({}, 500);
  }) as typeof fetch);
}
const REF = `harbor.x/app-inventory/web@${IMAGE}`;

describe('the SBOM that Harbor makes', () => {
  it.each([[undefined], ['application/vnd.goharbor.harbor.sbom.v1']])('is found when the list says its type as %s', async said => {
    const found = await findSbom(harbor({ said }), REF);
    expect(found).toMatchObject({ digest: IMAGE, sbomDigest: SBOM, created: '2026-12-29T09:52:20Z' });
    expect(summarizeAny(found!.bom).total).toBe(5);
  });
  it('is not there', async () => {
    expect(await findSbom(harbor({ accessories: false }), REF)).toBeUndefined();
  });
  it.each([401, 403])('is not called missing when Harbor answers %s: the portal cannot read the project', async status => {
    await expect(findSbom(harbor({ status }), REF)).rejects.toThrow(/credential/);
  });
  it('is not called missing when the image itself is not there', async () => {
    await expect(findSbom(harbor({ accessories: false, image: 404 }), REF)).rejects.toThrow(/is not in harbor.x/);
  });
});
