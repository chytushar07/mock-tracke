// The real apps-script/Code.gs running on a fake Google Drive (shared by the website and extension tests).
import fs from 'node:fs'; import vm from 'node:vm'; import crypto from 'node:crypto'; import assert from 'node:assert/strict';
const CODE = fs.readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8');
export function fakeAppsScript() {
  let nextId = 1; const all = new Map();
  const signed = (buf) => [...new Int8Array(buf.buffer, buf.byteOffset, buf.length)];
  const iter = (list) => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
  const mkFile = (parent, name, bytes, mime) => { const f = { id: 'f' + nextId++, name, bytes: Buffer.from(bytes), mime, parent, trashed: false, isTrashed: () => f.trashed, getParents: () => iter(f.parent ? [f.parent] : []), getId: () => f.id, getName: () => f.name, setName: (n) => { f.name = n; }, moveTo: (p) => { f.parent = p; }, setContent: (t) => { f.bytes = Buffer.from(t); }, getBlob: () => ({ getDataAsString: () => f.bytes.toString('utf8'), getBytes: () => signed(f.bytes) }) }; all.set(f.id, f); return f; };
  const mkFolder = (parent, name) => {
    const d = { id: 'd' + nextId++, name, parent, folder: true };
    Object.assign(d, {
      getId: () => d.id, getName: () => d.name, getParents: () => iter(d.parent ? [d.parent] : []),
      getUrl: () => 'https://drive.google.com/drive/folders/' + d.id,
      getFoldersByName: (n) => iter([...all.values()].filter((x) => x.folder && x.parent === d && x.name === n)),
      getFilesByName: (n) => iter([...all.values()].filter((x) => !x.folder && x.parent === d && x.name === n)),
      getFiles: () => iter([...all.values()].filter((x) => !x.folder && x.parent === d)),
      createFolder: (n) => mkFolder(d, n),
      createFile: (a, text, mime) => (typeof a === 'string' ? mkFile(d, a, Buffer.from(text), mime) : mkFile(d, a.name, a.bytes, a.mime)),
    });
    all.set(d.id, d); return d;
  };
  const root = mkFolder(null, 'My Drive');
  const ctx = {
    DriveApp: { getRootFolder: () => root, getFileById: (id) => all.get(id), searchFiles: (q) => { assert.equal(q, 'trashed = true'); return iter([...all.values()].filter((x) => !x.folder && x.trashed)); } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (_, x) => signed(crypto.createHash('sha256').update(typeof x === 'string' ? Buffer.from(x) : Buffer.from(x.map((b) => b & 255))).digest()),
      base64Decode: (s) => signed(Buffer.from(s, 'base64')),
      base64Encode: (b) => Buffer.from(b.map((x) => x & 255)).toString('base64'),
      newBlob: (bytes, mime, name) => ({ bytes: Buffer.from(bytes.map((b) => b & 255)), mime, name }),
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  };
  vm.createContext(ctx); vm.runInContext(CODE, ctx);
  const pathOf = (x) => (x.parent ? pathOf(x.parent) + '/' + x.name : '');
  return { mkFileAt: (folderPath, name, text) => { let d = root; for (const n of folderPath.split('/')) d = d.getFoldersByName(n).hasNext() ? d.getFoldersByName(n).next() : d.createFolder(n); return d.createFile(name, text, 'application/json'); }, post: (body) => ctx.doPost({ postData: { contents: body } }).t, trash: (re) => { for (const x of all.values()) if (!x.folder && re.test(x.name)) x.trashed = true; }, files: () => [...all.values()].filter((x) => !x.folder).map((x) => pathOf(x)).sort() };
}

