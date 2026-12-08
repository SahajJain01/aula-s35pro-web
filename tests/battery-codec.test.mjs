import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeBattery } from '../js/codec.js';
import { Mouse } from '../js/mouse.js';
import { MockTransport } from '../js/hid.js';

// Literal expectations from the vendor decoder and captured USB INFO 00 E4 08.
for (const [raw, percent, charging] of [
  [0xe4, 100, true], [0x64, 100, false], [0x80, 0, true],
  [0, 0, false], [0xbf, 63, true], [78, 78, false],
]) {
  test(`battery byte ${raw}: ${percent}%, charging=${charging}`, () => {
    assert.deepEqual(decodeBattery(raw), { percent, charging });
  });
}
for (const raw of [undefined, null, -1, 256, 1.5, NaN, Infinity, '100', 101, 127, 229, 255]) {
  test(`invalid battery input ${String(raw)} is not a guessed percentage`, () => {
    assert.deepEqual(decodeBattery(raw), { percent: null, charging: null });
  });
}
for (const productId of [0x4090, 0x4091]) {
  test(`model ${productId} preserves the packed byte while exposing decoded telemetry`, async () => {
    const transport = new MockTransport();
    transport.productId = productId;
    const packet = Uint8Array.of(0, 0xe4, 8);
    const read = transport.read.bind(transport);
    transport.read = async (cmd, ...args) => cmd === 0x81 ? packet : read(cmd, ...args);
    let writes = 0;
    transport.write = async () => { writes++; throw new Error('Unexpected setting write'); };
    const mouse = new Mouse(transport);
    await mouse.load();
    assert.equal(mouse.state.info.batteryRaw, 0xe4);
    assert.equal(packet[1], 0xe4);
    assert.equal(mouse.state.info.battery, 100);
    assert.equal(mouse.state.info.charging, true);
    assert.equal(writes, 0);
  });
}
test('missing INFO battery byte stays unavailable rather than becoming zero', async () => {
  const transport = new MockTransport();
  const read = transport.read.bind(transport);
  transport.read = async (cmd, ...args) => cmd === 0x81 ? Uint8Array.of(1) : read(cmd, ...args);
  const mouse = new Mouse(transport);
  await mouse.load();
  assert.equal(mouse.state.info.batteryRaw, undefined);
  assert.equal(mouse.state.info.battery, null);
  assert.equal(mouse.state.info.charging, null);
});
