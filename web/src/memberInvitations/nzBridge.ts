/** NZ Bridge's own public masterpoint search; the admin looks the person up there and sets the grade. */
const NZ_BRIDGE_LOOKUP_URL = 'https://www.nzbridge.co.nz/online-points.html';

/**
 * The search page, already searched for this NZ Bridge number when the person
 * gave one (Neil, 2026-12-12); otherwise the empty search form.
 */
export function nzBridgeLookupUrl(nzbNumber?: string): string {
  const digits = (nzbNumber ?? '').replace(/\D/g, '');
  if (!digits) return NZ_BRIDGE_LOOKUP_URL;
  return `${NZ_BRIDGE_LOOKUP_URL}?mp_filter_name=&mp_filter_number=${digits}&mp_search=Search`;
}
