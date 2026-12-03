const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Exercise the real recordEvent body with isolated storage, clock and transport.
// No production environment, database, network or API key is accessed.
const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
const source = server.slice(server.indexOf('async function recordEvent('), server.indexOf('\nfunction json('));
const NOW = Date.parse('2026-10-21T12:00:00Z');
async function record(properties) {
  const requests = [], saved = [];
  const context = {
    Date: class extends Date { static now() { return NOW; } },
    process: { env: { CTP_AMPLITUDE_API_KEY: 'test-only-key' } },
    saveEvent: async (...args) => saved.push(args),
    validUser: user => user === 'guest_12345678',
    fetch: async (_url, options) => { requests.push(JSON.parse(options.body)); return {ok:true}; },
  };
  vm.createContext(context);
  vm.runInContext(source + '\nthis.recordEvent = recordEvent;', context);
  await context.recordEvent({}, 'guest_12345678', 'website_opened', properties);
  return { event: requests[0].events[0], saved };
}
test('buffered browser event retains original Amplitude time and properties', async () => {
  const properties = { occurred_at: new Date(NOW - 15000).toISOString(), human_signal:true, human_signal_type:'key' };
  const {event,saved} = await record(properties);
  assert.equal(event.time, NOW - 15000);
  assert.deepEqual(event.event_properties, properties);
  assert.equal(event.user_id, 'guest_12345678');
  assert.equal(event.event_type, 'website_opened');
  assert.equal(event.app_version, '2.0.0');
  assert.deepEqual(JSON.parse(saved[0][3]), properties);
});
test('server-originated event without occurred_at retains receipt time', async () => {
  assert.equal((await record({provider:'google'})).event.time, NOW);
});
for (const value of ['invalid', null, 123, '', new Date(NOW - 8*86400000).toISOString(), new Date(NOW + 61000).toISOString()]) {
  test('invalid or out-of-range occurrence time falls back safely: ' + JSON.stringify(value), async () => {
    assert.equal((await record({occurred_at:value})).event.time, NOW);
  });
}
test('timezone offsets are interpreted as absolute UTC instants', async () => {
  assert.equal((await record({occurred_at:'2026-10-21T13:59:45+02:00'})).event.time, NOW-15000);
});
