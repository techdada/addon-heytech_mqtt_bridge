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
    this.availabilityTopic = this.config.state_topic_root + '/homeassistant/availability';
    this.shutterInventory = null;
    this.shutterSnapshot = null;
    this.discoveryConfigs = new Map();
    this.publishedDiscovery = new Map();
    this.knownDiscoveryTopics = new Set();
    this.log = {};
    this.log.debug = function (text) {}; //console.log;
    this.log.info = function (text) { console.info(new Date() + " INFO: " +text); };
    this.log.warn = function (text) { console.log(new Date() + " WARN: " + text); };
    this.log.error = function (text) { console.log(new Date() + " ERROR: " + text); }; //function (text) { console.error(new Date() + text); };


    this.on('message',this.publishMessage);
    this.eventHandler.on('connection', () => this.publishAvailability());
    //console.log(options);
  }

  publishMessage(suffix,message) {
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
    if (this.shutterInventory === null) return;
    const configs = new Map();
    for (const [id, shutter] of Object.entries(this.shutterInventory)) {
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
        optimistic: false
      }));
    }
    this.discoveryConfigs = configs;
    if (!this.mqttClient || !this.mqttClient.connected) return;
    for (const topic of this.knownDiscoveryTopics) {
      if (!configs.has(topic)) this.removeDiscovery(topic);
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
  }

  publishAvailability() {
    this.publishRetained(this.availabilityTopic,
      this.eventHandler.connected && this.shutterInventory !== null ? 'ONLINE' : 'OFFLINE');
  }

  handleDiscoveryMessage(topic, message) {
    if (topic === 'homeassistant/status') {
      if (message.toString() === 'online') {
        this.syncDiscovery(true);
        this.publishDiscoverySnapshot();
        this.publishAvailability();
      }
      return true;
    }
    if (!topic.startsWith(this.discoveryTopicRoot) || !topic.endsWith('/config')) return false;
    if (message.length === 0) {
      this.knownDiscoveryTopics.delete(topic);
      this.publishedDiscovery.delete(topic);
    } else {
      this.knownDiscoveryTopics.add(topic);
      if (this.shutterInventory !== null && !this.discoveryConfigs.has(topic)) this.removeDiscovery(topic);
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
      this.mqttClient.subscribe(this.discoveryTopicRoot + '+/config', {qos: 1});
      this.sendMessage("ONLINE");
      this.syncDiscovery(true);
      this.publishDiscoverySnapshot();
      this.publishAvailability();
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
