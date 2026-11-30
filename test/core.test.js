'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { MAP, libnutName, evdevCode, charToKeysym } = require('../src/main/keymap');

function loadRenderer(file, extra = {}) {
  const win = { crypto: globalThis.crypto, TextEncoder, TextDecoder, performance, ...extra };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'lib', file), 'utf8'), win);
  return win;
}

test('mapa de teclas cobre letras, números, F1-F12 e navegação', () => {
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') assert.ok(libnutName('Key' + c), c);
  for (let i = 0; i <= 9; i++) assert.ok(libnutName('Digit' + i));
  for (let i = 1; i <= 12; i++) assert.ok(evdevCode('F' + i));
  for (const k of ['Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'ArrowUp', 'Home', 'End', 'PageUp', 'ControlLeft', 'AltLeft', 'MetaLeft', 'ShiftLeft', 'IntlBackslash', 'NumpadComma'])
    assert.ok(MAP[k], k);
  const codes = Object.values(MAP).map(v => v[1]);
  assert.ok(codes.every(n => Number.isInteger(n) && n > 0));
});

test('caracteres viram keysyms X11 corretos (acentos, ç, Unicode)', () => {
  assert.strictEqual(charToKeysym('a'), 0x61);
  assert.strictEqual(charToKeysym('ç'), 0xe7);
  assert.strictEqual(charToKeysym('Á'), 0xc1);
  assert.strictEqual(charToKeysym('€'), 0x01000000 + 0x20ac);
  assert.strictEqual(charToKeysym('\n'), 0xff0d);
});

test('prova de senha do cliente confere com a verificação do lado acessado', async () => {
  const w = loadRenderer('proto.js', { GDraw: {} });
  const salt = crypto.randomBytes(16).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  const pw = 'Senh@ção123';
  const proof = await w.GProto.makeProof(nonce, salt, pw);
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  assert.strictEqual(proof, sha(nonce + sha(salt + pw)));
  assert.notStrictEqual(proof, sha(nonce + sha(salt + 'outra')));
});

test('formatação de ID e tamanhos', () => {
  const w = loadRenderer('proto.js', { GDraw: {} });
  assert.strictEqual(w.GProto.formatId('1518626850'), '1 518 626 850');
  assert.strictEqual(w.GProto.formatId('301152689'), '301 152 689');
  assert.strictEqual(w.GProto.fmtBytes(3 * 1024 * 1024), '3.0 MB');
});

test('quadro de desenho aplica, acrescenta, remove e limpa formas', () => {
  const w = loadRenderer('draw.js');
  const b = new w.GDraw.Board();
  b.apply({ a: 'upsert', s: { id: 'x', by: 'remote', tool: 'pen', pts: [[0, 0]] } });
  b.apply({ a: 'append', id: 'x', pts: [[0.5, 0.5], [1, 1]] });
  assert.strictEqual(b.shapes[0].pts.length, 3);
  b.apply({ a: 'upsert', s: { id: 'y', by: 'local', tool: 'rect', pts: [[0, 0], [1, 1]] } });
  b.apply({ a: 'clear', by: 'remote' });
  assert.strictEqual(JSON.stringify(b.shapes.map(s => s.id)), '["y"]');
  b.apply({ a: 'remove', id: 'y' });
  assert.strictEqual(b.shapes.length, 0);
});

test('ajuste de banda inicial só altera o vídeo e cobre codecs sem fmtp', () => {
  const w = loadRenderer('proto.js', { GDraw: {} });
  const sdp = ['v=0', 'm=audio 9 UDP 111', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10', 'm=video 9 UDP 96 102', 'a=rtpmap:96 VP8/90000', 'a=rtpmap:102 H264/90000', 'a=fmtp:102 profile-level-id=42e01f', ''].join('\r\n');
  const out = w.GProto.tuneSdp(sdp, { start: 2500, min: 800, max: 8000 });
  assert.match(out, /a=fmtp:96 x-google-start-bitrate=2500;x-google-min-bitrate=800;x-google-max-bitrate=8000/);
  assert.match(out, /a=fmtp:102 profile-level-id=42e01f;x-google-start-bitrate=2500/);
  assert.match(out, /a=fmtp:111 minptime=10\r\n/);
});

test('transporte tolera perda temporária e encerra após falha persistente', () => {
  const timers = new Map();
  const { GProto } = loadRenderer('proto.js', {
    setTimeout(fn, delay) { const id = Symbol(); timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  const pc = Object.assign(new EventTarget(), { connectionState: 'connected', iceConnectionState: 'connected' });
  let failures = 0;
  const dispose = GProto.watchTransport(pc, () => failures++);
  pc.iceConnectionState = 'disconnected';
  pc.dispatchEvent(new Event('iceconnectionstatechange'));
  pc.dispatchEvent(new Event('connectionstatechange'));
  assert.strictEqual(timers.size, 1);
  assert.strictEqual(failures, 0);

  pc.iceConnectionState = 'connected';
  pc.dispatchEvent(new Event('iceconnectionstatechange'));
  assert.strictEqual(timers.size, 0);
  assert.strictEqual(failures, 0);

  pc.connectionState = 'disconnected';
  pc.dispatchEvent(new Event('connectionstatechange'));
  const [{ fn, delay }] = timers.values();
  assert.strictEqual(delay, 15000);
  fn();
  assert.strictEqual(failures, 1);
  dispose();
  assert.strictEqual(timers.size, 0);

  pc.connectionState = 'failed';
  pc.dispatchEvent(new Event('connectionstatechange'));
  assert.strictEqual(failures, 1);
});

test('pedido Wayland seleciona uma tela e encerra a autorização antiga', async () => {
  const { EventEmitter } = require('node:events');
  const inputFile = path.join(__dirname, '..', 'src', 'main', 'input.js');
  const connections = [];
  const requests = [];
  const sessionPath = '/org/freedesktop/portal/desktop/session/test/session';
  class Variant {
    constructor(_type, value) { this.value = value; }
  }
  const dbus = {
    Variant,
    Message: class { constructor(data) { Object.assign(this, data); } },
    sessionBus() {
      const bus = Object.assign(new EventEmitter(), {
        name: ':1.123',
        _addMatch: async () => {},
        _removeMatch: async () => {},
        disconnect() { this.disconnected = true; },
        async call(message) { requests.push(message); },
        async getProxyObject(_service, objectPath) {
          return { getInterface: () => objectPath === sessionPath ? portalSession : portal };
        }
      });
      const portalSession = new EventEmitter();
      const respond = (method, options, body) => {
        requests.push({ method, options });
        const path = '/org/freedesktop/portal/desktop/request/1_123/' + options.handle_token.value;
        queueMicrotask(() => bus.emit('message', { path, body }));
        return Promise.resolve();
      };
      const portal = {
        CreateSession: opts => respond('CreateSession', opts, [0, { session_handle: new Variant('o', sessionPath) }]),
        SelectDevices: (_session, opts) => respond('SelectDevices', opts, [0, {}]),
        SelectSources: (_session, opts) => respond('SelectSources', opts, [0, {}]),
        Start: (_session, _parent, opts) => respond('Start', opts, [0, {
          devices: new Variant('u', 3),
          streams: new Variant('a(ua{sv})', [[42, { size: new Variant('(ii)', [1920, 1080]) }]])
        }]),
        async NotifyPointerMotionAbsolute(...args) { requests.push({ motion: args }); }
      };
      connections.push({ bus, portalSession });
      return bus;
    }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(inputFile, 'utf8'), {
    module, AbortController,
    process: { platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland' } },
    require: (name) => ({ electron: {}, './keymap': {}, 'dbus-next': dbus })[name]
  }, { filename: inputFile });
  const input = new module.exports.InputController();
  await input.prepare();
  assert.strictEqual(requests.find(r => r.method === 'SelectSources').options.multiple.value, false);
  input.handle({ t: 'mm', x: 0.5, y: 0.25 });
  const { motion } = requests.at(-1);
  assert.strictEqual(motion[0], sessionPath);
  assert.strictEqual(motion[2], 42);
  assert.strictEqual(motion[3], 960);
  assert.strictEqual(motion[4], 270);

  input.close();
  assert.strictEqual(requests.at(-1).member, 'Close');
  assert.strictEqual(connections[0].bus.disconnected, true);
  await input.prepare();
  let revoked = 0;
  input.onClosed = () => revoked++;
  connections[0].portalSession.emit('Closed');
  assert.strictEqual(revoked, 0);
  connections[1].portalSession.emit('Closed');
  assert.strictEqual(revoked, 1);
  assert.strictEqual(connections[1].bus.disconnected, true);
});
