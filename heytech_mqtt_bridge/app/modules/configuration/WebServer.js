'use strict';

const http = require('http');
const fs = require('fs/promises');
const path = require('path');
const {randomBytes, createHmac, timingSafeEqual} = require('crypto');
const {renderChannels} = require('./ChannelView');
const {failure, MAX_FILE} = require('./Store');

const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));

function authorize(req) {
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  if (peer !== '172.30.32.2') throw failure('Zugriff nur über Home Assistant Ingress erlaubt.', 403);
  const id = req.headers['x-remote-user-id'];
  const groups = req.headers['x-remote-user-groups'];
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
      typeof groups !== 'string' || !groups.split(',').map(value => value.trim()).includes('system-admin')) {
    throw failure('Admin-Berechtigung fehlt oder ist nicht nachweisbar. Supervisor 2026.12.0 oder neuer und eine neue Ingress-Sitzung sind erforderlich.', 403);
  }
  const prefix = req.headers['x-forwarded-prefix'] || req.headers['x-ingress-path'];
  if (typeof prefix !== 'string' || !/^\/api\/hassio_ingress\/[a-zA-Z0-9_-]+\/?$/.test(prefix)) {
    throw failure('Gültiger Ingress-Pfad fehlt.', 403);
  }
  return {id, prefix: prefix.replace(/\/$/, '')};
}

class Csrf {
  constructor() { this.secret = randomBytes(32); }
  mac(identity, value) { return createHmac('sha256', this.secret).update(identity.id + '\n' + identity.prefix + '\n' + value).digest('hex'); }
  issue(identity) {
    const value = randomBytes(16).toString('hex') + '.' + (Date.now() + 30 * 60 * 1000);
    return value + '.' + this.mac(identity, value);
  }
  verify(identity, token) {
    if (typeof token !== 'string' || !/^[0-9a-f]{32}\.\d{13}\.[0-9a-f]{64}$/.test(token)) return false;
    const [nonce, expires, mac] = token.split('.');
    if (Number(expires) < Date.now() || Number(expires) > Date.now() + 31 * 60 * 1000) return false;
    return timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(this.mac(identity, nonce + '.' + expires), 'hex'));
  }
}

async function body(req, limit = 2 * MAX_FILE) {
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw failure('Anfrage ist zu groß.', 413);
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw failure('Anfrage ist zu groß.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function page(title, content) {
  return '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + escape(title) + ' · HEYtech</title><link rel="stylesheet" href="assets/style.css">' +
    '<script src="assets/app.js" defer></script></head><body><main><header><span class="brand">HEYtech</span>' +
    '<span class="sub">Steuerung · Sicherungen · Entwürfe</span></header>' + content + '</main></body></html>';
}
const hidden = (name, value) => '<input type="hidden" name="' + escape(name) + '" value="' + escape(value) + '">';
const when = timestamp => timestamp ? escape(new Date(timestamp).toLocaleString('de-DE', {timeZone: 'Europe/Berlin'})) : 'Noch keine erfolgreiche Abfrage';

function createWebServer({service, store, authorizeRequest = authorize}) {
  const csrf = new Csrf();
  const server = http.createServer(async (req, res) => {
    const headers = {
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'self'; base-uri 'none'",
      'X-Frame-Options': 'SAMEORIGIN'
    };
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    let url;
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    req.on('aborted', () => abort.abort());
    req.setTimeout(15000, () => { abort.abort(); req.destroy(); });
    function json(status, data) { res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(data)); }
    function redirect(id, extra = {}) {
      const query = id ? '?' + new URLSearchParams({draft: id, ...extra}).toString() : '';
      res.writeHead(303, {Location: './' + query}); res.end();
    }
    try {
      const identity = authorizeRequest(req);
      if (!req.url.startsWith('/') || req.url.startsWith('//')) throw failure('Ungültiger Anfragepfad.');
      url = new URL(req.url, 'http://ingress.invalid');
      if (req.method === 'GET') {
        if (url.pathname === '/') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.end(await renderChannels(service, store, csrf.issue(identity), url.searchParams, {page, hidden, when, escape}));
        }
        if (url.pathname === '/api/status') return json(200, {status: service.status(), csrfToken: csrf.issue(identity), writableBlocks: []});
        const assets = {'/assets/style.css': ['style.css', 'text/css'], '/assets/app.js': ['app.js', 'application/javascript']};
        if (assets[url.pathname]) {
          const [name, type] = assets[url.pathname];
          res.setHeader('Content-Type', type + '; charset=utf-8');
          return res.end(await fs.readFile(path.join(__dirname, '../../web', name)));
        }
        if (url.pathname === '/download') {
          const item = await store.get(url.searchParams.get('id'));
          const type = url.searchParams.get('type');
          let bytes, extension = 'json';
          if (type === 'original' && item.kind === 'draft' && item.originalBase64) {
            bytes = Buffer.from(item.originalBase64, 'base64'); extension = 'hts';
          } else if ((type === 'snapshot' && item.kind === 'snapshot') || (type === 'draft' && item.kind === 'draft')) {
            bytes = Buffer.from(JSON.stringify(item, null, 2));
          } else throw failure('Downloadtyp nicht verfügbar.', 404);
          res.writeHead(200, {'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="heytech-' + item.id + '.' + extension + '"'});
          return res.end(bytes);
        }
        throw failure('Seite nicht gefunden.', 404);
      }
      if (req.method !== 'POST') throw failure('HTTP-Methode nicht erlaubt.', 405);
      if (req.headers['sec-fetch-site'] === 'cross-site') throw failure('Seitenfremde Anfrage abgewiesen.', 403);
      const raw = await body(req, url.pathname === '/import' ? MAX_FILE : 2 * MAX_FILE);
      let params;
      if (url.pathname === '/import') params = new URLSearchParams();
      else if ((req.headers['content-type'] || '').startsWith('application/x-www-form-urlencoded')) params = new URLSearchParams(raw.toString('utf8'));
      else if ((req.headers['content-type'] || '').startsWith('application/json')) {
        let data;
        try { data = JSON.parse(raw.toString('utf8')); } catch (_) { throw failure('Ungültige JSON-Anfrage.'); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw failure('Ungültige Anfrage.');
        params = new URLSearchParams(Object.entries(data).map(([key, value]) => [key, String(value)]));
      } else throw failure('Nicht unterstütztes Anfrageformat.', 415);
      if (!csrf.verify(identity, req.headers['x-csrf-token'] || params.get('csrf'))) throw failure('CSRF-Prüfung fehlgeschlagen. Bitte die Seite neu laden.', 403);
      if (url.pathname === '/read' || url.pathname === '/api/read') {
        const snapshot = await service.read(abort.signal);
        if (url.pathname.startsWith('/api/')) return json(200, {id: snapshot.id, completeBackup: false, supportedReadComplete: snapshot.supportedReadComplete});
        return redirect();
      }
      if (url.pathname === '/import') {
        if (req.headers['content-type'] !== 'application/octet-stream') throw failure('Ungültiger Dateiimport.', 415);
        let filename;
        try { filename = decodeURIComponent(req.headers['x-file-name'] || ''); } catch (_) { throw failure('Ungültiger Dateiname.'); }
        const draft = await store.importHts(raw, filename);
        return json(201, {id: draft.id, formatValidated: false});
      }
      if (url.pathname === '/draft') {
        const changes = {};
        for (const [key, value] of params) if (key.startsWith('field_')) changes[key.slice(6)] = value;
        const draft = await store.updateDraft(params.get('id'), Number(params.get('revision')), changes);
        return redirect(draft.id);
      }
      if (url.pathname === '/snapshot-draft') return redirect((await store.draftFromSnapshot(params.get('id'))).id);
      if (url.pathname === '/apply' || url.pathname === '/api/apply') await service.apply();
      throw failure('Endpunkt nicht gefunden.', 404);
    } catch (error) {
      const status = error.status || 500;
      const message = status === 500 ? 'Interner Fehler. Es wurde kein Schreibvorgang freigegeben.' : error.message;
      if (res.destroyed || res.writableEnded) return;
      if (url?.pathname.startsWith('/api/') || url?.pathname === '/import') return json(status, {error: message, snapshotId: error.snapshotId || null});
      res.writeHead(status, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(page('Hinweis', '<section class="card"><h1>Vorgang nicht abgeschlossen</h1><p role="alert">' + escape(message) + '</p><p><a href="./">Zurück zur Übersicht</a></p></section>'));
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 20000;
  return server;
}

module.exports = {authorize, Csrf, createWebServer, escape};
