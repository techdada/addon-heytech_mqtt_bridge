const mqtt = require('mqtt');
const fs = require('fs');
const EventEmitter = require('events');
const {createHash} = require('crypto');

class MqttHandler extends EventEmitter {
  constructor(options) {
    super();
    this.mqttClient = null;
    this.config = options.config;
    this.eventHandler = options.handler;
    this.eventHandler.setCommunicator(this);
    this.discoveryPrefix = this.config.discovery_prefix || 'homeassistant';
    this.discoveryId = 'heytech_' + createHash('sha256')
      .update(this.config.state_topic_root + '\n' + this.config.control_topic_root).digest('hex').slice(0, 16);
    this.discoveryTopicRoot = this.discoveryPrefix + '/cover/' + this.discoveryId + '/';
    this.discoveryStateTopic = this.config.state_topic_root + '/homeassistant/shutters';
    this.sensorStateTopic = this.config.state_topic_root + '/homeassistant/sensors';
    this.sensorTopicRoot = this.discoveryPrefix + '/sensor/' + this.discoveryId + '/';
    this.binarySensorTopicRoot = this.discoveryPrefix + '/binary_sensor/' + this.discoveryId + '/';
    this.discoveryTopicRoots = [this.discoveryTopicRoot, this.sensorTopicRoot, this.binarySensorTopicRoot];
    this.availabilityTopic = this.config.state_topic_root + '/homeassistant/availability';
    this.shutterInventory = null;
    this.shutterSnapshot = null;
    this.sensorInventory = null;
    this.sensorSnapshot = null;
    this.controllerConfirmed = false;
    this.unansweredSince = null;
    this.availabilityTimer = null;
    this.lastAvailability = null;
    this.availabilityGrace = 60000;
    this.discoveryConfigs = new Map();
    this.publishedDiscovery = new Map();
    this.knownDiscoveryTopics = new Set();
    this.log = {};
    this.log.debug = function (text) {}; //console.log;
    this.log.info = function (text) { console.info(new Date() + " INFO: " +text); };
    this.log.warn = function (text) { console.log(new Date() + " WARN: " + text); };
    this.log.error = function (text) { console.log(new Date() + " ERROR: " + text); }; //function (text) { console.error(new Date() + text); };


    this.on('message',this.publishMessage);
    this.eventHandler.on('connection', connected => {
      if (!connected) this.expectControllerResponse();
      this.publishAvailability();
    });
    this.eventHandler.on('request', () => this.expectControllerResponse());
    this.eventHandler.on('response', () => {
      this.controllerConfirmed = true;
      this.unansweredSince = null;
      clearTimeout(this.availabilityTimer);
      this.availabilityTimer = null;
      this.publishAvailability();
    });
    //console.log(options);
  }

  publishMessage(suffix,message) {
    if (suffix === 'sensors') {
      try {
        const inventory = JSON.parse(message);
        if (inventory && typeof inventory === 'object' && !Array.isArray(inventory)) {
          this.sensorInventory = this.validSensors(inventory);
          this.sensorSnapshot = JSON.stringify(this.sensorInventory);
          this.syncDiscovery();
          this.publishDiscoverySnapshot();
          this.publishAvailability();
        }
      } catch (error) {
        this.log.error('Invalid sensor inventory for discovery: ' + error.message);
      }
    }
    if (suffix === 'shutters') {
      try {
        const inventory = JSON.parse(message);
        if (inventory && typeof inventory === 'object' && !Array.isArray(inventory)) {
          this.shutterInventory = inventory;
          this.shutterSnapshot = message;
          this.syncDiscovery();
          this.publishDiscoverySnapshot();
          this.publishAvailability();
        }
      } catch (error) {
        this.log.error('Invalid shutter inventory for discovery: ' + error.message);
      }
    }
    const topic = this.config.state_topic_root + '/' + suffix;
    try {
      if (this.mqttClient) this.mqttClient.publish(topic, message);
    } catch (error) {
      this.log.error('MQTT publish failed: ' + error.message);
    }
  }

  publishRetained(topic, message, callback = () => {}) {
    if (!this.mqttClient || !this.mqttClient.connected) return false;
    try {
      this.mqttClient.publish(topic, message, {retain: true, qos: 1}, error => {
        if (error) this.log.error('MQTT discovery publish failed: ' + error.message);
        callback(error);
      });
      return true;
    } catch (error) {
      this.log.error('MQTT discovery publish failed: ' + error.message);
      callback(error);
      return false;
    }
  }

  syncDiscovery(force = false) {
    // An empty, fully read inventory is authoritative; no inventory yet is not.
    if (this.shutterInventory === null && this.sensorInventory === null) return;
    const configs = new Map();
    for (const [id, shutter] of Object.entries(this.shutterInventory || {})) {
      if (!shutter || !/^\d+$/.test(id) || Number(id) !== shutter.number ||
          !Number.isInteger(shutter.number) || shutter.number < 1 || shutter.number > 64 ||
          typeof shutter.name !== 'string' || !shutter.name.trim() ||
          /(Motor [0-9]+)|([0-9]+ LEER)/.test(shutter.name)) continue;
      const channel = String(shutter.number);
      const commandTopic = this.config.control_topic_root + '/shutter.' + channel;
      configs.set(this.discoveryTopicRoot + 'shutter_' + channel + '/config', JSON.stringify({
        name: shutter.name.trim(),
        unique_id: this.discoveryId + '_shutter_' + channel,
        device_class: 'shutter',
        device: {
          identifiers: [this.discoveryId],
          name: 'HEYtech Rollladensteuerung',
          manufacturer: 'HEYtech'
        },
        command_topic: commandTopic,
        payload_open: 'up',
        payload_close: 'down',
        payload_stop: 'stop',
        set_position_topic: commandTopic,
        set_position_template: '{{ position | int }}percent',
        position_topic: this.discoveryStateTopic,
        position_template: "{{ value_json['" + id + "']['state'] }}",
        position_closed: 0,
        position_open: 100,
        availability_topic: this.availabilityTopic,
        payload_available: 'ONLINE',
        payload_not_available: 'OFFLINE',
        retain: false,
        // Physical wall switches can invalidate the last reported position.
        // HA maps this to assumed_state, keeping both direction buttons usable.
        optimistic: true
      }));
    }
    for (const [id, sensor] of Object.entries(this.sensorInventory || {})) {
      const binary = typeof sensor.state === 'boolean';
      const config = {
        name: sensor.name,
        unique_id: this.discoveryId + '_sensor_' + id,
        device: {identifiers: [this.discoveryId], name: 'HEYtech Rollladensteuerung', manufacturer: 'HEYtech'},
        state_topic: this.sensorStateTopic,
        value_template: binary
          ? "{{ 'ON' if value_json['" + id + "']['state'] else 'OFF' }}"
          : "{{ value_json['" + id + "']['state'] }}",
        availability_topic: this.availabilityTopic,
        payload_available: 'ONLINE',
        payload_not_available: 'OFFLINE'
      };
      if (binary) {
        config.payload_on = 'ON';
        config.payload_off = 'OFF';
        if (id === 'rain') config.device_class = 'moisture';
        if (id === 'alarm') config.device_class = 'problem';
      } else {
        config.state_class = 'measurement';
        if (id.startsWith('temp_')) {
          config.device_class = 'temperature'; config.unit_of_measurement = '°C';
        } else if (id === 'humidity') {
          config.device_class = 'humidity'; config.unit_of_measurement = '%';
        } else if (id.startsWith('wind_')) {
          config.device_class = 'wind_speed'; config.unit_of_measurement = 'km/h';
        } else if (id.startsWith('bri_') && !id.includes('byte')) {
          config.device_class = 'illuminance'; config.unit_of_measurement = 'lx';
        } else if (id.includes('byte')) config.entity_category = 'diagnostic';
      }
      configs.set((binary ? this.binarySensorTopicRoot : this.sensorTopicRoot) + id + '/config', JSON.stringify(config));
    }
    this.discoveryConfigs = configs;
    if (!this.mqttClient || !this.mqttClient.connected) return;
    for (const topic of this.knownDiscoveryTopics) {
      if (this.hasInventoryForTopic(topic) && !configs.has(topic)) this.removeDiscovery(topic);
    }
    for (const [topic, payload] of configs) {
      if (!force && this.publishedDiscovery.get(topic) === payload) continue;
      this.knownDiscoveryTopics.add(topic);
      this.publishedDiscovery.set(topic, payload);
      this.publishRetained(topic, payload, error => {
        if (error) this.publishedDiscovery.delete(topic);
      });
    }
  }

  validSensors(inventory) {
    const sensors = {};
    for (const [id, sensor] of Object.entries(inventory)) {
      if (!/^[a-z][a-z0-9_]*$/.test(id) || !sensor || sensor.present === false ||
          typeof sensor.name !== 'string' || !sensor.name.trim()) continue;
      const state = sensor.state;
      if (typeof state === 'boolean') sensors[id] = {...sensor};
      else if ((typeof state === 'number' || typeof state === 'string') &&
          String(state).trim() !== '' && Number.isFinite(Number(state))) {
        sensors[id] = {...sensor, state: Number(state)};
      }
    }
    return sensors;
  }

  hasInventoryForTopic(topic) {
    return topic.startsWith(this.discoveryTopicRoot)
      ? this.shutterInventory !== null : this.sensorInventory !== null;
  }

  removeDiscovery(topic) {
    this.publishRetained(topic, '', error => {
      if (!error) {
        this.knownDiscoveryTopics.delete(topic);
        this.publishedDiscovery.delete(topic);
      }
    });
  }

  publishDiscoverySnapshot() {
    if (this.shutterSnapshot !== null) this.publishRetained(this.discoveryStateTopic, this.shutterSnapshot);
    if (this.sensorSnapshot !== null) this.publishRetained(this.sensorStateTopic, this.sensorSnapshot);
  }

  expectControllerResponse() {
    if (this.unansweredSince === null) this.unansweredSince = Date.now();
    const remaining = this.availabilityGrace - (Date.now() - this.unansweredSince);
    if (this.availabilityTimer !== null) return;
    this.availabilityTimer = setTimeout(() => {
      this.availabilityTimer = null;
      this.publishAvailability();
      // A silent, still-open socket is not a responsive controller. Queue new
      // commands and let the existing reconnect mechanism recover it.
      if (this.eventHandler.connected && typeof this.eventHandler.onDisconnected === 'function') {
        this.eventHandler.onDisconnected(new Error('Controller response timeout (60 seconds)'));
      }
    // Once unavailable, give each reconnect probe a reply window without
    // resetting the original outage or advertising the device as online.
    }, remaining > 0 ? remaining : 10000);
  }

  publishAvailability(force = false) {
    if (!this.mqttClient || !this.mqttClient.connected) return;
    const hasInventory = this.shutterInventory !== null || this.sensorInventory !== null;
    const withinGrace = this.unansweredSince !== null && Date.now() - this.unansweredSince < this.availabilityGrace;
    const online = hasInventory && this.controllerConfirmed &&
      (withinGrace || (this.unansweredSince === null && this.eventHandler.connected));
    const payload = online ? 'ONLINE' : 'OFFLINE';
    if (!force && this.lastAvailability === payload) return;
    this.lastAvailability = payload;
    this.publishRetained(this.availabilityTopic, payload, error => {
      if (error) this.lastAvailability = null;
    });
  }

  shutdown() {
    clearTimeout(this.availabilityTimer);
    this.availabilityTimer = null;
  }

  handleDiscoveryMessage(topic, message) {
    if (topic === 'homeassistant/status') {
      if (message.toString() === 'online') {
        this.syncDiscovery(true);
        this.publishDiscoverySnapshot();
        this.publishAvailability(true);
      }
      return true;
    }
    if (!this.discoveryTopicRoots.some(root => topic.startsWith(root)) || !topic.endsWith('/config')) return false;
    if (message.length === 0) {
      this.knownDiscoveryTopics.delete(topic);
      this.publishedDiscovery.delete(topic);
    } else {
      this.knownDiscoveryTopics.add(topic);
      if (this.hasInventoryForTopic(topic) && !this.discoveryConfigs.has(topic)) this.removeDiscovery(topic);
    }
    return true;
  }

  processMessage(topic,message) {
    if (message.length > 4096) { this.log.warn('Oversized MQTT command ignored'); return; }
    const rolloId = topic.split('/').pop();
    const plain = message.toString();
    let command;
    try { command = JSON.parse(plain); } catch (_) { command = plain; }
    // Preserve plain commands and JSON action objects; never retry a failed handler.
    if (typeof command !== 'string' && (!command || typeof command !== 'object' || Array.isArray(command) || typeof command.action !== 'string')) return;
    try {
      this.eventHandler.emit('message', rolloId, command);
    } catch (error) {
      this.log.error('Command handler failed: ' + error.message);
    }
  }

  connect() {
    if (this.mqttClient !== null) return;
    let proto = 'mqtt://';
    var opts = {};
    opts.will = {topic: this.availabilityTopic, payload: 'OFFLINE', retain: true, qos: 1};
    // Connect mqtt with credentials (in case of needed, otherwise we can omit 2nd param)
    if ((this.config.cafile !== undefined) && (this.config.cafile.length > 0 )) {
      opts.ca = [  fs.readFileSync(this.config.cafile) ];
      proto = 'mqtts://';
    }
    if ((this.config.user !== undefined) && (this.config.user.length > 0)){
      if (this.config.pass === undefined) this.config.pass = "";
      opts.username = this.config.user;
      opts.password = this.config.pass;
    }

    if (( this.config.port !== undefined ) && (this.config.port > 0)) {
      opts.port = this.config.port;
    }

    this.mqttClient = mqtt.connect(proto + this.config.host, opts);


    // Mqtt error callback
    this.mqttClient.on('error', (err) => {
      this.log.error("MqttClient: "+err);
    });

    // Connection callback
    this.mqttClient.on('connect', () => {
      this.log.info('mqtt client connected');
      this.mqttClient.subscribe('homeassistant/status', {qos: 0});
      for (const root of this.discoveryTopicRoots) this.mqttClient.subscribe(root + '+/config', {qos: 1});
      this.sendMessage("ONLINE");
      this.syncDiscovery(true);
      this.publishDiscoverySnapshot();
      this.publishAvailability(true);
    });

    // mqtt subscriptions
    this.log.info("subscribing to "+this.config.control_topic_root+'/#');
    this.mqttClient.subscribe(this.config.control_topic_root + '/#', {qos: 0});

    this.mqttClient.on('message', (topic, message) => {
      if (!this.handleDiscoveryMessage(topic, message)) this.processMessage(topic, message);
    });

    this.mqttClient.on('close', () => {
      console.log(`mqtt client disconnected`);
    });
  }

  // Sends a mqtt message to topic: mytopic
  sendMessage(message) {
    try {
      if (this.mqttClient) this.mqttClient.publish(this.config.state_topic_root, message);
    } catch (error) {
      this.log.error('MQTT publish failed: ' + error.message);
    }
  }



}

module.exports = MqttHandler;
