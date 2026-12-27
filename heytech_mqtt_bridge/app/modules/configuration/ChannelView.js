'use strict';

const {channelFields, failure} = require('./Store');

async function renderChannels(service, store, token, query, {page, hidden, when, escape}) {
  const status = service.status(), entries = await store.list();
  const draft = query.get('draft') ? await store.get(query.get('draft')) : null;
  if (draft && draft.kind !== 'draft') throw failure('Dies ist kein Entwurf.');
  const fields = draft ? channelFields(draft) : [];
  const value = field => draft.changes[field.id] ?? field.value;
  const changes = fields.filter(field => Object.hasOwn(draft.changes, field.id));
  const numbers = [...new Set(fields.map(field => field.number))];
  const labels = {'': 'Nicht ausgelesen', shutter: 'Rollo', switch: 'Lampe / Schaltgerät'};
  const display = (field, val) => field.property === 'type' ? labels[val] : val || 'Nicht ausgelesen';
  return page('Kanäle',
    '<section class="intro"><div><p class="eyebrow">KANÄLE</p><h1>' + escape(status.host || 'shadow') + '</h1>' +
    '<p>Typ und Laufzeiten der eingerichteten Elemente.</p></div><span class="badge">' + (status.connected ? 'Verbunden' : 'Getrennt') + '</span></section>' +
    '<section class="metrics"><article><small>Modell</small><strong>' + escape(status.model || 'Noch nicht erkannt') + '</strong></article>' +
    '<article><small>Firmware</small><strong>' + escape(status.firmware || 'Noch nicht erkannt') + '</strong></article>' +
    '<article><small>Letzte Antwort</small><strong class="time">' + when(status.lastSuccessfulQuery) + '</strong></article></section>' +
    '<section class="notice"><strong>Geräteschreiben noch gesperrt</strong><p>Typ und getrennte Laufzeiten werden als Entwurf vorbereitet. ' +
    'Der Schreib- und Rücklesepfad ist noch nicht bestätigt. Laufzeiten werden nicht aus Schaltzeiten oder Automatikprogrammen abgeleitet.</p></section>' +
    '<section class="card"><h2>Kanäle aus der Steuerung lesen</h2><p>Während des exklusiven Auslesens werden Bedienbefehle abgewiesen und nicht nachträglich ausgeführt.</p>' +
    '<form method="post" action="read">' + hidden('csrf', token) + '<button ' + (!status.ready || status.busy || status.webReadBusy ? 'disabled' : '') + '>Gerät jetzt auslesen</button></form></section>' +
    '<section class="card"><h2>Gespeicherte Stände</h2><div class="table-scroll"><table><thead><tr><th>Zeitpunkt</th><th>Stand</th><th>Aktionen</th></tr></thead><tbody>' +
    entries.map(entry => '<tr><td>' + when(entry.createdAt) + '</td><td>' + (entry.kind === 'snapshot' ? 'Unvollständiger Geräte-Teilstand · ' + entry.blocks + '/6' : 'Entwurf · ' + escape(entry.filename)) + '</td><td>' +
      (entry.kind === 'snapshot' ? '<a href="download?id=' + entry.id + '&amp;type=snapshot">Herunterladen</a><form method="post" action="snapshot-draft">' + hidden('csrf', token) + hidden('id', entry.id) + '<button class="secondary">Kanäle bearbeiten</button></form>' :
      '<a href="?draft=' + entry.id + '">Kanäle bearbeiten</a> · <a href="download?id=' + entry.id + '&amp;type=draft">Entwurf herunterladen</a>') + '</td></tr>').join('') +
    '</tbody></table></div></section>' +
    '<section class="card"><h2>Kanalnamen aus HEYcontrol übernehmen</h2><p>Die Originaldatei wird unverändert archiviert. Nur eingerichtete Kanalnamen werden übernommen; Schaltzeiten und Automatikprogramme werden nicht bearbeitet. ' +
    'Typ und getrennte Laufzeiten sind aus dieser Datei nicht belegt.</p><form id="import-form" action="import" method="post">' + hidden('csrf', token) +
    '<input id="import-file" type="file" accept=".hts" required><button>Original sichern und Kanäle laden</button></form><p id="import-error" role="alert"></p></section>' +
    (draft ? '<section class="card"><h2>Kanäle · ' + escape(draft.filename) + '</h2><p>Revision ' + draft.revision + ' · ' + numbers.length + ' eingerichtete Kanäle. ' +
      'Angaben bleiben bis zur Freigabe ausschließlich im Entwurf. Leere Laufzeiten bedeuten „nicht ausgelesen“.</p>' +
      (draft.originalBase64 ? '<p><a href="download?id=' + draft.id + '&amp;type=original">Unveränderte Originaldatei herunterladen</a></p>' : '') +
      (!numbers.length ? '<p>Keine eingerichteten Einzelkanäle erkannt.</p>' :
      '<form method="post" action="draft" id="channel-form">' + hidden('csrf', token) + hidden('id', draft.id) + hidden('revision', draft.revision) +
      '<div class="table-scroll"><table><thead><tr><th>Kanal</th><th>Name</th><th>Typ</th><th>Öffnen (s)</th><th>Schließen (s)</th></tr></thead><tbody>' +
      numbers.map(number => {
        const row = fields.filter(field => field.number === number);
        const type = value(row.find(field => field.property === 'type'));
        return '<tr data-channel><td>' + number + '</td>' + row.map(field => '<td>' +
          (field.property === 'type' ? '<select data-channel-type name="field_' + field.id + '">' + Object.entries(labels).map(([id, label]) =>
            '<option value="' + id + '" ' + (value(field) === id ? 'selected' : '') + '>' + label + '</option>').join('') + '</select>' :
            '<input aria-label="Kanal ' + number + ' ' + escape(field.label) + '" name="field_' + field.id + '" value="' + escape(value(field)) + '" ' +
            (field.property === 'name' ? 'maxlength="120"' : 'data-runtime type="number" min="0.1" max="3600" step="0.1" placeholder="Nicht ausgelesen" ' + (type === 'shutter' ? '' : 'disabled')) + '>') + '</td>').join('') + '</tr>';
      }).join('') + '</tbody></table></div><button>Entwurf speichern und vergleichen</button></form>') +
      '<h3>Änderungen</h3>' + (changes.length ? '<ul>' + changes.map(field => '<li>' + escape(field.section + ' · ' + field.label) + ': <del>' + escape(display(field, field.value)) +
      '</del> → <ins>' + escape(display(field, value(field))) + '</ins></li>').join('') + '</ul>' : '<p>Keine Änderungen gespeichert.</p>') +
      '<button disabled>Auf Steuerung übernehmen – noch nicht freigegeben</button></section>' : ''));
}

module.exports = {renderChannels};
