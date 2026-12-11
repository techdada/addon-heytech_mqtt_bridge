'use strict';

// No broker, controller, installed dependencies, or real timers required.
async function runTests(sources) {
    let passed = 0;
    function assert(value, message) { if (!value) throw new Error(message); }
    function equal(actual, expected, message) {
        assert(JSON.stringify(actual) === JSON.stringify(expected), message + ': ' + JSON.stringify(actual));
    }
    class Emitter {
        constructor() { this.events = new Map(); }
        on(name, fn) { if (!this.events.has(name)) this.events.set(name, []); this.events.get(name).push(fn); return this; }
        emit(name, ...args) { for (const fn of this.events.get(name) || []) fn.apply(this, args); return true; }
    }
    const microtasks = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
    function harness() {
        let now = 0, next = 0;
        const timers = new Map(), writes = [], logs = [], sockets = [];
        const schedule = (fn, delay, repeat = false) => {
            const id = ++next; timers.set(id, {fn, at: now + delay, delay, repeat}); return id;
        };
        async function advance(ms) {
            const target = now + ms;
            await microtasks();
            while (true) {
                const entry = [...timers].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
                if (!entry) break;
                const [id, timer] = entry;
                now = timer.at;
                if (timer.repeat) timer.at += timer.delay; else timers.delete(id);
                timer.fn();
                await microtasks();
            }
            now = target;
            await microtasks();
        }
        class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
        class Socket extends Emitter {
            constructor() { super(); sockets.push(this); }
            connect(port, host, fn) { this.open = fn; }
            destroy() { this.destroyed = true; }
        }
        class Telnet extends Emitter { write(bytes) { writes.push(bytes); } }
        const module = {parent: true, exports: {}};
        const lodash = {
            memoize(fn) { let value; return () => value || (value = fn()); },
            debounce(fn, delay) { return (...args) => schedule(() => fn(...args), delay); }
        };
        new Function('require', 'module', 'Buffer', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', sources.heytech)(
            name => ({lodash, events: Emitter, net: {Socket}, 'telnet-stream': {TelnetSocket: Telnet}}[name]),
            module, Buffer, Clock, (fn, ms) => schedule(fn, ms), id => timers.delete(id),
            (fn, ms) => schedule(fn, ms, true), id => timers.delete(id));
        const bridge = module.exports({config: {host: 'controller', port: 3200, pin: '1234', debug: 'off'}});
        bridge.log = Object.fromEntries(['info', 'warn', 'error', 'debug'].map(level => [level, text => logs.push(String(text))]));
        function online() {
            bridge.socket = new Socket(); bridge.telnet = new Telnet(); bridge.connected = true; bridge.connecting = false;
        }
        return {bridge, timers, writes, logs, sockets, advance, online};
    }
    async function test(name, fn) { await fn(); passed++; }

    await test('ordinary command, scene and refresh preserve bytes', async () => {
        const h = harness(); h.online();
        await h.bridge.sendeHandsteuerungsBefehl(7, 'up');
        await h.bridge.sendeSzenarioBefehl(65);
        await h.bridge.sendeRefreshBefehl();
        equal(h.writes, ['rsc\r1234\r', 'rhi\r\rrhb\r7\rup\r\rrhe\r\r',
            'rsc\r1234\r', 'rsa\r65\r\rsop\r\r', 'rsc\r1234\r', 'skd\r'], 'wire bytes');
    });
    await test('tilt waits exactly the requested timer delay', async () => {
        const h = harness(); h.online();
        const movement = h.bridge.sendeHandsteuerungsBefehl(7, 'up', 350);
        await h.advance(349); equal(h.writes.length, 2, 'no early stop');
        await h.advance(1); await movement;
        equal(h.writes[2], 'rhi\r\rrhb\r7\roff\r\rrhe\r\r', 'stop bytes');
    });
    await test('tilt stop is sent before new work after reconnect', async () => {
        const h = harness(); h.online();
        const movement = h.bridge.sendeHandsteuerungsBefehl(7, 'up', 350);
        await h.advance(100); h.bridge.onDisconnected();
        await h.advance(250); await movement;
        equal(h.bridge.pendingStops.size, 1, 'remember stop');
        h.online(); h.bridge.firstRunDone = () => true;
        await h.bridge.onConnected();
        await h.bridge.sendeHandsteuerungsBefehl(8, 'down');
        equal(h.writes.slice(2), ['rsc\r1234\r', 'rhi\r\rrhb\r7\roff\r\rrhe\r\r',
            'rsc\r1234\r', 'rhi\r\rrhb\r8\rdown\r\rrhe\r\r'], 'stop priority');
        equal(h.bridge.pendingStops.size, 0, 'stop cleared');
    });
    await test('early reconnect stops once and does not stop a later command', async () => {
        const h = harness(); h.online();
        const movement = h.bridge.sendeHandsteuerungsBefehl(7, 'up', 350);
        await h.advance(100); h.bridge.onDisconnected(); h.online();
        h.bridge.firstRunDone = () => true; await h.bridge.onConnected();
        await h.advance(250); await movement;
        equal(h.writes.filter(x => x.includes('\roff\r')).length, 1, 'single stop');
    });
    await test('single reconnect timer after error plus close', async () => {
        const h = harness(); await h.bridge.connect(); const original = h.bridge.socket;
        await h.bridge.connect(); equal(h.sockets.length, 1, 'one pending connection');
        original.emit('error', new Error('offline')); original.emit('close');
        equal([...h.timers.values()].filter(x => x.delay === 10000).length, 1, 'one retry');
        await h.advance(9999); equal(h.sockets.length, 1, 'not early');
        await h.advance(1); equal(h.sockets.length, 2, 'retry after ten seconds');
        assert(original.destroyed, 'old socket destroyed');
    });
    await test('split and coalesced Telnet frames', async () => {
        const h = harness(); const input = 'start_smn01,Living,1,\r\nende_smn\r\nstart_sti' +
            'start_smc1ende_smcstart_sop75,ende_sopstart_smoHEYtech RSende_smostart_sfi8.027oende_sfi';
        for (const byte of input) h.bridge.processIncomingData(byte);
        equal(h.bridge.config.shutter[1].state, 75, 'position');
        assert(h.bridge.checkNewerVersion(), 'firmware');
        equal(h.bridge.config.typ, 'RS', 'model');
        h.bridge.processIncomingData('start_sop30,ende_sopstart_sop40,ende_sop');
        equal(h.bridge.config.shutter[1].state, 40, 'both frames consumed');
    });
    await test('inventory waits for the legacy SMN to STI completion boundary', async () => {
        const h = harness();
        h.bridge.processIncomingData('start_smn01,Living,1,\r\nende_smn');
        equal(Object.keys(h.bridge.config.shutter).length, 0, 'inventory not committed before STI');
        h.bridge.processIncomingData('\r\nstart_st');
        equal(Object.keys(h.bridge.config.shutter).length, 0, 'split STI marker stays buffered');
        h.bridge.processIncomingData('istart_sfi8.027rende_sfi');
        equal(h.bridge.getInventoryObject('shutter', 'Living').number, 1, 'inventory committed');
        assert(h.bridge.checkNewerVersion(), 'following firmware frame processed');
    });
    await test('CR-separated channel inventory preserves named MQTT targets', async () => {
        const h = harness();
        const rows = '01,Living,1,\r12,Buero,1,\r13,HWR,1,\r';
        for (const chunk of ['start_smn' + rows.slice(0, 20), rows.slice(20) + 'ende_smn\r\nstart_sti']) {
            h.bridge.processIncomingData(chunk);
        }
        equal(Object.keys(h.bridge.config.shutter).length, 3, 'all CR-separated channels parsed');
        equal(h.bridge.getInventoryObject('shutter', 'Buero').number, 12, 'named target found');
        await h.advance(10001);
        const commands = [];
        h.bridge.sendeHandsteuerungsBefehl = async (...args) => commands.push(args);
        await h.bridge.onMessage('shutter.Buero', 'up');
        equal(commands, [[12, 'up']], 'named MQTT command reaches correct channel');
    });
    await test('oversized and malformed frames cannot block valid following frames', async () => {
        const h = harness(); h.bridge.processIncomingData('start_smn' + 'x'.repeat(70000));
        assert(h.bridge.receivedBuffer.length <= 9, 'bounded buffer');
        h.bridge.processIncomingData('start_smninvalidende_smn\r\nstart_stistart_smoHEYtech RSende_smo');
        equal(h.bridge.config.typ, 'RS', 'valid frame after invalid');
        assert(h.logs.some(x => x.includes('Invalid Telnet frame')), 'invalid frame logged');
        h.bridge.processIncomingData('start_sop incomplete' + 'start_smoHEYtech Nextende_smo');
        equal(h.bridge.config.typ, 'Next', 'resynchronize after incomplete frame');
    });
    await test('valid channel inventory larger than the former 2048-character limit', async () => {
        const h = harness();
        const rows = Array.from({length: 32}, (_, i) => String(i + 1).padStart(2, '0') + ',' + 'Living'.repeat(15) + ',1,\r\n').join('');
        assert(rows.length > 2048, 'fixture exercises former limit');
        h.bridge.processIncomingData('start_smn' + rows + 'ende_smn\r\nstart_sti');
        equal(Object.keys(h.bridge.config.shutter).length, 32, 'all channels parsed');
    });
    await test('unknown devices and prototype names are rejected', async () => {
        const h = harness();
        equal(h.bridge.getInventoryObject('shutter', 'missing'), undefined, 'missing');
        equal(h.bridge.getInventoryObject('__proto__', 'constructor'), undefined, 'prototype');
        equal(h.bridge.getInventoryObject('shutter', 'constructor'), undefined, 'inherited entry');
        h.bridge.config.shutter = {1: {name: 'Living', number: 1}, 2: {name: 'Living', number: 2}};
        equal(h.bridge.getInventoryObject('shutter', 'Living').number, 2, 'original duplicate-name behavior');
    });
    await test('initialization preserves command order and CR bytes', async () => {
        const h = harness(); h.online(); let checks = 0;
        h.bridge.firstRunDone = () => ++checks > 1;
        const initialization = h.bridge.onConnected();
        await h.advance(5000); await initialization;
        equal(h.writes, ['rsc\r1234\r', '\rsss\rsss\r', 'smo\r', 'sdt\r', 'sfi\r', 'smc\r', 'smn\r', 'skd\r'], 'initial protocol sequence');
    });
    await test('command validation and JSON level values', async () => {
        const h = harness(); h.bridge.processIncomingData('start_smn01,Living,1,\r\nende_smn\r\nstart_stistart_sfi8.027oende_sfi');
        await h.advance(10001); const commands = [];
        h.bridge.sendeHandsteuerungsBefehl = async (...args) => commands.push(args);
        await h.bridge.onMessage('shutter.1', 'updown');
        await h.bridge.onMessage('shutter.1', '101percent');
        await h.bridge.onMessage('shutter.missing', 'up');
        await h.bridge.onMessage('group.1', 'up');
        equal(commands.length, 0, 'invalid commands ignored');
        await h.bridge.onMessage('shutter.1', {action: 'level', val: 42});
        await h.bridge.onMessage('shutter.1', {action: 'level', value: 23});
        await h.bridge.onMessage('shutter.1', '50percent');
        await h.bridge.onMessage('shutter.1.down');
        equal(commands, [[1, '42'], [1, '23'], [1, '50'], [1, 'down']], 'accepted commands');
        h.bridge.sendeHandsteuerungsBefehl = async () => { throw new Error('test failure'); };
        await h.bridge.onMessage('shutter.1', 'up');
        assert(h.logs.some(x => x.includes('test failure')), 'async error caught');
    });
    await test('status polling starts only once and clears on disconnect', async () => {
        const h = harness(); h.online();
        for (let i = 0; i < 10; i++) h.bridge.checkShutterStatus()();
        equal([...h.timers.values()].filter(x => x.repeat).length, 1, 'one interval');
        await h.advance(5000); equal(h.writes, ['sop\r'], 'one query');
        h.bridge.onDisconnected();
        equal([...h.timers.values()].filter(x => x.repeat).length, 0, 'interval removed');
    });
    await test('climate values reach sensor inventory', async () => {
        const h = harness(); h.bridge.writeKlima(['37', '20', '5', '18', '24', '12', '3', '9', '15', '4', '8', '0', '0', '0', '37', '50']);
        equal(h.bridge.config.sensor.temp_outdoor.state, '12.3', 'temperature');
        equal(h.bridge.config.sensor.wind_actual.state, 4, 'wind');
        h.bridge.writeKlima(['37', '20', '5', '18', '24', '12', '3', '9', '15', '4', '8', '0', '0', '0', '37', '50']);
    });
    await test('PIN masking changes logs only', async () => {
        const h = harness(); h.online(); await h.bridge.sendeHandsteuerungsBefehl(1, 'up');
        equal(h.writes[0], 'rsc\r1234\r', 'actual authentication');
        assert(h.logs.every(x => !x.includes('1234')), 'PIN never logged');
        assert(h.logs.some(x => x.includes('[redacted]')), 'mask present');
    });
    await test('failed queue entry does not block later work', async () => {
        const h = harness(); h.online(); let ran = false;
        const failed = h.bridge.runCommand(() => { throw new Error('test'); }).catch(() => {});
        const next = h.bridge.runCommand(() => { ran = true; });
        await h.advance(500); await Promise.all([failed, next]); assert(ran, 'queue continued');
    });
    await test('queue and movement input bounds', async () => {
        const h = harness(); let rejected = 0;
        for (const args of [[1, '101'], [1, '100.5'], [1, 'up\rrhb'], [1, 'up', 10000]]) {
            try { await h.bridge.sendeHandsteuerungsBefehl(...args); } catch (_) { rejected++; }
        }
        equal(rejected, 4, 'invalid inputs rejected');
        const pending = [];
        for (let i = 0; i < 256; i++) pending.push(h.bridge.runCommand(() => {}).catch(() => {}));
        try { await h.bridge.runCommand(() => {}); } catch (_) { rejected++; }
        equal(rejected, 5, 'queue bounded'); h.bridge.onUnload(); await Promise.all(pending);
    });
    await test('shutdown stops active tilt and removes timers', async () => {
        const h = harness(); h.online(); const move = h.bridge.sendeHandsteuerungsBefehl(1, 'up', 350);
        await microtasks(); h.bridge.onUnload(); await move;
        assert(h.writes.some(x => x.includes('\roff\r')), 'shutdown stop');
        equal(h.timers.size, 0, 'no remaining timers');
    });
    await test('legacy positioning has a finite deadline and requests stop', async () => {
        const h = harness(); h.online();
        h.bridge.processIncomingData('start_smn01,Living,1,\r\nende_smn\r\nstart_stistart_sop90,ende_sop');
        h.bridge.gotoShutterPosition(1, 50)();
        await h.advance(120600);
        assert(h.writes.some(x => x.includes('\rdown\r')), 'movement');
        assert(h.writes.some(x => x.includes('\roff\r')), 'deadline stop');
    });
    await test('MQTT parsing, handler errors and reconnect independence', async () => {
        const client = new Emitter(), eventHandler = new Emitter(); let connects = 0, ready = 0, delivered = 0;
        client.publish = () => {}; client.subscribe = () => {}; eventHandler.setCommunicator = () => {};
        eventHandler.on('ready', () => ready++);
        eventHandler.on('message', () => { delivered++; throw new Error('bad handler'); });
        const module = {exports: {}};
        new Function('require', 'module', sources.mqtt)(name => ({mqtt: {connect() { connects++; return client; }}, fs: {}, events: Emitter, crypto: require('crypto')}[name]), module);
        const mqtt = new module.exports({handler: eventHandler, config: {host: 'broker', control_topic_root: 'cmd', state_topic_root: 'state'}});
        mqtt.log = {warn() {}, error() {}, info() {}};
        mqtt.connect(); client.emit('connect'); client.emit('error', new Error('offline')); client.emit('connect'); mqtt.connect();
        equal([connects, ready], [1, 0], 'independent reconnect');
        mqtt.processMessage('cmd/shutter.1', Buffer.from('{"action":"up"}'));
        equal(delivered, 1, 'failed handler never retried');
        mqtt.processMessage('cmd/shutter.1', Buffer.from('x'.repeat(4097)));
        mqtt.processMessage('cmd/shutter.1', Buffer.from('null'));
        equal(delivered, 1, 'invalid payload rejected');
    });
    function discoveryHarness(config = {}, actualHandler = null) {
        const client = new Emitter(), handler = actualHandler || new Emitter();
        const published = [], subscriptions = [];
        let now = 0, nextTimer = 0;
        const timers = new Map();
        class Clock extends Date { static now() { return now; } }
        async function advance(ms) {
            const end = now + ms;
            while (true) {
                const entry = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
                if (!entry) break;
                now = entry[1].at; timers.delete(entry[0]); entry[1].fn(); await microtasks();
            }
            now = end; await microtasks();
        }
        let options;
        client.connected = false;
        client.publish = (topic, payload, opts, callback) => {
            published.push({topic, payload, opts});
            if (callback) callback();
        };
        client.subscribe = topic => subscriptions.push(topic);
        if (!actualHandler) {
            handler.connected = true;
            handler.setCommunicator = () => {};
        }
        handler.on('ready', () => { throw new Error('MQTT must not restart Telnet'); });
        const module = {exports: {}};
        new Function('require', 'module', 'Date', 'setTimeout', 'clearTimeout', sources.mqtt)(name => ({
            mqtt: {connect(host, opts) { options = opts; return client; }},
            fs: {}, events: Emitter, crypto: require('crypto')
        }[name]), module, Clock, (fn, delay) => {
            const id = ++nextTimer; timers.set(id, {fn, at: now + delay}); return id;
        }, id => timers.delete(id));
        const bridge = new module.exports({handler, config: {
            host: 'broker', control_topic_root: 'control/heytech', state_topic_root: 'sensors/heytech', ...config
        }});
        bridge.log = {info() {}, error() {}, warn() {}};
        bridge.connect();
        function connect() { client.connected = true; client.emit('connect'); }
        function inventory(value) { handler.emit('response'); bridge.emit('message', 'shutters', JSON.stringify(value)); }
        function sensors(value) { handler.emit('response'); bridge.emit('message', 'sensors', JSON.stringify(value)); }
        function configs() { return published.filter(x => x.topic.endsWith('/config') && x.payload !== ''); }
        return {bridge, client, handler, published, subscriptions, connect, inventory, sensors, configs, options, advance, timers};
    }
    await test('discovery advertises configured covers only with unchanged commands', async () => {
        const h = discoveryHarness(); h.connect();
        h.inventory({
            1: {number: 1, name: 'Wohnzimmer', state: 75},
            2: {number: 2, name: 'Motor 2', state: 0},
            3: {number: 3, name: '3 LEER', state: 0},
            4: {number: 4, name: '  ', state: 0},
            65: {number: 65, name: 'Scene', state: 0},
            invalid: {number: 5, name: 'Invalid key', state: 0}
        });
        equal(h.configs().length, 1, 'only named configured shutter');
        const message = h.configs()[0], config = JSON.parse(message.payload);
        equal(message.opts, {retain: true, qos: 1}, 'retained discovery');
        equal(config.command_topic, 'control/heytech/shutter.1', 'existing command topic');
        equal([config.payload_open, config.payload_close, config.payload_stop], ['up', 'down', 'stop'], 'existing commands');
        equal(config.set_position_template, '{{ position | int }}percent', 'existing percent command');
        equal([config.position_closed, config.position_open], [0, 100], 'position direction');
        assert(config.position_template.includes("['1']['state']"), 'JSON channel lookup');
        assert(!('tilt_command_topic' in config), 'no unreliable tilt advertised');
        assert(!config.retain, 'movement commands are never retained');
        assert(config.optimistic === true, 'HA assumed state keeps both direction buttons usable');
        equal(config.position_topic, h.bridge.discoveryStateTopic, 'real position feedback remains active');
        assert(h.published.some(x => x.topic === 'sensors/heytech/shutters' && x.opts === undefined), 'legacy state publication unchanged');
        assert(h.published.some(x => x.topic === config.position_topic && x.opts.retain), 'retained HA position snapshot');
    });
    await test('discovery IDs survive renaming and duplicate configs are suppressed', async () => {
        const h = discoveryHarness(); h.connect();
        h.inventory({1: {number: 1, name: 'Old name', state: 0}});
        const original = JSON.parse(h.configs()[0].payload);
        h.inventory({1: {number: 1, name: 'Old name', state: 80}});
        equal(h.configs().length, 1, 'position changes do not republish configuration');
        h.inventory({1: {number: 1, name: 'New name', state: 80}});
        equal(h.configs().length, 2, 'rename updates discovery');
        equal(JSON.parse(h.configs()[1].payload).unique_id, original.unique_id, 'stable identity');
        const restart = discoveryHarness();
        equal(restart.bridge.discoveryId, h.bridge.discoveryId, 'stable across process restart');
        const other = discoveryHarness({state_topic_root: 'other/bridge'});
        assert(other.bridge.discoveryId !== h.bridge.discoveryId, 'different installations isolated');
    });
    await test('removed or reset channels clear retained discovery', async () => {
        const h = discoveryHarness(); h.connect();
        h.inventory({1: {number: 1, name: 'Living', state: 0}});
        const topic = h.configs()[0].topic;
        h.inventory({1: {number: 1, name: 'Motor 1', state: 0}});
        assert(h.published.some(x => x.topic === topic && x.payload === '' && x.opts.retain), 'removed entity cleared');
        equal(h.bridge.discoveryConfigs.size, 0, 'no default-name entities');
    });
    await test('stale retained configs from a previous run are cleaned only after inventory', async () => {
        const h = discoveryHarness(); h.connect();
        const stale = h.bridge.discoveryTopicRoot + 'shutter_9/config';
        h.client.emit('message', stale, Buffer.from('{"name":"Removed"}'));
        assert(!h.published.some(x => x.payload === ''), 'no deletion before inventory is known');
        h.inventory({});
        assert(h.published.some(x => x.topic === stale && x.payload === ''), 'old retained entity removed');
        const unrelated = 'homeassistant/cover/another_bridge/shutter_1/config';
        h.client.emit('message', unrelated, Buffer.from('{}'));
        assert(!h.published.some(x => x.topic === unrelated && x.payload === ''), 'other devices untouched');
    });
    await test('late retained configs are removed after the current inventory', async () => {
        const h = discoveryHarness(); h.connect(); h.inventory({});
        const stale = h.bridge.discoveryTopicRoot + 'shutter_9/config';
        h.client.emit('message', stale, Buffer.from('{"name":"Removed"}'));
        assert(h.published.some(x => x.topic === stale && x.payload === ''), 'late replay cleaned');
    });
    await test('HA and MQTT restarts replay discovery and cached state without Telnet restart', async () => {
        const h = discoveryHarness();
        h.inventory({1: {number: 1, name: 'Living', state: 75}});
        equal(h.configs().length, 0, 'discovery waits for MQTT connection');
        h.connect(); equal(h.configs().length, 1, 'cached inventory advertised');
        h.client.emit('message', 'homeassistant/status', Buffer.from('online'));
        equal(h.configs().length, 2, 'HA birth triggers discovery');
        h.client.connected = false;
        h.inventory({1: {number: 1, name: 'Living', state: 30}});
        h.connect(); equal(h.configs().length, 3, 'broker reconnect triggers discovery');
        const snapshots = h.published.filter(x => x.topic === h.bridge.discoveryStateTopic);
        equal(JSON.parse(snapshots[snapshots.length - 1].payload)['1'].state, 30, 'latest position restored');
        assert(h.subscriptions.includes('homeassistant/status'), 'HA birth subscription');
        assert(h.subscriptions.includes(h.bridge.discoveryTopicRoot + '+/config'), 'own retained config subscription');
    });
    await test('HA availability buffers Telnet outages for sixty seconds', async () => {
        const h = discoveryHarness(); h.connect();
        h.inventory({1: {number: 1, name: 'Living', state: 75}});
        equal(h.options.will, {topic: h.bridge.availabilityTopic, payload: 'OFFLINE', retain: true, qos: 1}, 'last will');
        h.handler.connected = false; h.handler.emit('connection', false);
        await h.advance(59999);
        let availability = h.published.filter(x => x.topic === h.bridge.availabilityTopic);
        equal(availability[availability.length - 1].payload, 'ONLINE', 'short outage buffered');
        await h.advance(1);
        availability = h.published.filter(x => x.topic === h.bridge.availabilityTopic);
        equal(availability[availability.length - 1].payload, 'OFFLINE', 'Telnet outage');
        h.handler.connected = true; h.handler.emit('connection', true);
        h.handler.emit('response');
        availability = h.published.filter(x => x.topic === h.bridge.availabilityTopic);
        equal(availability[availability.length - 1].payload, 'ONLINE', 'Telnet recovery');
    });
    await test('custom discovery prefix and valid cover commands', async () => {
        const h = discoveryHarness({discovery_prefix: 'custom_ha'}); h.connect();
        h.inventory({1: {number: 1, name: 'Living', state: 100}});
        assert(h.configs()[0].topic.startsWith('custom_ha/cover/'), 'custom prefix');
        const delivered = [];
        h.handler.on('message', (...args) => delivered.push(args));
        h.client.emit('message', 'control/heytech/shutter.1', Buffer.from('down'));
        h.client.emit('message', 'control/heytech/shutter.1', Buffer.from('42percent'));
        equal(delivered, [['shutter.1', 'down'], ['shutter.1', '42percent']], 'existing command dispatch');
    });
    await test('short outage recovery produces no availability flap or repeated online announcements', async () => {
        const h = discoveryHarness(); h.connect(); h.inventory({1: {number: 1, name: 'Living', state: 75}});
        const start = h.published.length;
        h.handler.connected = false; h.handler.emit('connection', false);
        await h.advance(30000);
        h.handler.connected = true; h.handler.emit('connection', true); h.handler.emit('response');
        await h.advance(90000);
        h.inventory({1: {number: 1, name: 'Living', state: 75}});
        equal(h.published.slice(start).filter(x => x.topic === h.bridge.availabilityTopic).length, 0, 'no flapping');
        equal(h.timers.size, 0, 'grace timer cleared');
    });
    await test('TCP reconnects without controller responses cannot extend the grace period', async () => {
        const h = discoveryHarness(); h.connect(); h.inventory({});
        h.handler.connected = false; h.handler.emit('connection', false);
        for (let i = 0; i < 6; i++) {
            await h.advance(10000);
            h.handler.connected = true; h.handler.emit('connection', true);
            h.handler.connected = false; h.handler.emit('connection', false);
        }
        const states = h.published.filter(x => x.topic === h.bridge.availabilityTopic);
        equal(states[states.length - 1].payload, 'OFFLINE', 'continuous absence exceeds grace');
    });
    await test('unanswered queries on a silent socket become unavailable and stop dispatch', async () => {
        const h = discoveryHarness(); h.connect(); h.inventory({});
        let disconnected = false;
        h.handler.onDisconnected = () => { disconnected = true; h.handler.connected = false; h.handler.emit('connection', false); };
        h.handler.emit('request');
        await h.advance(30000); h.handler.emit('request');
        await h.advance(30000);
        assert(disconnected, 'silent connection marked disconnected for command queue');
        equal(h.published.filter(x => x.topic === h.bridge.availabilityTopic).pop().payload, 'OFFLINE', 'unavailable');
    });
    await test('controller responses cancel pending request timeouts', async () => {
        const h = discoveryHarness(); h.connect(); h.inventory({});
        h.handler.emit('request'); await h.advance(59000); h.handler.emit('response'); await h.advance(61000);
        equal(h.published.filter(x => x.topic === h.bridge.availabilityTopic).pop().payload, 'ONLINE', 'responding controller stays available');
        h.handler.emit('request'); h.bridge.shutdown(); equal(h.timers.size, 0, 'shutdown cancels timer');
    });
    await test('probes keep retrying after prolonged silence without declaring a recovery', async () => {
        const h = discoveryHarness(); h.connect(); h.inventory({}); let failures = 0;
        h.handler.onDisconnected = () => { failures++; h.handler.connected = false; h.handler.emit('connection', false); };
        h.handler.emit('request'); await h.advance(60000);
        equal(failures, 1, 'initial response timeout');
        h.handler.connected = true; h.handler.emit('connection', true); h.handler.emit('request');
        await h.advance(10000); equal(failures, 2, 'retry probe timed out');
        equal(h.published.filter(x => x.topic === h.bridge.availabilityTopic).pop().payload, 'OFFLINE', 'TCP recovery is not a response');
        h.handler.connected = true; h.handler.emit('request'); await h.advance(2000); h.handler.emit('response');
        equal(h.published.filter(x => x.topic === h.bridge.availabilityTopic).pop().payload, 'ONLINE', 'actual answer restores availability');
        await h.advance(20000); equal(failures, 2, 'probe timeout cancelled');
    });
    await test('sensors with real values are discovered on the same HA device', async () => {
        const h = discoveryHarness(); h.connect(); h.inventory({1: {number: 1, name: 'Living', state: 75}});
        h.sensors({
            temp_outdoor: {name: 'Outdoor temperature', state: '-2.5'},
            humidity: {name: 'Humidity', state: 50},
            wind_actual: {name: 'Wind', state: 0},
            bri_actual: {name: 'Light', state: 0},
            bri_actual_sensor_byte: {name: 'Raw light', state: 0},
            rain: {name: 'Rain', state: false},
            alarm: {name: 'Alarm', state: true},
            missing: {name: 'Missing', state: 999, present: false},
            empty: {name: 'Empty', state: ''},
            not_a_value: {name: 'No value', state: null}
        });
        const configs = h.configs().map(x => ({topic: x.topic, ...JSON.parse(x.payload)}));
        equal(configs.length, 8, 'one cover and seven sensors');
        assert(configs.every(x => x.device.identifiers[0] === h.bridge.discoveryId), 'same device');
        equal(configs.find(x => x.name === 'Outdoor temperature').unit_of_measurement, '°C', 'temperature');
        equal(configs.find(x => x.name === 'Humidity').unit_of_measurement, '%', 'humidity');
        equal(configs.find(x => x.name === 'Wind').unit_of_measurement, 'km/h', 'wind');
        equal(configs.find(x => x.name === 'Light').unit_of_measurement, 'lx', 'illuminance');
        equal(configs.find(x => x.name === 'Raw light').entity_category, 'diagnostic', 'raw reading');
        const rain = configs.find(x => x.name === 'Rain');
        assert(rain.topic.includes('/binary_sensor/'), 'boolean sensor');
        equal([rain.payload_on, rain.payload_off], ['ON', 'OFF'], 'boolean states');
        const snapshot = JSON.parse(h.published.filter(x => x.topic === h.bridge.sensorStateTopic).pop().payload);
        equal(snapshot.temp_outdoor.state, -2.5, 'numeric string normalized for HA');
        equal(snapshot.wind_actual.state, 0, 'zero preserved'); equal(snapshot.rain.state, false, 'false preserved');
        assert(!('missing' in snapshot) && !('empty' in snapshot), 'no dummy sensor values');
    });
    await test('sensor discovery works without covers and stale families wait for their own inventory', async () => {
        const h = discoveryHarness(); h.connect();
        const oldCover = h.bridge.discoveryTopicRoot + 'shutter_1/config';
        h.client.emit('message', oldCover, Buffer.from('{}'));
        h.sensors({wind_actual: {name: 'Wind', state: 0}});
        equal(h.configs().length, 1, 'sensor-only device');
        assert(!h.published.some(x => x.topic === oldCover && x.payload === ''), 'unknown cover inventory untouched');
        const sensorTopic = h.configs()[0].topic;
        h.sensors({wind_actual: {name: 'Wind', state: 999, present: false}});
        assert(h.published.some(x => x.topic === sensorTopic && x.payload === ''), 'missing sensor removed');
        h.inventory({}); assert(h.published.some(x => x.topic === oldCover && x.payload === ''), 'known empty covers cleaned');
    });
    await test('sensor snapshots are restored on HA birth and MQTT reconnect', async () => {
        const h = discoveryHarness(); h.connect(); h.sensors({humidity: {name: 'Humidity', state: 25}});
        const oldCount = h.configs().length;
        h.client.emit('message', 'homeassistant/status', Buffer.from('online'));
        equal(h.configs().length, oldCount + 1, 'HA birth');
        h.client.connected = false; h.sensors({humidity: {name: 'Humidity', state: 30}}); h.connect();
        const snapshot = h.published.filter(x => x.topic === h.bridge.sensorStateTopic).pop();
        equal(JSON.parse(snapshot.payload).humidity.state, 30, 'latest sensor state');
        assert(h.subscriptions.includes(h.bridge.sensorTopicRoot + '+/config'), 'sensor subscription');
        assert(h.subscriptions.includes(h.bridge.binarySensorTopicRoot + '+/config'), 'binary sensor subscription');
    });
    await test('MQTT commands during buffered outage are queued and dispatched once in order', async () => {
        const target = harness(); target.online();
        target.bridge.processIncomingData('start_smn01,Living,1,\r\nende_smn\r\nstart_stistart_sfi8.027oende_sfi');
        await target.advance(10001);
        const h = discoveryHarness({}, target.bridge); h.connect(); h.inventory({1: {number: 1, name: 'Living', state: 75}});
        target.bridge.onDisconnected();
        h.client.emit('message', 'control/heytech/shutter.1', Buffer.from('down'));
        h.client.emit('message', 'control/heytech/shutter.1', Buffer.from('stop'));
        await microtasks(); equal(target.bridge.commandQueue.length, 2, 'queued while HA remains available');
        equal(target.writes.length, 0, 'nothing sent to disconnected controller');
        await h.advance(30000);
        equal(h.published.filter(x => x.topic === h.bridge.availabilityTopic).pop().payload, 'ONLINE', 'available during grace');
        target.online(); target.bridge.firstRunDone = () => true;
        await target.bridge.onConnected(); target.bridge.emit('response');
        await target.advance(1000);
        equal(target.writes.filter(x => x.includes('\rdown\r')).length, 1, 'one down');
        equal(target.writes.filter(x => x.includes('\roff\r')).length, 1, 'one stop');
        assert(target.writes.findIndex(x => x.includes('\rdown\r')) < target.writes.findIndex(x => x.includes('\roff\r')), 'FIFO');
        equal(target.bridge.commandQueue.length, 0, 'queue drained');
    });
    await test('climate sentinel values are excluded and zero readings remain present', async () => {
        const h = harness();
        h.bridge.writeKlima(['0', '999', '999', '999', '999', '12', '3', '9', '15', '0', '999', '999', '0', '0', '0', '0']);
        equal(h.bridge.config.sensor.temp_outdoor.present, true, 'outdoor thermometer');
        equal(h.bridge.config.sensor.wind_maximum.present, false, 'missing wind maximum');
        equal(h.bridge.config.sensor.alarm.present, false, 'missing alarm input');
        equal(h.bridge.config.sensor.rain.present, true, 'dry rain sensor valid');
        equal(h.bridge.config.sensor.bri_average_hey.state, 0, 'zero average illuminance');
        equal(h.bridge.config.sensor.bri_actual.state, 0, 'zero illuminance');
    });
    return passed;
}

module.exports = runTests;
if (require.main === module) {
    const fs = require('fs');
    const path = require('path');
    runTests({
        heytech: fs.readFileSync(path.join(__dirname, '../app/modules/heytech.js'), 'utf8'),
        mqtt: fs.readFileSync(path.join(__dirname, '../app/modules/MqttHandler.js'), 'utf8')
    }).then(count => console.log(count + ' regression tests passed')).catch(error => { console.error(error); process.exitCode = 1; });
}
