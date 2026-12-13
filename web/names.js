// The only file names Mock Tracker creates inside the MockTracker folder (see codec/mtpng.js fileName).
// Paths are relative to the MockTracker folder. Keep in step with apps-script/Code.gs NAME_RULES.
export const NAME_RULES = [
  /^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}_\d{6}_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9]{1,8}( \(\d+\))?\.png$/,
  /^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}_\d{6}_[^/]+\/(Q[A-Za-z0-9.-]{1,6}(-answer)?( \(\d+\))?\.png|Q[A-Za-z0-9.-]{1,6}-answer( \(\d+\))?\.jpg|index\.html|links\.txt)$/,
  /^diagnostics\/\d{4}-\d{2}-\d{2}[^/]*\.json$/,
  /^extra\/[A-Za-z0-9][A-Za-z0-9_.-]{0,59}(\/[A-Za-z0-9][A-Za-z0-9_. ()-]{0,99}){1,3}\.(png|jpg|json|html|txt)$/,
];
// Files Windows/macOS add by themselves: never synced, never complained about.
const SYSTEM = /(^|\/)(desktop\.ini|Thumbs\.db|\.DS_Store|~\$[^/]*|[^/]*\.crdownload|[^/]*\.tmp)$/i;
export const isSystemFile = (p) => SYSTEM.test(p);
export const isTrackerName = (p) => NAME_RULES.some((r) => r.test(p));
/** Splits a folder listing into Mock Tracker files and files that don't belong (shown in a big warning). */
export function checkNames(entries) {
  const ok = [], strangers = [];
  for (const e of entries) { if (isSystemFile(e.path)) continue; (isTrackerName(e.path) ? ok : strangers).push(e); }
  return { ok, strangers };
}
