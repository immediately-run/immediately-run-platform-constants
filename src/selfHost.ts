// Self-hosted modules (SDK_PACKAGING_SPEC §5/§11, PRETRANSPILED_ARTIFACTS_SPEC §4.5).
//
// The sandbox fetches these from their release CI's own origin, and since R3-1439 the
// cache-zip emitter fetches the same bytes so the zip can carry them. Two readers of one
// origin is why the map lives here and not in either repo (R3-1439; it moved from the
// sandbox's `src/bundler/moduleOrigins.ts`).

/**
 * Self-hosted, versioned builds published by a module's own release CI, keyed by module
 * name (`SDK_PACKAGING_SPEC §5/§11`, Option A). Each `<base>/v/<version>/` path encodes
 * the exact version, so its responses are immutable.
 */
export const SELF_HOST_BASES: Readonly<Record<string, string>> = Object.freeze({
  "@immediately-run/sdk": "https://immediately-run.github.io/immediately-run-sdk",
});

/** The versioned directory of one self-hosted module version: `<base>/v/<version>`. */
export function selfHostVersionUrl(moduleName: string, version: string): string {
  // An own-key test: a plain lookup would hand back Object.prototype members for names
  // such as "constructor", and the error would be a TypeError instead of this one.
  if (!Object.prototype.hasOwnProperty.call(SELF_HOST_BASES, moduleName)) {
    throw new Error(`${moduleName} is not a self-hosted module`);
  }
  return `${SELF_HOST_BASES[moduleName].replace(/\/$/, "")}/v/${version}`;
}
