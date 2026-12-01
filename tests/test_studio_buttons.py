"""Real Ringo notifications through Studio's engine and TCP subscription, no BLE hardware."""
import asyncio
import json
from pathlib import Path
import struct
import sys
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'ring' / 'src'))
from ring.adapters.stream_hub import ImuStreamHub
from ring.drivers.ringo import Ringo
from ring.runtime.engine import Engine


class StudioButtonTests(unittest.IsolatedAsyncioTestCase):
    async def test_driver_engine_tcp_and_subscription_filters(self):
        hub = ImuStreamHub(port=0)
        await hub.start()
        self.addAsyncCleanup(hub.stop)
        port = hub._server.sockets[0].getsockname()[1]

        async def subscribe(rings, streams):
            reader, writer = await asyncio.wait_for(asyncio.open_connection('127.0.0.1', port), 2)
            self.addCleanup(writer.close)
            await asyncio.wait_for(reader.readline(), 2)  # hello
            await asyncio.wait_for(reader.readline(), 2)  # status
            writer.write((json.dumps(dict(cmd='subscribe', rings=rings, streams=streams)) + '\n').encode())
            await writer.drain()
            response = json.loads(await asyncio.wait_for(reader.readline(), 2))
            self.assertEqual(response['type'], 'subscribed')
            return reader

        both = await subscribe([], ['imu', 'button'])
        only_imu = await subscribe([], ['imu'])
        other_ring = await subscribe(['B'], ['button'])
        # Use Engine._connect itself to install the callback even without the lab app.
        ring = Ringo(SimpleNamespace(address='A'), 'Ringo', lambda *args: None, lambda: None, None)
        ring.client = object()

        async def connect():
            ring.connected = True

        async def open_imu():
            pass

        ring.connect = connect
        ring.open_imu = open_imu
        engine = Engine.__new__(Engine)
        engine.syncing = False
        engine.product = SimpleNamespace(max_devices=None)
        engine.devices = {'A': dict(name='Ringo', driver='ringo', connected=False, busy=False, simulated=False)}
        engine.rings = {'A': ring}
        engine.hub = hub
        engine.ringo_lab = engine.gestures = None
        engine._require_no_firmware_update = lambda: None
        engine._state = lambda address, **changes: engine.devices[address].update(changes)
        engine._ble_state = lambda address: None
        engine.log = lambda message: None
        await engine._connect('A')
        for event, action in enumerate(('down', 'up', 'click', 'long', 'double')):
            raw = b'\x27\x02' + struct.pack('<HBI', event, event, 12500 + event)
            ring._notify(ring.client, raw)
            message = json.loads(await asyncio.wait_for(both.readline(), 1))
            self.assertEqual(message, dict(type='button', address='A', name='Ringo',
                timestamp=(12500 + event) / 1000, seq=event, event=event, action=action,
                label=('按下', '松开', '单击', '长按', '双击')[event]))
        # Neither an IMU-only consumer nor another ring's subscriber receives buttons.
        for reader in (only_imu, other_ring):
            with self.assertRaises(TimeoutError):
                await asyncio.wait_for(reader.readline(), 0.05)
        # Unknown codes and stale notifications from a disconnected client are ignored.
        ring._notify(ring.client, b'\x27\x02' + struct.pack('<HBI', 6, 5, 13000))
        ring._notify(object(), b'\x27\x02' + struct.pack('<HBI', 7, 0, 14000))
        with self.assertRaises(TimeoutError):
            await asyncio.wait_for(both.readline(), 0.05)


if __name__ == '__main__':
    unittest.main()
