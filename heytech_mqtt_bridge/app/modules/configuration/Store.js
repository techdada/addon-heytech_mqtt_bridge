'use strict';

const fs = require('fs/promises');
const path = require('path');
const {randomUUID} = require('crypto');
const {decode, digest} = require('./Protocol');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_FILE = 1024 * 1024;
const MAX_STORED = 8 * MAX_FILE;
function failure(message, status = 400) { return Object.assign(new Error(message), {status}); }

function channelFields(draft) {
  const channels = draft.channels || draft.fields.filter(field => field.section === 'Motor-Namen_' && /^Motor\d{2}$/.test(field.key))
    .map(field => ({number: Number(field.key.slice(5)), name: field.value, type: null}));
  return channels.filter(channel => channel.number >= 1 && channel.number <= 64 &&
    (channel.type === null || [1, 2].includes(channel.type)) && channel.name.trim() &&
    !/^(?:Motor\s+\d+|\d+\s+LEER)$/i.test(channel.name.trim())).flatMap(channel => [
    {property: 'name', label: 'Name', value: channel.name.trim()},
    {property: 'type', label: 'Typ', value: channel.type === 1 ? 'shutter' : channel.type === 2 ? 'switch' : ''},
    {property: 'openSeconds', label: 'Öffnen (s)', value: ''},
    {property: 'closeSeconds', label: 'Schließen (s)', value: ''}
  ].map(field => ({...field, id: 'channel_' + channel.number + '_' + field.property,
    section: 'Kanal ' + channel.number, number: channel.number})));
}

function fieldsFromText(bytes) {
  const {text, encoding} = decode(bytes);
  if (text.includes('\0')) return {encoding, fields: [], opaque: true};
  let section = '';
  const fields = [];
  const seen = new Set();
  for (const [index, line] of text.split(/\r\n|\n|\r/).entries()) {
    if (/^\s*\[.*\]\s*$/.test(line)) {
      section = line.trim().slice(1, -1);
      continue;
    }
    const match = /^([^=;#\r\n]{1,100})=(.*)$/.exec(line);
    if (match && section === 'Motor-Namen_' && /^Motor\d{2}$/.test(match[1].trim())) {
      const number = Number(match[1].trim().slice(5));
      if (number < 1 || number > 64) continue;
      if (seen.has(number)) throw failure('Doppelter Kanalname im Import. Es wurde nichts gespeichert.');
      seen.add(number);
      fields.push({id: 'line_' + index, section, key: match[1].trim(), value: match[2]});
    }
  }
  return {encoding, fields, fieldsTruncated: false, opaque: !fields.length};
}

class Store {
  constructor(directory = '/data/heytech-config') { this.directory = directory; this.lock = Promise.resolve(); }
  async init() { await fs.mkdir(this.directory, {recursive: true, mode: 0o700}); }
  filename(id) {
    if (!ID.test(id || '')) throw failure('Ungültige Datei-ID.', 404);
    return path.join(this.directory, id + '.json');
  }
  async get(id) {
    try {
      const filename = this.filename(id);
      const stat = await fs.lstat(filename);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_STORED) throw failure('Ungültige gespeicherte Datei.');
      return JSON.parse(await fs.readFile(filename, 'utf8'));
    } catch (error) { if (error.code === 'ENOENT') throw failure('Datei nicht gefunden.', 404); throw error; }
  }
  async list() {
    await this.init();
    const files = (await fs.readdir(this.directory)).filter(name => ID.test(name.replace(/\.json$/, '')) && name.endsWith('.json'));
    const entries = [];
    for (const file of files) {
      const item = await this.get(file.slice(0, -5));
      entries.push({id: item.id, kind: item.kind, createdAt: item.createdAt, revision: item.revision,
        filename: item.filename, blocks: item.blocks?.length || 0, error: item.error || null});
    }
    return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async write(item, create = false) {
    await this.init();
    if (create && (await this.list()).length >= 200) throw failure('Ablage voll: maximal 200 Teilstände und Entwürfe.', 507);
    const target = this.filename(item.id), temp = target + '.' + randomUUID() + '.tmp';
    const serialized = JSON.stringify(item, null, 2);
    if (Buffer.byteLength(serialized) > MAX_STORED) throw failure('Die aufbereitete Datei überschreitet 8 MiB. Es wurde nichts gespeichert.', 413);
    try {
      await fs.writeFile(temp, serialized, {flag: 'wx', mode: 0o600});
      await fs.rename(temp, target);
    } finally { await fs.unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    return item;
  }
  async saveSnapshot(snapshot) {
    return this.write({...snapshot, id: randomUUID(), kind: 'snapshot', createdAt: new Date().toISOString(),
      completeBackup: false}, true);
  }
  async importHts(bytes, filename) {
    if (!bytes.length || bytes.length > MAX_FILE) throw failure('Die Importdatei muss zwischen 1 Byte und 1 MiB groß sein.');
    if (!/\.hts$/i.test(filename) || filename.length > 160) throw failure('Bitte eine .hts-Datei auswählen.');
    const parsed = fieldsFromText(bytes);
    return this.write({id: randomUUID(), kind: 'draft', createdAt: new Date().toISOString(), revision: 0,
      source: 'import', filename: path.basename(filename), originalBase64: bytes.toString('base64'),
      originalSha256: digest(bytes), formatValidated: false, completeBackup: false, ...parsed, changes: {}}, true);
  }
  async draftFromSnapshot(id) {
    const snapshot = await this.get(id);
    if (snapshot.kind !== 'snapshot') throw failure('Dies ist kein Geräte-Teilstand.');
    const channels = snapshot.blocks.find(block => block.id === 'smn')?.parsed || [];
    return this.write({id: randomUUID(), kind: 'draft', createdAt: new Date().toISOString(), revision: 0,
      source: 'snapshot', baselineId: snapshot.id, device: snapshot.device, filename: 'Geräte-Teilstand',
      channels,
      formatValidated: false, completeBackup: false,
      fields: channels.map(channel => ({id: 'channel_' + channel.number, section: 'Kanal ' + channel.number,
        key: 'Name', value: channel.name})), changes: {}}, true);
  }
  async updateDraft(id, revision, changes) {
    const previous = this.lock;
    let release;
    this.lock = new Promise(resolve => { release = resolve; });
    await previous;
    try {
      const draft = await this.get(id);
      if (draft.kind !== 'draft') throw failure('Nur Entwürfe sind bearbeitbar.');
      if (!Number.isInteger(revision) || revision !== draft.revision) throw failure('Dieser Entwurf wurde in einem anderen Tab geändert. Bitte neu laden.', 409);
      const editable = channelFields(draft);
      const keys = new Map(editable.map(field => [field.id, field]));
      const result = {...draft.changes};
      for (const [key, value] of Object.entries(changes)) {
        if (!keys.has(key) || typeof value !== 'string' || value.length > 512 || /[\r\n\x00]/.test(value)) {
          throw failure('Ungültiger Feldwert im Entwurf.');
        }
        const field = keys.get(key);
        if (field.property === 'type' && !['', 'shutter', 'switch'].includes(value)) throw failure('Ungültiger Kanaltyp.');
        if (field.property === 'name' && (!value.trim() || value.length > 120 || /[,\x00-\x1f\x7f]/.test(value))) throw failure('Ungültiger Kanalname.');
        if (field.property.endsWith('Seconds') && value !== '' &&
            (!/^\d{1,4}(?:\.\d)?$/.test(value) || Number(value) <= 0 || Number(value) > 3600)) {
          throw failure('Laufzeiten müssen zwischen 0,1 und 3600 Sekunden liegen.');
        }
        if (value !== keys.get(key).value) result[key] = value;
        else delete result[key];
      }
      for (const field of editable.filter(field => field.property.endsWith('Seconds'))) {
        const typeId = 'channel_' + field.number + '_type';
        const type = result[typeId] ?? keys.get(typeId).value;
        if (type !== 'shutter') {
          if (Object.hasOwn(changes, field.id) && changes[field.id] !== '') throw failure('Laufzeiten sind nur für Rollläden vorgesehen.');
          delete result[field.id];
        }
      }
      return await this.write({...draft, changes: result, revision: draft.revision + 1, updatedAt: new Date().toISOString()});
    } finally { release(); }
  }
}

module.exports = {Store, fieldsFromText, channelFields, failure, MAX_FILE};
