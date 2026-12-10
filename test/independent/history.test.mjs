// Scenario 12 (duplicate upload) and History API contract (SPEC §5, §6).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSession, decode, stripPrivateChunks, addLabels } from '../../codec/mtpng.js';
import { History } from '../../codec/history.js';
import { makeSection, makeGmatDI, rng, cursorWalk, docQuestions, docSid, fpOf } from './fixtures.mjs';

const enc = async (s) => encodeSession(s);

describe('scenario 12: duplicate upload stored once', async () => {
  const { session } = makeSection({ seed: 1201 });
  const bytes = await enc(session);

  test('same bytes twice (second copy "renamed") -> added, duplicate; one session', async () => {
    const h = new History();
    assert.equal(await h.ingest(await decode(bytes)), 'added');
    const renamedCopy = new Uint8Array(bytes); // file name is irrelevant: identity is sid inside
    assert.equal(await h.ingest(await decode(renamedCopy)), 'duplicate');
    assert.equal((await h.sessions()).length, 1);
  });

  test('metadata-stripped copy (WhatsApp/OneDrive) of an already uploaded session is not counted twice', async () => {
    const h = new History();
    await h.ingest(await decode(bytes));
    const r = await h.ingest(await decode(await stripPrivateChunks(bytes)));
    assert.notEqual(r, 'added');
    assert.equal((await h.sessions()).length, 1);
  });

  test('core copy first, full copy later: still one session, and full data wins', async () => {
    const h = new History();
    await h.ingest(await decode(await stripPrivateChunks(bytes)));
    await h.ingest(await decode(bytes));
    const docs = await h.sessions();
    assert.equal(docs.length, 1);
    assert.equal(docQuestions(docs[0]).length, session.questions.length);
  });

  test('same sid re-saved with an extra label patch -> still one session', async () => {
    const h = new History();
    await h.ingest(await decode(bytes));
    const labelled = await addLabels(bytes, { by: 'claude', patches: [{ q: 0, set: { topic: 'Algebra' } }] });
    const r = await h.ingest(await decode(labelled));
    assert.ok(r === 'duplicate' || r === 'patched', `got ${r}`);
    assert.equal((await h.sessions()).length, 1);
  });

  test('distinct sessions of the same mock/section (retake) are both kept', async () => {
    const h = new History();
    const b = structuredClone(session);
    b.meta.sid = '0b1c2d3e-4f50-4a6b-8c7d-8e9fa0b1c2d3';
    await h.ingest(await decode(bytes));
    assert.equal(await h.ingest(await decode(await enc(b))), 'added');
    assert.equal((await h.sessions()).length, 2);
  });

  test('undecodable file -> "rejected" and nothing stored', async () => {
    const h = new History();
    const d = await decode(new Uint8Array([1, 2, 3]));
    assert.equal(await h.ingest(d), 'rejected');
    assert.equal((await h.sessions()).length, 0);
  });
});

describe('History storage contract (SPEC §5): compact docs', async () => {
  const { session } = makeSection({ seed: 1301, stemWords: 400 });
  session.cursor = cursorWalk(rng(3), 20000);
  session.questions[0].images = [{ mime: 'image/webp', b64: Buffer.alloc(60000, 7).toString('base64') }];
  const d = await decode(await enc(session));
  const h = new History();
  await h.ingest(d);
  const doc = (await h.sessions())[0];

  test('doc carries sid, meta and per-question metrics', () => {
    assert.equal(docSid(doc), session.meta.sid);
    const qs = docQuestions(doc);
    assert.equal(qs.length, session.questions.length);
    for (const q of qs) assert.equal(typeof q.timeMs, 'number');
  });

  test('stems truncated to <= 600 chars; no cursor; no images', () => {
    const json = JSON.stringify(doc);
    for (const q of docQuestions(doc)) if (q.stem != null) assert.ok(q.stem.length <= 600, `stem ${q.stem.length}`);
    assert.ok(!json.includes(session.questions[0].images[0].b64.slice(0, 200)), 'image bytes stored');
    assert.ok(!(doc.cursor && doc.cursor.length), 'cursor stored');
    assert.ok(json.length < 60_000, `session doc is ${json.length} bytes`);
  });

  test('toJSON / fromJSON round-trip preserves sessions and duplicate detection', async () => {
    const restored = History.fromJSON(JSON.parse(JSON.stringify(h.toJSON())));
    assert.deepEqual(JSON.parse(JSON.stringify(await restored.sessions())), JSON.parse(JSON.stringify(await h.sessions())));
    assert.equal(await restored.ingest(d), 'duplicate');
  });
});

describe('topic labelling queue (unlabeled / setLabels)', async () => {
  const a = makeSection({ seed: 1401, section: 'QA', nMcq: 30, nTita: 0 }).session;
  const b = structuredClone(a); // same mock retaken: same question fingerprints, new sid
  b.meta.sid = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const g = makeGmatDI({ seed: 1402 }).session;
  g.questions[0].topic = 'Data Sufficiency'; // already labelled at capture time
  const h = new History();
  for (const s of [a, b, g]) await h.ingest(await decode(await enc(s)));

  test('unlabeled(limit) respects limit and returns {fp, exam, section, stem}', async () => {
    const u = await h.unlabeled(40);
    assert.ok(u.length <= 40 && u.length > 0);
    for (const x of u) {
      assert.equal(typeof x.fp, 'string');
      assert.ok(x.exam === 'CAT' || x.exam === 'GMAT');
      assert.equal(typeof x.section, 'string');
      assert.equal(typeof x.stem, 'string');
      assert.ok(x.stem.length <= 600);
    }
  });

  test('a fingerprint seen in two sessions is queued once; pre-labelled questions not queued', async () => {
    const all = await h.unlabeled(10_000);
    const fps = all.map((x) => x.fp);
    assert.equal(new Set(fps).size, fps.length, 'duplicate fps in queue');
    assert.equal(all.length, 30 + 19);
    assert.ok(!fps.includes(g.questions[0].fp));
  });

  test('setLabels removes from queue, never re-asked even for a new session with the same fp', async () => {
    const batch = await h.unlabeled(40);
    await h.setLabels(batch.map((x) => ({ fp: x.fp, topic: 'Arithmetic', subtopic: 'Ratios', difficulty: 'medium' })));
    const after = await h.unlabeled(10_000);
    const set = new Set(batch.map((x) => x.fp));
    assert.ok(!after.some((x) => set.has(x.fp)));
    const c = structuredClone(a);
    c.meta.sid = '2b3c4d5e-6f70-4a8b-9cad-1e2f3a4b5c6d';
    await h.ingest(await decode(await enc(c)));
    const again = await h.unlabeled(10_000);
    assert.ok(!again.some((x) => set.has(x.fp)), 'labelled fp re-queued after new upload');
  });

  test('aggregates() has byTopic, byPattern, byExamSection, trend and reflects labels', async () => {
    const agg = await h.aggregates();
    for (const k of ['byTopic', 'byPattern', 'byExamSection', 'trend']) assert.ok(k in agg, `missing ${k}`);
    assert.ok(JSON.stringify(agg.byTopic).includes('Arithmetic'));
    assert.ok(JSON.stringify(agg.byTopic).includes('Data Sufficiency'));
    assert.ok(JSON.stringify(agg.byExamSection).includes('GMAT'));
  });

  test('reportInput(sid) for latest mock is an object under 100 KB and names the sid', async () => {
    const ri = await h.reportInput(a.meta.sid);
    assert.equal(typeof ri, 'object');
    const json = JSON.stringify(ri);
    assert.ok(json.length <= 100 * 1024);
    assert.ok(json.includes(a.meta.sid));
  });

  test('fps are stable keys (fixture sanity)', () => {
    assert.equal(a.questions[0].fp, fpOf(a.questions[0].stem));
  });
});
