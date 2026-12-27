const MqttHandler = require('./modules/MqttHandler.js');
const {Store} = require('./modules/configuration/Store');
const {ConfigurationService} = require('./modules/configuration/Service');
const {createWebServer} = require('./modules/configuration/WebServer');

const Heytech = require('./modules/heytech.js')({
    "config":{
        "host": process.env.heyhost,
        "port": process.env.heyport,
        "pin": process.env.heypin,
        "debug": process.env.debug
    }
});


let mqttHandler = new MqttHandler({
    "config": {
        "host": process.env.mqtthost,
        "port": process.env.mqttport,
        "user": process.env.mqttuser,
        "pass": process.env.mqttpass,
        "cafile": process.env.mqttcafile,
        "control_topic_root": process.env.control_topic_root,
        "state_topic_root": process.env.state_topic_root,
        "discovery_prefix": process.env.discovery_prefix || 'homeassistant',
        "debug": process.env.debug
    },
    "handler": Heytech
});


mqttHandler.connect();
Heytech.emit('ready');

let shuttingDown = false;
const configurationStore = new Store(process.env.HEYTECH_DATA_DIR || '/data/heytech-config');
const configurationService = new ConfigurationService(Heytech, configurationStore);
const webServer = createWebServer({service: configurationService, store: configurationStore});
webServer.on('error', error => console.error('HEYtech-Ingress konnte nicht gestartet werden: ' + error.message));
configurationStore.init().then(() => {
    if (!shuttingDown) webServer.listen(8099, '0.0.0.0', () => console.info('HEYtech Ingress bereit (intern: 8099).'));
}).catch(error => console.error('HEYtech-Ablage konnte nicht geöffnet werden: ' + error.message));

function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    if (webServer.listening) { webServer.close(); webServer.closeAllConnections(); }
    mqttHandler.shutdown();
    if (mqttHandler.mqttClient && mqttHandler.mqttClient.connected) {
        mqttHandler.mqttClient.publish(mqttHandler.availabilityTopic, 'OFFLINE', {retain: true, qos: 0});
    }
    Heytech.onUnload(() => {
        if (mqttHandler.mqttClient) mqttHandler.mqttClient.end(!mqttHandler.mqttClient.connected);
    });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
