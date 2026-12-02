// Session log protocol (protocol 1.2): commands, status, stream format, download reassembly, and the whole path from a
// recorded gym session through the sensor's 16-bit flash format and a lossy download to the set split.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSession, loadCsv, FIXTURES } from './session-fixtures.js';
import {
  SESSION_CMD, SESSION_STATE, SESSION_HEADER_BYTES, encodeSessionCommand, parseSessionStatus, parseSessionStream,
  encodeSessionStream, chunkSessionStream, SessionDownload, parseSessionChunk, parseSessionInfo, hasSessionLog,
} from '../src/session-log-protocol.js';
import { parseInfo } from '../src/protocol.js';
import { splitSession } from '../src/analysis/session-split.js';

const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const frame = (c) => { const b = new Uint8Array(4 + c.length); b[0] = c.type; b[1] = c.index & 0xff; b[2] = c.index >> 8; b[3] = c.length; b.set(c.payload, 4); return b; };

test('commands: START carries the unix start time, RESEND first and count, the rest one byte', () => {
  assert.deepEqual([...encodeSessionCommand(SESSION_CMD.START, { epochS: 0x6750a1b2 })], [0x01, 0xb2, 0xa1, 0x50, 0x67]);
  assert.deepEqual([...encodeSessionCommand(SESSION_CMD.RESEND, { first: 300, count: 7 })], [0x04, 0x2c, 0x01, 0x07, 0x00]);
  for (const c of [SESSION_CMD.STOP, SESSION_CMD.DOWNLOAD, SESSION_CMD.ERASE, SESSION_CMD.STATUS]) assert.deepEqual([...encodeSessionCommand(c)], [c]);
});

test('status chunk: 20-byte payload as the firmware writes it', () => {
  const p = new Uint8Array(20);
  const v = view(p);
  p[0] = SESSION_STATE.RECORDING; p[1] = 0; p[2] = 0b10;
  v.setUint32(4, 90000, true); v.setUint32(8, 233375, true); v.setUint32(12, 1764700000, true); v.setUint32(16, 1800, true);
  const s = parseSessionStatus(parseSessionChunk(view(frame({ type: 1, index: 9, length: 20, payload: p }))));
  assert.deepEqual(s, { state: 1, error: 0, full: false, recovered: true, sampleCount: 90000, capacitySamples: 233375, startEpochS: 1764700000, recordedS: 1800 });
  assert.equal(parseSessionStatus({ type: 1, length: 12, payload: new Uint8Array(12) }), null, 'a Lab status is not a session status');
});

test('INFO: capability bit 1 announces session logging', () => {
  const info = (caps) => parseInfo(view(new Uint8Array([1, 2, caps, 0, 0x6c, 0x71])));
  assert.equal(hasSessionLog(info(3)), true);
  assert.equal(hasSessionLog(info(1)), false);
  assert.equal(hasSessionLog(null), false);
});

test('stream: round trip with 16-bit quantisation, block times, partial last block, flags', () => {
  const samples = Array.from({ length: 60 }, (_, i) => ({ t: i / 50, ax: 0.5 * Math.sin(i / 5), ay: -1.25, az: 9.81 + i / 100 }));
  // a 60 ms flash stall before the second block
  for (let i = 25; i < 60; i++) samples[i].t += 0.06;
  const bytes = encodeSessionStream(samples, { startEpochS: 1764700000, recovered: true });
  assert.equal(bytes.length, SESSION_HEADER_BYTES + 3 * 154, '3 blocks of 25 samples, the last one partial');
  const { header, samples: out } = parseSessionStream(bytes);
  assert.deepEqual(header, { version: 1, rateHz: 50, rangeG: 8, blockSamples: 25, startEpochS: 1764700000, sampleCount: 60, blockCount: 3, full: false, recovered: true });
  assert.equal(out.length, 60);
  const lsb = 9.81 / 4096;
  out.forEach((s, i) => {
    assert.ok(Math.abs(s.t - samples[i].t) < 1e-3, `t ${i}`);
    for (const k of ['ax', 'ay', 'az']) assert.ok(Math.abs(s[k] - samples[i][k]) <= lsb / 2 + 1e-9, `${k} ${i}`);
  });
  assert.ok(Math.abs(out[25].t - out[24].t - 0.08) < 1e-6, 'the stall is a real gap between blocks');
});

test('stream: rejects foreign data and reports a truncated download', () => {
  assert.throws(() => parseSessionStream(new Uint8Array(40)), /not a session log/);
  assert.throws(() => parseSessionStream(new Uint8Array(8)), /too short/);
  const bytes = encodeSessionStream(Array.from({ length: 50 }, (_, i) => ({ t: i / 50, ax: 0, ay: 0, az: 9.81 })));
  const cut = parseSessionStream(bytes.slice(0, SESSION_HEADER_BYTES + 154));
  assert.equal(cut.samples.length, 25);
  assert.equal(cut.header.truncated, true);
});

test('gym session end to end: flash format, lossy download with resend, then the set split gives the same sets', () => {
  const rot = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gym-2026-11-23-rotary/golden.json'), 'utf8'));
  const lat = rot.sets.filter((g) => g.file.startsWith('lat'));
  const { samples } = buildSession(lat.map((g) => loadCsv(path.join(FIXTURES, 'gym-2026-11-23-rotary', g.file))));
  // the firmware logs every 20 ms with the block clock; resample the session onto that grid
  const grid = samples.map((s, i) => ({ ...s, t: Math.round(i * 20) / 1000 }));
  const stream = encodeSessionStream(grid, { startEpochS: 1764700000 });
  const chunks = chunkSessionStream(stream, 180);
  const dl = new SessionDownload();
  const lost = new Set();
  for (const c of chunks) {
    const parsed = parseSessionChunk(view(frame(c)));
    if (parsed.type === 3) { dl.setInfo(parseSessionInfo(parsed)); continue; }
    if (parsed.type !== 2) continue;
    if (parsed.index % 97 === 5) { lost.add(parsed.index); continue; } // lost notifications
    dl.addChunk(parsed.index, parsed.payload);
  }
  const missing = dl.missingRanges();
  assert.equal(missing.reduce((n, r) => n + r.count, 0), lost.size);
  for (const r of missing) for (let i = r.first; i < r.first + r.count; i++) dl.addChunk(i, chunks[1 + i].payload); // RESEND
  assert.deepEqual(dl.missingRanges(), []);
  const { header, samples: back } = parseSessionStream(dl.assemble());
  assert.equal(header.sampleCount, grid.length);
  const sets = splitSession(back, { mount: 'rotary' }).sets.filter((s) => s.isSet);
  assert.deepEqual(sets.map((s) => s.repCount), lat.map((g) => g.reps_excluding_from_rest));
});
