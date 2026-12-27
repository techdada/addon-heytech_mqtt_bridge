'use strict';

const {createHash} = require('crypto');

const READ_BLOCKS = Object.freeze([
  {id: 'smo', name: 'Modell'}, {id: 'sfi', name: 'Firmware'},
  {id: 'smc', name: 'Kanalanzahl'}, {id: 'smn', name: 'Kanalnamen und Kanalarten'},
  {id: 'sop', name: 'Öffnungspositionen'}, {id: 'skd', name: 'Sensor- und Klimawerte'}
]);

// Only channel setup is in scope. Scheduling and automation programs are not
// implemented; unknown original data remains in archived import bytes.
const UNVERIFIED_BLOCKS = Object.freeze([
  ['Kanalname ändern', null], ['Kanaltyp ändern', null],
  ['Laufzeit öffnen', null], ['Laufzeit schließen', null]
].map(([name, command]) => ({name, command, readable: false, writable: false,
  reason: 'Modell-/Firmwarefreigabe, vollständiges Antwortformat und Rückleseprüfung fehlen.'})));

function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

function decode(bytes) {
  try { return {text: new TextDecoder('utf-8', {fatal: true}).decode(bytes), encoding: 'utf-8/ascii'}; }
  catch (_) { return {text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252'}; }
}

function validate(id, payload) {
  const text = payload.trim();
  if (id === 'smo') {
    if (!text || text.length > 120 || /[\x00-\x1f]/.test(text)) throw new Error('Ungültige Modellantwort.');
    return text.replace(/^HEYtech\s+/, '');
  }
  if (id === 'sfi') {
    if (!/^[0-9][a-zA-Z0-9 ._-]{0,40}$/.test(text)) throw new Error('Unverstandene Firmwareantwort.');
    return text;
  }
  if (id === 'smc') {
    if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 64) throw new Error('Unverstandene Kanalanzahl.');
    return Number(text);
  }
  if (id === 'smn') {
    const records = [...payload.matchAll(/(\d{2}),([^,\r\n]*),([1-4]),/g)];
    if (!records.length) throw new Error('Kanalliste enthält keine verstandenen Einträge.');
    if (payload.replace(/\d{2},[^,\r\n]*,[1-4],/g, '').trim()) {
      throw new Error('Kanalliste enthält unverstandene Einträge.');
    }
    const numbers = new Set();
    return records.map(match => {
      const number = Number(match[1]);
      if (number < 1 || number > 69 || numbers.has(number)) throw new Error('Ungültiger oder doppelter Kanal.');
      numbers.add(number);
      return {number, name: match[2].trim(), type: Number(match[3])};
    });
  }
  const values = text.replace(/,$/, '').split(',');
  if (values.some(value => value.trim() === '' || !Number.isFinite(Number(value)))) {
    throw new Error('Unvollständige oder unverstandene numerische Antwort.');
  }
  if (id === 'sop' && (values.length < 1 || values.length > 64 || values.some(value => Number(value) < 0 || Number(value) > 100))) {
    throw new Error('Ungültige Positionsantwort.');
  }
  if (id === 'skd' && values.length < 16) throw new Error('Unvollständige Klimaantwort.');
  return values.map(Number);
}

function readBlock(controller, session, block, {signal, timeout = 10000} = {}) {
  if (!READ_BLOCKS.some(item => item.id === block.id)) return Promise.reject(new Error('Leseblock nicht freigegeben.'));
  return new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0), done = false;
    const socket = controller.socket;
    const start = Buffer.from('start_' + block.id), end = Buffer.from('ende_' + block.id);
    function finish(error, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      controller.off('transportData', receive);
      controller.off('connection', connection);
      socket?.off('close', closed);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(result);
    }
    function abort() { finish(new Error('Auslesen wurde abgebrochen.')); }
    function connection(connected) { if (!connected) finish(new Error('Verbindung beim Auslesen abgebrochen.')); }
    function closed() { finish(new Error('Transport beim Auslesen geschlossen.')); }
    function receive(chunk) {
      if (done) return;
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length > 131072) return finish(new Error('Antwort überschreitet die zulässige Größe.'));
      const from = bytes.indexOf(start);
      if (from < 0) return;
      const to = bytes.indexOf(end, from + start.length);
      if (to < 0) return;
      if (block.id === 'smn' && !/^\s*start_sti/.test(bytes.subarray(to + end.length).toString('latin1'))) return;
      try {
        const raw = bytes.subarray(from, to + end.length);
        const decoded = decode(raw);
        const payload = decode(bytes.subarray(from + start.length, to)).text;
        finish(null, {id: block.id, name: block.name, receivedAt: new Date().toISOString(),
          encoding: decoded.encoding, text: decoded.text, parsed: validate(block.id, payload),
          rawBase64: raw.toString('base64'), sha256: digest(raw), validation: 'Antwortformat geprüft; kein vollständiger Parameterblock'});
      } catch (error) { finish(error); }
    }
    const timer = setTimeout(() => finish(new Error('Zeitüberschreitung beim Lesen von ' + block.name + '.')), timeout);
    controller.on('transportData', receive);
    controller.on('connection', connection);
    socket?.on('close', closed);
    signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) return abort();
    try { session.send(block.id + '\r'); } catch (error) { finish(error); }
  });
}

module.exports = {READ_BLOCKS, UNVERIFIED_BLOCKS, digest, decode, readBlock};
