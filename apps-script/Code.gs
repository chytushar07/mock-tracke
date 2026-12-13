/**
 * Mock Tracker Drive script: saves files into YOUR Google Drive and reads them back, without anyone signing in to Google.
 * Deploy (see apps-script/README.md): Deploy > New deployment > Web app · Execute as: Me · Who has access: Anyone.
 * Every request carries a name + passcode; files live in Drive/MockTracker/<Name>/<path>.
 *
 * Log ("index"): MockTracker/<Name>/index/<YYYY-MM>.json, one per month of recordings, plus index/revs.json
 * ({month: revision}). A device keeps the months it has and asks only for months whose revision changed,
 * and an upload rewrites only its own month, so the log stays fast however long the history gets.
 *
 * Actions: list {known:{month:rev}} · have {files:[{path,sha256}]} · put {files:[{path,sha256,data}]} (≤ ~10 MB)
 *          get {paths} · getState · putState (merged, never overwritten; scores by id, newest edit wins). Nothing can be deleted through it.
 * Same content is never stored twice; a changed file keeps its old copy in _versions/; a file you bin in Drive
 * is remembered as removed and not uploaded again from the laptop.
 * NOTE: name + passcode keep friends' files apart; they are not strong security.
 */
var ROOT = 'MockTracker';
var VERSION = 4;
// SHA-256 of "mocktracker:<name lowercase>:<passcode>", the same as web/profiles.js
var PEOPLE = {
  Siddhi: 'ac102e70607509cec8dcf3f99b304b3f8be96860b087686b7e254d89e82f3685',
  Tushar: '8259578c58cf0703c13e78699937281b98e596c756fa51b7427d45fe4a637976'
};
// The same names Mock Tracker gives its files (codec/mtpng.js fileName); anything else is refused.
var NAME_RULES = [
  /^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}_\d{6}_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9]{1,8}( \(\d+\))?\.png$/,
  /^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}_\d{6}_[^/]+\/(Q[A-Za-z0-9.-]{1,6}(-answer)?( \(\d+\))?\.png|Q[A-Za-z0-9.-]{1,6}-answer( \(\d+\))?\.jpg|index\.html|links\.txt)$/,
  /^diagnostics\/\d{4}-\d{2}-\d{2}[^/]*\.json$/,
  /^extra\/[A-Za-z0-9][A-Za-z0-9_.-]{0,59}(\/[A-Za-z0-9][A-Za-z0-9_. ()-]{0,99}){1,3}\.(png|jpg|json|html|txt)$/
];

function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function sha_(textOrBytes) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, textOrBytes)); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function folder_(parent, name) { var it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function root_() { return folder_(DriveApp.getRootFolder(), ROOT); }
function personFolder_(name) { return folder_(root_(), name); }
function readJson_(folder, name, fallback) {
  var it = folder.getFilesByName(name); if (!it.hasNext()) return { file: null, data: fallback };
  var f = it.next(); try { return { file: f, data: JSON.parse(f.getBlob().getDataAsString()) }; } catch (e) { return { file: f, data: fallback }; }
}
function writeJson_(folder, j, name) { var t = JSON.stringify(j.data); if (j.file) j.file.setContent(t); else j.file = folder.createFile(name, t, 'application/json'); }
function who_(req) {
  var name = String(req.name || '');
  if (!PEOPLE[name] || sha_('mocktracker:' + name.toLowerCase() + ':' + String(req.code || '').trim()) !== PEOPLE[name]) return null;
  return name;
}
// month of a path: "2026/12/..." -> "2026-12"; "diagnostics/2026-12-11_..." -> "2026-12"
function monthOf_(path) { var m = /^(\d{4})\/(\d{2})\//.exec(path) || /^diagnostics\/(\d{4})-(\d{2})/.exec(path); return m ? m[1] + '-' + m[2] : 'other'; }

/** The person's log: months are read only when needed and written once per request. */
function Log_(person) {
  this.person = person; this.dir = folder_(person, 'index'); this.months = {}; this.dirty = {};
  this.revs = readJson_(this.dir, 'revs.json', {});
  this.migrate_();
}
Log_.prototype.month = function (key) {
  if (!this.months[key]) this.months[key] = readJson_(this.dir, key + '.json', { v: 2, files: {}, removed: {} });
  var d = this.months[key].data; d.files = d.files || {}; d.removed = d.removed || {};
  return d;
};
Log_.prototype.entry = function (path) { return this.month(monthOf_(path)).files[path]; };
Log_.prototype.touch = function (path) { this.dirty[monthOf_(path)] = true; };
Log_.prototype.save = function () {
  var keys = Object.keys(this.dirty); if (!keys.length) return;
  for (var i = 0; i < keys.length; i++) { writeJson_(this.dir, this.months[keys[i]], keys[i] + '.json'); this.revs.data[keys[i]] = (this.revs.data[keys[i]] || 0) + 1; }
  writeJson_(this.dir, this.revs, 'revs.json'); this.dirty = {};
};
Log_.prototype.migrate_ = function () { // version 1 kept one big sync-index.json
  var old = readJson_(this.person, 'sync-index.json', null);
  if (!old.file || !old.data || !old.data.files) return;
  var files = old.data.files;
  for (var p in files) { this.month(monthOf_(p)).files[p] = files[p]; this.touch(p); }
  this.save(); old.file.setName('sync-index (moved to index folder).json');
};

/** Files binned in Drive by hand: remembered as removed (each binned file is looked at once). */
function pruneBin_(log) {
  var seenJ = readJson_(root_(), 'bin-seen.json', {}), seen = seenJ.data, added = 0;
  var personId = log.person.getId(), it = DriveApp.searchFiles('trashed = true');
  while (it.hasNext()) {
    var f = it.next(), id = f.getId();
    if (seen[id]) continue; seen[id] = Date.now(); added++;
    var parts = [f.getName()], p = f.getParents(), ok = false;
    for (var depth = 0; depth < 6 && p.hasNext(); depth++) {
      var parent = p.next(); if (parent.getId() === personId) { ok = true; break; }
      parts.unshift(parent.getName()); p = parent.getParents();
    }
    if (!ok) continue;
    var path = parts.join('/'), r = log.entry(path);
    if (r && r.id === id) { var m = log.month(monthOf_(path)); m.removed[path] = r.sha; delete m.files[path]; log.touch(path); }
  }
  if (added) { // forget ids older than 40 days (Drive empties the bin after 30)
    var cut = Date.now() - 40 * 864e5; for (var k in seen) if (seen[k] < cut) delete seen[k];
    writeJson_(root_(), seenJ, 'bin-seen.json');
  }
}

function doGet() { return out_({ ok: true, app: 'mock-tracker-uploader', v: VERSION }); }

function doPost(e) {
  var req; try { req = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false, error: 'bad request' }); }
  var name = who_(req);
  if (!name) return out_({ ok: false, error: 'wrong name or passcode' });
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var person = personFolder_(name), log = new Log_(person);
    switch (req.action) {
      case 'list': { // only the months this device does not have yet
        pruneBin_(log); log.save();
        var known = req.known || {}, months = {};
        for (var key in log.revs.data) if (known[key] !== log.revs.data[key]) {
          var files = log.month(key).files;
          months[key] = { rev: log.revs.data[key], files: Object.keys(files).map(function (p) { return { path: p, sha256: files[p].sha, size: files[p].size, version: files[p].version || 1 }; }) };
        }
        return out_({ ok: true, v: VERSION, folderUrl: person.getUrl(), revs: log.revs.data, months: months });
      }
      case 'have': {
        var have = {};
        (req.files || []).forEach(function (f) {
          var m = log.month(monthOf_(f.path)), r = m.files[f.path];
          if ((r && r.sha === f.sha256) || m.removed[f.path] === f.sha256) have[f.path] = true; // removed in Drive: do not send again
        });
        return out_({ ok: true, have: have, folderUrl: person.getUrl() });
      }
      case 'put': {
        var results = {};
        (req.files || []).forEach(function (f) { results[f.path] = putOne_(person, log, f); });
        log.save();
        return out_({ ok: true, results: results });
      }
      case 'upload': { // version 1 of the website: one file per request
        var r1 = putOne_(person, log, req); log.save();
        return out_(r1.error ? { ok: false, error: r1.error } : { ok: true, result: r1.result });
      }
      case 'get': {
        var sent = [], gone = [], total = 0;
        (req.paths || []).forEach(function (p) {
          var r = log.entry(p); if (!r || total > 20e6) return;
          try {
            var f = DriveApp.getFileById(r.id);
            if (f.isTrashed()) { gone.push(p); return; }
            var bytes = f.getBlob().getBytes(); total += bytes.length;
            sent.push({ path: p, sha256: r.sha, data: Utilities.base64Encode(bytes) });
          } catch (x) { gone.push(p); } // deleted for good
        });
        gone.forEach(function (p) { var m = log.month(monthOf_(p)); if (m.files[p]) { m.removed[p] = m.files[p].sha; delete m.files[p]; log.touch(p); } });
        log.save();
        return out_({ ok: true, files: sent, gone: gone });
      }
      case 'pulse': { // a laptop reporting in: overwrite its one file, no versions, no log entry
        var dev = String(req.device || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
        var text = JSON.stringify(req.data || {});
        if (!dev || text.length > 300000) return out_({ ok: false, error: 'bad pulse' });
        var pdir = folder_(person, 'pulse'), pit = pdir.getFilesByName(dev + '.json');
        if (pit.hasNext()) pit.next().setContent(text); else pdir.createFile(dev + '.json', text, 'application/json');
        return out_({ ok: true });
      }
      case 'getPulse': {
        var pd = folder_(person, 'pulse'), all = [], it2 = pd.getFiles();
        while (it2.hasNext()) { var pf = it2.next(); try { all.push({ device: pf.getName().replace(/\.json$/, ''), updated: pf.getLastUpdated ? pf.getLastUpdated().toISOString() : null, data: JSON.parse(pf.getBlob().getDataAsString()) }); } catch (x) { /* unreadable */ } }
        return out_({ ok: true, pulses: all });
      }
      case 'docPut': case 'docGet': case 'docList': {
        var dd = folder_(person, 'data'), key = String(req.key || req.prefix || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80);
        if (req.action === 'docList') {
          var names = [], di = dd.getFiles(); while (di.hasNext()) { var dn = di.next().getName().replace(/\.json$/, ''); if (!key || dn.indexOf(key) === 0) names.push(dn); }
          return out_({ ok: true, keys: names.sort() });
        }
        if (!key) return out_({ ok: false, error: 'missing key' });
        var dj = readJson_(dd, key + '.json', null);
        if (req.action === 'docGet') return out_({ ok: true, doc: dj.data });
        var dt = JSON.stringify(req.doc === undefined ? null : req.doc); if (dt.length > 2000000) return out_({ ok: false, error: 'document too large' });
        dj.data = req.doc; writeJson_(dd, dj, key + '.json');
        return out_({ ok: true });
      }
      case 'getState': return out_({ ok: true, state: readJson_(person, 'dashboard-state.json', null).data });
      case 'putState': { // merge, so two devices never wipe each other's labels or reports
        var st = readJson_(person, 'dashboard-state.json', null), cur = st.data || {}, inc = req.state || {};
        var mergeMap = function (a, b) { var m = {}; (a || []).forEach(function (x) { m[x[0]] = x[1]; }); (b || []).forEach(function (x) { m[x[0]] = x[1]; }); return Object.keys(m).map(function (k) { return [k, m[k]]; }); };
        var reports = {}; (cur.reports || []).concat(inc.reports || []).forEach(function (r) { reports[r.at] = r; });
        var scores = {}; (cur.scores || []).concat(inc.scores || []).forEach(function (x) { if (x && x.id && (!scores[x.id] || String(x.at || '') >= String(scores[x.id].at || ''))) scores[x.id] = x; }); // newest edit wins; deletions are kept as {id, deleted, at}
        var target = cur.target || null; if (inc.target && (!target || String(inc.target.at || '') >= String(target.at || ''))) target = inc.target;
        st.data = { labels: mergeMap(cur.labels, inc.labels), verdicts: mergeMap(cur.verdicts, inc.verdicts), reports: Object.keys(reports).sort().map(function (k) { return reports[k]; }), scores: Object.keys(scores).map(function (k) { return scores[k]; }), target: target, at: new Date().toISOString() };
        writeJson_(person, st, 'dashboard-state.json');
        return out_({ ok: true });
      }
      default:
        if (req.path) { var r2 = putOne_(person, log, req); log.save(); return out_(r2.error ? { ok: false, error: r2.error } : { ok: true, result: r2.result }); }
        return out_({ ok: false, error: 'unknown action' });
    }
  } finally { lock.releaseLock(); }
}

function putOne_(person, log, f) {
  var path = String(f.path || '');
  if (!NAME_RULES.some(function (r) { return r.test(path); })) return { error: 'not a Mock Tracker file name: ' + path };
  var bytes = Utilities.base64Decode(String(f.data || ''));
  var sha = sha_(bytes);
  if (f.sha256 && f.sha256 !== sha) return { error: 'file arrived damaged, try again' };
  var m = log.month(monthOf_(path)), known = m.files[path];
  if (known && known.sha === sha) return { result: 'skipped' };
  if (m.removed[path] === sha) return { result: 'skipped', note: 'you deleted it in Drive' };
  var parts = path.split('/'), fname = parts.pop(), dir = person;
  parts.forEach(function (p) { dir = folder_(dir, p); });
  var mime = /\.png$/.test(fname) ? 'image/png' : /\.jpg$/.test(fname) ? 'image/jpeg' : /\.html$/.test(fname) ? 'text/html' : /\.json$/.test(fname) ? 'application/json' : 'text/plain';
  var result = 'new';
  if (known && known.id) { // changed: keep the old one in _versions, never overwrite silently
    try {
      var old = DriveApp.getFileById(known.id);
      old.setName(fname.replace(/(\.[a-z]+)$/, '') + ' (v' + (known.version || 1) + ' ' + new Date().toISOString().slice(0, 10) + ')' + fname.match(/\.[a-z]+$/)[0]);
      old.moveTo(folder_(person, '_versions'));
    } catch (x) { /* the old copy was deleted by hand */ }
    result = 'updated';
  }
  var file = dir.createFile(Utilities.newBlob(bytes, mime, fname));
  m.files[path] = { id: file.getId(), sha: sha, size: bytes.length, version: known ? (known.version || 1) + 1 : 1, at: new Date().toISOString() };
  delete m.removed[path];
  log.touch(path);
  return { result: result };
}
