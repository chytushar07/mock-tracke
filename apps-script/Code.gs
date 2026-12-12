/**
 * Mock Tracker uploader: saves files into YOUR Google Drive without anyone signing in to Google.
 * Deploy once (see apps-script/README.md): Deploy > New deployment > Web app,
 *   Execute as: Me   ·   Who has access: Anyone
 * The website sends {name, code, path, sha256, data(base64)}. The script checks the name + passcode,
 * then saves the file to Drive/MockTracker/<Name>/<path>. Same content is never stored twice; a changed
 * file keeps its old version in MockTracker/<Name>/_versions/.
 * NOTE: name + passcode keep friends' files apart. They are not strong security, because anyone with
 * this link and a passcode can add files. They can never read, list or delete files through it.
 */
var ROOT = 'MockTracker';
// SHA-256 of "mocktracker:<name lowercase>:<passcode>", the same as web/profiles.js
var PEOPLE = {
  Siddhi: 'ac102e70607509cec8dcf3f99b304b3f8be96860b087686b7e254d89e82f3685',
  Tushar: '8259578c58cf0703c13e78699937281b98e596c756fa51b7427d45fe4a637976'
};
// The same names Mock Tracker gives its files (codec/mtpng.js fileName); anything else is refused.
var NAME_RULES = [
  /^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}_\d{6}_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9.-]+_[A-Za-z0-9]{1,8}( \(\d+\))?\.png$/,
  /^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}_\d{6}_[^/]+\/(Q[A-Za-z0-9.-]{1,6}(-answer)?( \(\d+\))?\.png|index\.html|links\.txt)$/,
  /^diagnostics\/\d{4}-\d{2}-\d{2}[^/]*\.json$/
];

function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function sha_(textOrBytes) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, textOrBytes)); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function folder_(parent, name) { var it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function personFolder_(name) { return folder_(folder_(DriveApp.getRootFolder(), ROOT), name); }
function index_(person) {
  var it = person.getFilesByName('sync-index.json');
  if (!it.hasNext()) return { file: null, data: { v: 1, files: {} } };
  var f = it.next();
  try { return { file: f, data: JSON.parse(f.getBlob().getDataAsString()) }; } catch (e) { return { file: f, data: { v: 1, files: {} } }; }
}
function saveIndex_(person, idx) {
  var text = JSON.stringify(idx.data);
  if (idx.file) idx.file.setContent(text); else idx.file = person.createFile('sync-index.json', text, 'application/json');
}
function who_(req) {
  var name = String(req.name || '');
  if (!PEOPLE[name] || sha_('mocktracker:' + name.toLowerCase() + ':' + String(req.code || '').trim()) !== PEOPLE[name]) return null;
  return name;
}

function doGet() { return out_({ ok: true, app: 'mock-tracker-uploader', v: 1 }); }

function doPost(e) {
  var req; try { req = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false, error: 'bad request' }); }
  var name = who_(req);
  if (!name) return out_({ ok: false, error: 'wrong name or passcode' });
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var person = personFolder_(name), idx = index_(person);
    // "which of these do you already have?": the site asks first, so unchanged files are never sent
    if (req.action === 'have') {
      var have = {};
      (req.files || []).forEach(function (p) { var r = idx.data.files[p.path]; if (r && r.sha === p.sha256) have[p.path] = true; });
      return out_({ ok: true, have: have, folderUrl: person.getUrl() });
    }
    var path = String(req.path || '');
    if (!NAME_RULES.some(function (r) { return r.test(path); })) return out_({ ok: false, error: 'not a Mock Tracker file name: ' + path });
    var bytes = Utilities.base64Decode(String(req.data || ''));
    var sha = sha_(bytes);
    if (req.sha256 && req.sha256 !== sha) return out_({ ok: false, error: 'file arrived damaged, try again' });
    var known = idx.data.files[path];
    if (known && known.sha === sha) return out_({ ok: true, result: 'skipped' });
    var parts = path.split('/'), fname = parts.pop(), dir = person;
    parts.forEach(function (p) { dir = folder_(dir, p); });
    var mime = /\.png$/.test(fname) ? 'image/png' : /\.html$/.test(fname) ? 'text/html' : /\.json$/.test(fname) ? 'application/json' : 'text/plain';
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
    idx.data.files[path] = { id: file.getId(), sha: sha, size: bytes.length, version: known ? (known.version || 1) + 1 : 1, at: new Date().toISOString() };
    saveIndex_(person, idx);
    return out_({ ok: true, result: result });
  } finally { lock.releaseLock(); }
}
