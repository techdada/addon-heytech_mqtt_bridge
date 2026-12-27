'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const {EventEmitter, once} = require('node:events');
const {spawn} = require('node:child_process');
const {READ_BLOCKS, readBlock, digest} = require('../app/modules/configuration/Protocol');
const {Store, channelFields} = require('../app/modules/configuration/Store');
const {ConfigurationService} = require('../app/modules/configuration/Service');
const {authorize, Csrf, createWebServer} = require('../app/modules/configuration/WebServer');

const IDENTITY = {'x-remote-user-id': 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'x-remote-user-groups': 'system-admin', 'x-forwarded-prefix': '/api/hassio_ingress/test_session'};
const RESPONSES = {
  smo: 'start_smoHEYtech RS874Mende_smo', sfi: 'start_sfi8.027oende_sfi', smc: 'start_smc2ende_smc',
  smn: 'start_smn01,Wohnzimmer,1,\r02,Buero,1,\r65,Abend,4,\rende_smn\r\nstart_sti0,ende_sti',
  sop: 'start_sop0,75,ende_sop', skd: 'start_skd37,20,5,18,24,12,3,9,15,0,8,0,0,0,37,50,ende_skd'
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, timeout = 3000) {
  const end = Date.now() + timeout;
  while (!predicate()) { if (Date.now() > end) throw new Error('Testbedingung nicht erreicht'); await pause(10); }
}
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'heytech-config-test-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const store = new Store(directory); await store.init(); return store;
}
function trusted(headers = IDENTITY) { return {socket: {remoteAddress: '172.30.32.2'}, headers}; }

test('Ingress rejects direct, non-admin, unknown and forged-forwarded requests', () => {
  assert.equal(authorize(trusted()).id, IDENTITY['x-remote-user-id']);
  assert.equal(authorize({...trusted(), socket: {remoteAddress: '::ffff:172.30.32.2'}}).prefix, IDENTITY['x-forwarded-prefix']);
  for (const request of [
    {...trusted(), socket: {remoteAddress: '127.0.0.1'}},
    {...trusted({...IDENTITY, 'x-forwarded-for': '172.30.32.2'}), socket: {remoteAddress: '192.168.1.2'}},
    trusted({...IDENTITY, 'x-remote-user-groups': 'system-users'}),
    trusted({...IDENTITY, 'x-remote-user-groups': 'not-system-admin'}),
    trusted({...IDENTITY, 'x-remote-user-id': ''}),
    trusted({...IDENTITY, 'x-remote-user-groups': undefined}),
    trusted({...IDENTITY, 'x-forwarded-prefix': '//evil.invalid'})
  ]) assert.throws(() => authorize(request), {status: 403});
  const legacy = {...IDENTITY, 'x-forwarded-prefix': undefined, 'x-ingress-path': IDENTITY['x-forwarded-prefix']};
  assert.equal(authorize(trusted(legacy)).prefix, IDENTITY['x-forwarded-prefix']);
});

test('CSRF is bound to the admin, Ingress session and server instance', () => {
  const csrf = new Csrf(), identity = authorize(trusted()), token = csrf.issue(identity);
  assert(csrf.verify(identity, token));
  assert(!csrf.verify({...identity, id: 'other'}, token));
  assert(!csrf.verify({...identity, prefix: '/api/hassio_ingress/other'}, token));
  assert(!new Csrf().verify(identity, token));
  assert(!csrf.verify(identity, token.slice(0, -1)));
  const expiredValue = 'a'.repeat(32) + '.' + (Date.now() - 1000);
  assert(!csrf.verify(identity, expiredValue + '.' + csrf.mac(identity, expiredValue)));
});

test('reader accepts fragmented and coalesced frames and preserves exact original bytes', async () => {
  const controller = new EventEmitter(); controller.socket = new EventEmitter();
  const raw = Buffer.from('start_smn01,B\xfcro,1,\rende_smn\r\nstart_sti0,ende_sti', 'latin1');
  const result = await readBlock(controller, {send(command) {
    assert.equal(command, 'smn\r');
    setImmediate(() => {
      controller.emit('transportData', Buffer.from('start_sop0,ende_sop'));
      for (const byte of raw) controller.emit('transportData', Buffer.from([byte]));
    });
  }}, READ_BLOCKS.find(block => block.id === 'smn'));
  assert.equal(result.parsed[0].name, 'Büro');
  assert.equal(result.encoding, 'windows-1252');
  assert.equal(result.sha256, digest(Buffer.from(result.rawBase64, 'base64')));
  assert.equal(controller.listenerCount('transportData'), 0);
  assert.equal(controller.listenerCount('connection'), 0);
  assert.equal(controller.socket.listenerCount('close'), 0);
});

test('reader aborts on timeout, incomplete SMN, invalid answer and lost connection', async () => {
  for (const scenario of ['timeout', 'incomplete', 'invalid-smn', 'invalid', 'disconnect', 'abort', 'oversized']) {
    const controller = new EventEmitter(), abort = new AbortController(); controller.socket = new EventEmitter();
    const block = READ_BLOCKS.find(item => item.id === (['incomplete', 'invalid-smn'].includes(scenario) ? 'smn' : 'smc'));
    const result = readBlock(controller, {send() {
      setImmediate(() => {
        if (scenario === 'incomplete') controller.emit('transportData', Buffer.from('start_smn01,Living,1,ende_smn'));
        if (scenario === 'invalid-smn') controller.emit('transportData', Buffer.from('start_smn01,Living,1,unknown,ende_smnstart_sti'));
        if (scenario === 'invalid') controller.emit('transportData', Buffer.from('start_smcgarbageende_smc'));
        if (scenario === 'disconnect') controller.emit('connection', false);
        if (scenario === 'abort') abort.abort();
        if (scenario === 'oversized') controller.emit('transportData', Buffer.alloc(140000, 65));
      });
    }}, block, {timeout: 25, signal: abort.signal});
    await assert.rejects(result);
    assert.equal(controller.listenerCount('transportData'), 0, scenario);
  }
});

test('imports preserve opaque and unknown bytes; drafts cannot overwrite a concurrent revision', async t => {
  const store = await fixture(t);
  const bytes = Buffer.from('; unbekannt\r\n[Motor-Namen_]\r\nMotor01=B\xfcro\r\n[Schaltzeit_1]\r\nStunde=9\r\nMinute=30\r\nFremd=behalten\r\n', 'latin1');
  const draft = await store.importHts(bytes, 'real-format-not-validated.hts');
  assert.equal(draft.formatValidated, false); assert.equal(draft.completeBackup, false);
  assert.deepEqual(Buffer.from(draft.originalBase64, 'base64'), bytes);
  const hour = channelFields(draft).find(field => field.property === 'name');
  const changed = await store.updateDraft(draft.id, 0, {[hour.id]: '10'});
  assert.equal(changed.changes[hour.id], '10');
  await assert.rejects(store.updateDraft(draft.id, 0, {[hour.id]: '11'}), {status: 409});
  const operations = await Promise.allSettled([
    store.updateDraft(draft.id, 1, {[hour.id]: '11'}), store.updateDraft(draft.id, 1, {[hour.id]: '12'})
  ]);
  assert.equal(operations.filter(item => item.status === 'fulfilled').length, 1);
  const final = await store.get(draft.id);
  assert.deepEqual(Buffer.from(final.originalBase64, 'base64'), bytes);
  await assert.rejects(store.updateDraft(draft.id, final.revision, {forged: 'value'}), {status: 400});
  await assert.rejects(store.updateDraft(draft.id, final.revision, {[hour.id]: '9\rMinute=1'}), {status: 400});
  await assert.rejects(store.get('../outside'), {status: 404});
  const opaque = await store.importHts(Buffer.from([0, 1, 2, 255]), 'opaque.hts');
  assert.equal(opaque.opaque, true); assert.equal(opaque.fields.length, 0);
  const long = await store.importHts(Buffer.from('Field=1\r\n'.repeat(2001)), 'many.hts');
  assert.equal(long.fields.length, 0); assert.equal(long.opaque, true);
  await assert.rejects(store.importHts(Buffer.from('[Motor-Namen_]\r\nMotor01=A\r\nMotor01=B'), 'duplicate.hts'), {status: 400});
});

async function simulator(t) {
  const clients = new Set(), received = [];
  const server = net.createServer(socket => {
    clients.add(socket); socket.on('error', () => {}); socket.on('close', () => clients.delete(socket));
    let pending = '', replying = Promise.resolve();
    socket.on('data', data => {
      pending += data.toString('latin1');
      let end;
      while ((end = pending.indexOf('\r')) >= 0) {
        const command = pending.slice(0, end); pending = pending.slice(end + 1);
        if (!command) continue;
        received.push(command);
        if (RESPONSES[command] || command === 'sss') {
          const bytes = Buffer.from(RESPONSES[command === 'sss' ? 'sop' : command]);
          replying = replying.then(async () => {
            if (socket.destroyed) return;
            socket.write(bytes.subarray(0, 7));
            await pause(3);
            if (!socket.destroyed) socket.write(bytes.subarray(7));
          });
        }
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { for (const socket of clients) socket.destroy(); await new Promise(resolve => server.close(resolve)); });
  return {port: server.address().port, received, clients};
}

test('exclusive live TCP reads preserve transport, reject concurrent control and release on failure', async t => {
  const peer = await simulator(t), store = await fixture(t);
  delete require.cache[require.resolve('../app/modules/heytech')];
  const controller = require('../app/modules/heytech')({config: {host: '127.0.0.1', port: peer.port, pin: '1234', debug: 'off'}});
  controller.log = {info() {}, debug() {}, error() {}, warn() {}};
  t.after(() => controller.onUnload());
  await controller.connect(); await until(() => controller.getConfigurationStatus().ready);
  const originalSocket = controller.socket, service = new ConfigurationService(controller, store, {timeout: 1000});
  const before = peer.received.length;
  const reading = service.read();
  await assert.rejects(service.read(), {status: 409});
  await assert.rejects(controller.sendeHandsteuerungsBefehl(1, 'down'), /Konfigurationszugriff/);
  await controller.sendeRefreshBefehl(); // skipped, never inserts a byte
  assert.throws(() => controller.send('sop\r'), /gesperrt/);
  const snapshot = await reading;
  assert.equal(snapshot.supportedReadComplete, true); assert.equal(snapshot.completeBackup, false);
  assert.equal(snapshot.blocks.length, 6); assert.equal(snapshot.device.firmware, '8.027o');
  assert.equal(controller.socket, originalSocket);
  const readCommands = peer.received.slice(before).filter(command => !['rsc', '1234'].includes(command));
  assert.deepEqual(readCommands, ['smo', 'sfi', 'smc', 'smn', 'sop', 'skd']);
  assert.equal(controller.configurationOwner, null);
  await assert.rejects(controller.runConfigurationSession(async session => { session.send('rhb\r'); }), /nicht.*freigegeben/);
  assert.equal(controller.configurationOwner, null);
  await controller.sendeHandsteuerungsBefehl(1, 'down');
  await until(() => peer.received.includes('down'));
  const disconnecting = controller.runConfigurationSession(async session => {
    const response = readBlock(controller, session, READ_BLOCKS[0], {timeout: 1000});
    controller.disconnect(); return response;
  });
  await assert.rejects(disconnecting, /geschlossen|abgebrochen/);
  assert.equal(controller.configurationOwner, null);
});

test('partial reads stay partial and no model, firmware or imported flag can enable writes', async t => {
  const store = await fixture(t), controller = new EventEmitter();
  controller.getConfigurationStatus = () => ({connected: true, model: 'Unknown', firmware: '0.0'});
  controller.runConfigurationSession = async operation => operation({send(command) {
    if (command === 'smo\r') setImmediate(() => controller.emit('transportData', Buffer.from(RESPONSES.smo)));
  }});
  const service = new ConfigurationService(controller, store, {timeout: 20});
  await assert.rejects(service.read(), error => error.status === 502 && Boolean(error.snapshotId));
  const partial = await store.get((await store.list())[0].id);
  assert.equal(partial.blocks.length, 1); assert.equal(partial.completeBackup, false);
  assert.equal(partial.supportedReadComplete, false); assert.equal(service.busy, false);
  await assert.rejects(service.apply({confirmed: true, verified: true, model: 'RS874M', firmware: '8.027o'}), {status: 423});
});

async function webFixture(t, useProxy = true) {
  const store = await fixture(t);
  const controller = {getConfigurationStatus: () => ({connected: true, ready: true, model: 'RS874M', firmware: '8.027o', host: 'shadow'})};
  const service = new ConfigurationService(controller, store);
  const server = createWebServer({service, store, ...(useProxy ? {authorizeRequest: req => authorize({headers: req.headers, socket: {remoteAddress: '172.30.32.2'}})} : {})});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(url, options = {}) {
    return fetch(base + url, {...options, redirect: 'manual', headers: {...IDENTITY, ...options.headers}});
  }
  return {store, service, request, base};
}

test('real HTTP routes enforce admin and CSRF on direct API calls and use relative Ingress links', async t => {
  const h = await webFixture(t);
  assert.equal((await h.request('/api/status', {headers: {'x-remote-user-groups': 'system-users'}})).status, 403);
  assert.equal((await h.request('/api/status', {headers: {'x-remote-user-id': ''}})).status, 403);
  const status = await (await h.request('/api/status')).json();
  const token = status.csrfToken;
  for (const endpoint of ['/api/read', '/api/apply']) {
    assert.equal((await h.request(endpoint, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'})).status, 403);
  }
  const approved = {method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRF-Token': token}, body: '{"confirmed":true,"verified":true}'};
  assert.equal((await h.request('/api/apply', approved)).status, 423);
  assert.equal((await h.request('/api/apply', {...approved, headers: {...approved.headers, 'x-remote-user-groups': 'system-users'}})).status, 403);
  assert.equal((await h.request('/api/apply', {...approved, headers: {...approved.headers, 'sec-fetch-site': 'cross-site'}})).status, 403);
  const response = await h.request('/'); const html = await response.text();
  assert.equal(response.status, 200); assert(response.headers.get('content-security-policy').includes("frame-ancestors 'self'"));
  assert(!/(?:href|src|action)="\//.test(html));
  assert.equal((await h.request('/assets/style.css')).status, 200);
  assert.equal((await h.request('/assets/app.js')).status, 200);
  assert.equal(new URL('./', 'http://ha/api/hassio_ingress/session/read').pathname, '/api/hassio_ingress/session/');
  const direct = await webFixture(t, false);
  assert.equal((await direct.request('/api/status')).status, 403, 'forged admin headers cannot bypass peer check');
});

test('HTTP import, escaped draft view, original download and stale-tab rejection', async t => {
  const h = await webFixture(t), csrfToken = (await (await h.request('/api/status')).json()).csrfToken;
  const original = Buffer.from('[Motor-Namen_]\r\nMotor01=<script>alert(1)</script>\r\n[Schaltzeit_1]\r\nStunde=9\r\n', 'latin1');
  const imported = await h.request('/import', {method: 'POST', headers: {'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrfToken, 'X-File-Name': 'sample.hts'}, body: original});
  assert.equal(imported.status, 201); const draft = await imported.json();
  const view = await (await h.request('/?draft=' + draft.id)).text();
  assert(view.includes('&lt;script&gt;')); assert(!view.includes('<script>alert(1)</script>'));
  const downloaded = Buffer.from(await (await h.request('/download?id=' + draft.id + '&type=original')).arrayBuffer());
  assert.deepEqual(downloaded, original);
  const item = await h.store.get(draft.id), field = channelFields(item).find(value => value.property === 'name');
  const values = new URLSearchParams({csrf: csrfToken, id: draft.id, revision: '0', ['field_' + field.id]: '10'});
  const options = {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: values.toString()};
  assert.equal((await h.request('/draft', options)).status, 303);
  assert.equal((await h.request('/draft', options)).status, 409);
  assert.equal((await h.request('/download?id=..%2Foutside&type=original')).status, 404);
});

test('full weekly export exposes only channel settings and rejects schedule edits', async t => {
  const h = await webFixture(t);
  const parts = ['[Motor-Namen_]'];
  for (let motor = 1; motor <= 32; motor++) parts.push('Motor' + String(motor).padStart(2, '0') + '=Test');
  for (const day of ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']) {
    for (let motor = 1; motor <= 32; motor++) for (let slot = 1; slot <= 8; slot++) {
      parts.push('[Schaltzeit_' + day + '_Motor' + String(motor).padStart(2, '0') + '_Nr' + slot + ']',
        'Richtung=Auf', 'Stunde=--', 'Minute=--', 'Dauer=40', 'Gruppe=1', 'Funktion=Normal');
    }
  }
  parts.push('[Szenarien_]', 'Szenario_5_Kanal_32=105');
  const original = Buffer.from(parts.join('\r\n') + '\r\n');
  const draft = await h.store.importHts(original, 'weekly.hts');
  assert.equal(draft.fields.length, 32); assert.equal(draft.fieldsTruncated, false);
  assert.equal((await h.store.get(draft.id)).fields.length, 32);
  const page = await (await h.request('/?draft=' + draft.id)).text();
  assert.equal((page.match(/name="field_/g) || []).length, 128);
  assert.equal((page.match(/<tr data-channel>/g) || []).length, 32);
  assert(!page.includes('Schaltzeit_So_Motor32_Nr8'));
  assert(!page.includes('Nächste Seite')); assert(!page.includes('Szenario_5_Kanal_32'));
  const token = (await (await h.request('/api/status')).json()).csrfToken;
  const editable = channelFields(draft);
  const first = editable[0], last = editable.find(field => field.number === 32 && field.property === 'name');
  async function save(revision, field, value, page) {
    return h.request('/draft', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({csrf: token, id: draft.id, revision: String(revision), page: String(page), ['field_' + field.id]: value}).toString()});
  }
  assert.equal((await save(0, first, 'Changed', 1)).status, 303);
  const finalPage = await save(1, last, '100', 54);
  assert.equal(finalPage.status, 303);
  const changed = await h.store.get(draft.id);
  assert.equal(changed.changes[first.id], 'Changed'); assert.equal(changed.changes[last.id], '100');
  assert.equal((await save(2, first, first.value, 1)).status, 303);
  const reset = await h.store.get(draft.id);
  assert(!Object.hasOwn(reset.changes, first.id)); assert.equal(reset.changes[last.id], '100');
  assert.deepEqual(Buffer.from(reset.originalBase64, 'base64'), original);
  await assert.rejects(h.store.updateDraft(draft.id, reset.revision, {[draft.fields.at(-1).id]: '50'}), {status: 400});
  const type = editable.find(field => field.number === 1 && field.property === 'type');
  const duration = editable.find(field => field.number === 1 && field.property === 'openSeconds');
  assert.equal(type.value, ''); assert.equal(duration.value, '');
  await assert.rejects(h.store.updateDraft(draft.id, reset.revision, {[duration.id]: '40'}), {status: 400});
  await assert.rejects(h.store.updateDraft(draft.id, reset.revision, {[type.id]: 'group'}), {status: 400});
  await assert.rejects(h.store.updateDraft(draft.id, reset.revision, {[type.id]: 'shutter', [duration.id]: '-1'}), {status: 400});
  const timed = await h.store.updateDraft(draft.id, reset.revision, {[type.id]: 'shutter', [duration.id]: '40.5'});
  assert.equal(timed.changes[duration.id], '40.5');
  const lamp = await h.store.updateDraft(draft.id, timed.revision, {[type.id]: 'switch'});
  assert(!Object.hasOwn(lamp.changes, duration.id));
  const snapshot = await h.store.saveSnapshot({blocks: [{id: 'smn', parsed: [
    {number: 1, name: 'Rollo', type: 1}, {number: 2, name: 'Lampe', type: 2},
    {number: 3, name: 'Gruppe', type: 3}, {number: 4, name: 'Motor 4', type: 1},
    {number: 65, name: 'Szene', type: 1}
  ]}]});
  const live = channelFields(await h.store.draftFromSnapshot(snapshot.id));
  assert.equal(live.length, 8);
  assert.equal(live.find(field => field.number === 1 && field.property === 'type').value, 'shutter');
  assert.equal(live.find(field => field.number === 2 && field.property === 'type').value, 'switch');
});

test('real add-on start keeps MQTT operation and denies local non-Ingress HTTP access', {timeout: 20000}, async t => {
  const peer = await simulator(t), store = await fixture(t), clients = new Set(), publications = [];
  const broker = net.createServer(socket => {
    clients.add(socket); socket.on('error', () => {}); socket.on('close', () => clients.delete(socket));
    let buffer = Buffer.alloc(0);
    socket.on('data', bytes => {
      buffer = Buffer.concat([buffer, bytes]);
      while (buffer.length >= 2) {
        let length = 0, multiplier = 1, offset = 1, byte;
        do { if (offset >= buffer.length) return; byte = buffer[offset++]; length += (byte & 127) * multiplier; multiplier *= 128; } while (byte & 128);
        if (buffer.length < offset + length) return;
        const header = buffer[0], packet = buffer.subarray(offset, offset + length); buffer = buffer.subarray(offset + length);
        const type = header >> 4;
        if (type === 1) socket.write(Buffer.from([0x20, 2, 0, 0]));
        if (type === 8) socket.write(Buffer.from([0x90, 3, packet[0], packet[1], 0]));
        if (type === 12) socket.write(Buffer.from([0xd0, 0]));
        if (type === 3) {
          const topicLength = packet.readUInt16BE(0), qos = (header >> 1) & 3;
          const at = 2 + topicLength;
          publications.push({topic: packet.subarray(2, at).toString(), payload: packet.subarray(at + (qos ? 2 : 0)).toString()});
          if (qos === 1) socket.write(Buffer.from([0x40, 2, packet[at], packet[at + 1]]));
        }
      }
    });
  });
  await new Promise(resolve => broker.listen(0, '127.0.0.1', resolve));
  const launched = Date.now();
  const child = spawn(process.execPath, ['app/app.js'], {cwd: path.join(__dirname, '..'), env: {...process.env,
    heyhost: '127.0.0.1', heyport: String(peer.port), heypin: '1234', mqtthost: '127.0.0.1', mqttport: String(broker.address().port),
    mqttcafile: '', mqttuser: '', mqttpass: '', control_topic_root: 'test/control', state_topic_root: 'test/state',
    debug: 'off', HEYTECH_DATA_DIR: store.directory}, windowsHide: true});
  let output = '';
  child.stdout.on('data', data => { output += data.toString(); }); child.stderr.on('data', data => { output += data.toString(); });
  t.after(async () => {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
    for (const socket of clients) socket.destroy(); await new Promise(resolve => broker.close(resolve));
  });
  await until(() => output.includes('Ingress bereit'), 5000);
  assert.equal((await fetch('http://127.0.0.1:8099/', {headers: IDENTITY})).status, 403);
  await until(() => publications.some(item => item.topic.endsWith('/shutters')), 7000);
  assert(publications.some(item => item.topic.includes('/cover/') && item.topic.endsWith('/config')));
  assert(peer.received.includes('smn')); assert(!peer.received.includes('rhb'));
  // Preserve the existing ten-second startup guard; exercise the real MQTT route afterwards.
  await pause(Math.max(0, launched + 10200 - Date.now()));
  const topic = Buffer.from('test/control/shutter.1'), payload = Buffer.from('down');
  const size = Buffer.alloc(2); size.writeUInt16BE(topic.length);
  const packet = Buffer.concat([size, topic, payload]);
  [...clients][0].write(Buffer.concat([Buffer.from([0x30, packet.length]), packet]));
  await until(() => peer.received.includes('down'));
  assert.deepEqual(peer.received.slice(peer.received.indexOf('rhi'), peer.received.indexOf('rhe') + 1), ['rhi', 'rhb', '1', 'down', 'rhe']);
  assert(!output.includes('Error: Cannot find module'));
});
