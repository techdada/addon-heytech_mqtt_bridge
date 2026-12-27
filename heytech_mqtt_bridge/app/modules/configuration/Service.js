'use strict';

const {READ_BLOCKS, UNVERIFIED_BLOCKS, readBlock} = require('./Protocol');
const {failure} = require('./Store');

class ConfigurationService {
  constructor(controller, store, options = {}) {
    this.controller = controller;
    this.store = store;
    this.timeout = options.timeout || 10000;
    this.busy = false;
  }
  status() { return {...this.controller.getConfigurationStatus(), webReadBusy: this.busy}; }
  async read(signal) {
    if (this.busy) throw failure('Ein Auslesevorgang läuft bereits.', 409);
    this.busy = true;
    let persisting = false;
    const snapshot = {schema: 'heytech-read-snapshot/v1', source: 'device', blocks: [],
      device: this.status(), supportedReadComplete: false, completeBackup: false,
      unsupported: UNVERIFIED_BLOCKS, encodingNote: 'Originalbytes erhalten; Kodierung erkannt, noch nicht mit Anlagenmitschnitt validiert.'};
    try {
      await this.controller.runConfigurationSession(async session => {
        for (const block of READ_BLOCKS) {
          snapshot.blocks.push(await readBlock(this.controller, session, block, {signal, timeout: this.timeout}));
        }
        const count = snapshot.blocks.find(block => block.id === 'smc').parsed;
        const positions = snapshot.blocks.find(block => block.id === 'sop').parsed;
        if (positions.length < count) throw new Error('Positionsantwort enthält weniger Kanäle als die Modellantwort angibt.');
        snapshot.device.model = snapshot.blocks.find(block => block.id === 'smo').parsed;
        snapshot.device.firmware = snapshot.blocks.find(block => block.id === 'sfi').parsed;
        snapshot.device.channels = count;
        snapshot.supportedReadComplete = true;
      });
      persisting = true;
      return await this.store.saveSnapshot(snapshot);
    } catch (error) {
      if (persisting) throw failure('Der gelesene Teilstand konnte nicht gespeichert werden.', 507);
      if (snapshot.blocks.length) {
        const partial = await this.store.saveSnapshot({...snapshot, error: error.message});
        throw Object.assign(failure('Auslesen unvollständig: ' + error.message + ' Teilstand wurde gespeichert.', 502), {snapshotId: partial.id});
      }
      throw failure(error.message, /beschäftigt|initialisiert|gesperrt/.test(error.message) ? 409 : 502);
    } finally { this.busy = false; }
  }
  async apply() {
    // Neither imported files nor user-controlled flags can unlock this path.
    throw failure('Schreiben gesperrt: Für dieses Modell und diese Firmware fehlen validierte Parameterformate, ein echter HEYcontrol-Export und die Rückleseprüfung. Es wurden keine Gerätedaten geschrieben.', 423);
  }
}

module.exports = {ConfigurationService};
