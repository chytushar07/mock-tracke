// Self-update for unpacked installs (SPEC §8.2).
// The laptop's updater (extension/updater/update.ps1) copies a new release into this folder,
// manifest.json last. Chrome keeps running the old code until the extension reloads, so the
// background compares the manifest on disk with the running version every minute and reloads
// once the same newer version has been seen on two checks in a row (the copy has finished).

export function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

// state: { seen: string|null } kept by the caller. Returns { ready, disk, state }.
export async function checkDisk({ fetchManifest, running, state }) {
  let disk = null;
  try { disk = (await fetchManifest())?.version || null; } catch { disk = null; }
  if (!disk || !newer(disk, running)) return { ready: false, disk, state: { seen: null } };
  if (state?.seen === disk) return { ready: true, disk, state: { seen: disk } };
  return { ready: false, disk, state: { seen: disk } };
}
