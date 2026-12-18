import asyncio
import json
import logging
from pathlib import Path
import shutil
import struct
import types
import unittest
from unittest.mock import AsyncMock, patch

from bridge.ble_bridge import (
    BATTERY_LEVEL, poll_battery, BATTERY_QUERY, RUNTIME_QUERY, IMU_MENU,
    ACC_SCALE, BUTTONS, DEFAULT_ADDRESSES, DEFAULT_NAMES, GYR_SCALE, IMU_START, IMU_STOP, LOCAL_ORIGIN, NORMAL_NOTIFICATIONS,
    RX, SERVICE, TX, Bridge, RingStream, connect_ring, decode_notification, main, resolve_named_devices, run, scan_rings,
)

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve
from websockets.exceptions import InvalidStatus


def header(command, subtype, sequence, count, uptime):
    return struct.pack("<BBHBI", command, subtype, sequence, count, uptime)


RAW = header(0x21, 2, 65535, 2, 1010) + struct.pack(
    "<12h", -1, 0, 2048, 164, -164, 0, -2048, 2048, 0, 0, 1640, -1640,
)


class DecodeTests(unittest.TestCase):
    def test_default_cli_limits_connections_to_the_requested_rings(self):
        received = []
        async def capture_run(port, prefix, addresses):
            received.extend(addresses)
        with patch('sys.argv', ['ble_bridge.py']), patch('bridge.ble_bridge.run', capture_run), \
                patch('bridge.ble_bridge.platform.system', return_value='Windows'):
            main()
        self.assertEqual(received, ['F3:9A:8D:93:6C:CC', 'EC:82:B5:45:3E:1A'])

    def test_macos_defaults_use_exact_names_but_explicit_uuids_override_them(self):
        received = []
        async def capture_run(port, prefix, addresses, *, names=()):
            received.append((addresses, names))
        uuid = '243E23AE-4A99-406C-B317-18F1BD7B4CBE'
        with patch('bridge.ble_bridge.platform.system', return_value='Darwin'), \
                patch('bridge.ble_bridge.run', capture_run):
            with patch('sys.argv', ['ble_bridge.py']):
                main()
            with patch('sys.argv', ['ble_bridge.py', '--addresses', uuid]):
                main()
            with patch('sys.argv', ['ble_bridge.py', '--addresses', DEFAULT_ADDRESSES[0]]):
                with self.assertRaises(SystemExit) as error:
                    main()
                self.assertEqual(error.exception.code, 2)
        self.assertEqual(received, [([], DEFAULT_NAMES), ([uuid], ())])

    def test_empty_address_override_cannot_enable_unrestricted_scanning(self):
        with patch('sys.argv', ['ble_bridge.py', '--addresses', ',']), self.assertRaises(SystemExit):
            main()

    def test_macos_scan_cli_prints_local_uuid_without_starting_bridge(self):
        uuid = '243E23AE-4A99-406C-B317-18F1BD7B4CBE'
        found = {uuid: (types.SimpleNamespace(address=uuid, name='cached'),
                        types.SimpleNamespace(local_name='Ringo6CCC'))}
        with patch('bridge.ble_bridge.platform.system', return_value='Darwin'), \
                patch('sys.argv', ['ble_bridge.py', '--scan']), \
                patch('bridge.ble_bridge.scan_rings', AsyncMock(return_value=found)), \
                patch('bridge.ble_bridge.run') as bridge_run, patch('builtins.print') as output:
            main()
        output.assert_called_once_with(f'Ringo6CCC\t{uuid}')
        bridge_run.assert_not_called()

    def test_macos_name_resolution_rejects_ambiguity_and_pins_uuid(self):
        def candidates(rows):
            return {address: (types.SimpleNamespace(address=address, name=name),
                              types.SimpleNamespace(local_name=advertised))
                    for address, name, advertised in rows}
        pinned = {name.casefold(): None for name in DEFAULT_NAMES}
        rings = candidates([
            ('uuid-a', 'cached name', 'Ringo6CCC'),
            ('uuid-b', 'Ringo3E1A', None),
            ('uuid-x', 'Ringo6CCC extra', None),
            ('uuid-y', 'Other6CCC', None),
        ])
        self.assertEqual(set(resolve_named_devices(rings, pinned)), {'uuid-a', 'uuid-b'})
        # The original UUID survives a lost/changed name and cannot be replaced
        # by another device advertising the same name on a later scan.
        changed = candidates([('uuid-a', None, None), ('uuid-c', 'Ringo6CCC', None)])
        self.assertEqual(set(resolve_named_devices(changed, pinned)), {'uuid-a'})
        pinned = {name.casefold(): None for name in DEFAULT_NAMES}
        ambiguous = candidates([('uuid-a', 'Ringo6CCC', None), ('uuid-c', 'Ringo6CCC', None),
                                ('uuid-b', 'Ringo3E1A', None)])
        with self.assertLogs('ring-ble', level='WARNING'):
            self.assertEqual(set(resolve_named_devices(ambiguous, pinned)), {'uuid-b'})
        self.assertIsNone(pinned['ringo6ccc'])

    def test_commands_and_raw(self):
        self.assertEqual(NORMAL_NOTIFICATIONS.hex(), "2c0000")
        self.assertEqual(IMU_START.hex(), "2100c800c800d007100a0000")
        self.assertEqual(decode_notification(RAW), (
            "imu", 65535, 1010, [(-1, 0, 2048, 164, -164, 0), (-2048, 2048, 0, 0, 1640, -1640)],
        ))
        ring = RingStream("A", "Ringo Left")
        first, last = ring.messages(RAW, 1_790_000_000_012.5)
        self.assertAlmostEqual(first["timestamp"], 1.005)
        self.assertEqual(first["timestamp"], first["local_timestamp"])
        self.assertEqual(first["acc"], [-ACC_SCALE, 0, 9.80665])
        self.assertAlmostEqual(first["gyr"][0], 164 * GYR_SCALE)
        self.assertEqual(last["sequence"], 1)
        self.assertEqual([frame["packet_seq"] for frame in (first, last)], [65535, 65535])
        self.assertEqual([frame["packet_count"] for frame in (first, last)], [2, 2])
        self.assertEqual([frame["sample_index"] for frame in (first, last)], [0, 1])
        self.assertEqual([frame["host_received_ms"] for frame in (first, last)], [1_790_000_000_012.5] * 2)
        self.assertEqual(list(ring.messages(RAW)), [])
        next_frame = next(ring.messages(header(0x21, 2, 1, 1, 1025) + bytes(12)))
        self.assertEqual(next_frame["sequence"], 4)
        self.assertEqual(next_frame["packet_seq"], 1)
        reset = next(ring.messages(header(0x21, 2, 0, 1, 5) + bytes(12)))
        self.assertEqual(reset["sequence"], 0)

    def test_differential_sign_extension_and_wrap(self):
        first = (-32768, 32766, 123, -234, 1000, -1000)
        packet = header(0x21, 4, 42, 3, 5000) + struct.pack("<6h", *first) + bytes.fromhex(
            "f1 32 54 0d 00 10 21 28 00 e0 ee 7d",
        )
        self.assertEqual(decode_notification(packet), ("imu", 42, 5000, [
            first, (-32767, -32767, 119, -242, 984, -1032),
            (32767, 1, 122, -235, 999, -1001),
        ]))
        messages = list(RingStream("A", "Ringo").messages(packet, 100.5))
        self.assertEqual([(row["packet_seq"], row["packet_count"], row["sample_index"],
                           row["host_received_ms"]) for row in messages],
                         [(42, 3, i, 100.5) for i in range(3)])
        with self.assertRaises(ValueError):
            decode_notification(packet[:-1])

    def test_buttons_and_invalid_lengths(self):
        ring = RingStream("B", "Ringo Right")
        for code, (action, label) in enumerate(BUTTONS):
            packet = header(0x27, 2, 19, code, 2015)
            self.assertEqual(list(ring.messages(packet)), [{
                "type": "button", "address": "B", "name": "Ringo Right", "timestamp": 2.015,
                "seq": 19, "event": code, "action": action, "label": label,
            }])
        for packet in (RAW[:-1], b"\x21\x02", header(0x27, 2, 1, 5, 20), packet + b"\0"):
            with self.assertRaises(ValueError):
                decode_notification(packet)
        self.assertIsNone(decode_notification(b"\x27\x03"))

    def test_local_origin_matches_the_whole_header(self):
        for origin in ("http://localhost", "https://127.0.0.1:5173", "http://[::1]:8787"):
            self.assertIsNotNone(LOCAL_ORIGIN.match(origin))
        for origin in ("http://localhost.evil.com", "https://127.0.0.1.example",
                       "http://localhost:5173/path", "https://other.example"):
            self.assertIsNone(LOCAL_ORIGIN.match(origin))


async def run_with_client(*args, **kwargs):
    bridge = Bridge()
    bridge.clients.add(object())
    bridge.publish = lambda message: None
    with patch("bridge.ble_bridge.Bridge", return_value=bridge):
        await run(*args, **kwargs)


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_browsers_no_scan(self):
        with patch("bridge.ble_bridge.scan_rings", new_callable=AsyncMock) as scanner:
            task = asyncio.create_task(run(0, "Ringo", []))
            try:
                await asyncio.sleep(0.15)
                scanner.assert_not_awaited()
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

    async def test_highest_browser_demand_wins(self):
        bridge = Bridge()
        async def expect(rate):
            for _ in range(100):
                if bridge.rate == rate:
                    return
                await asyncio.sleep(0.01)
            self.assertEqual(bridge.rate, rate)
        async with serve(bridge.handle, "127.0.0.1", 0) as server:
            url = f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}"
            async with connect(url) as menu:
                await expect(200)
                await menu.send('{"cmd":"power","mode":"menu"}')
                await expect(50)
                async with connect(url) as game:
                    await expect(200)
                    await game.send('{"cmd":"power","mode":"active"}')
                    await menu.send('{"cmd":"power","mode":"sleep"}')
                    await asyncio.sleep(0.05)
                    self.assertEqual(bridge.rate, 200)
                await expect(0)
                await menu.send('{"cmd":"power","mode":"active"}')
                await expect(200)
            await expect(0)

    async def test_power_switches_and_charger_do_not_leak_slow_frames(self):
        bridge = Bridge()
        reader = object()
        bridge.clients.add(reader)
        ring = RingStream("A", "Ringo")
        imu = []
        bridge.publish = lambda m: imu.append(m) if m["type"] == "imu" else None
        commands = asyncio.Queue()
        class Client:
            services = types.SimpleNamespace(get_service=lambda uuid: uuid if uuid == SERVICE else None)
            async def __aenter__(self): return self
            async def __aexit__(self, *_): pass
            async def start_notify(self, uuid, callback): self.receive = callback
            async def write_gatt_char(self, uuid, value, *, response):
                if value in (IMU_START, IMU_STOP, IMU_MENU):
                    commands.put_nowait(value)
        client = Client()
        async def expect(cmd):
            self.assertEqual(await asyncio.wait_for(commands.get(), 1), cmd)
        def request(hz):
            bridge.requests[reader] = hz
            bridge.notify_change()
        with patch("bleak.BleakClient", return_value=client):
            task = asyncio.create_task(connect_ring(bridge, ring, object()))
            try:
                await expect(IMU_START)
                request(50)
                await expect(IMU_STOP)
                await expect(IMU_MENU)
                client.receive(None, RAW)
                request(0)
                await expect(IMU_STOP)
                client.receive(None, RAW)
                self.assertEqual(imu, [])
                request(200)
                await expect(IMU_START)
                client.receive(None, RAW)
                self.assertEqual(len(imu), 2)
                client.receive(None, bytes.fromhex("29 02 00 00 50 01"))
                await expect(IMU_STOP)
                self.assertTrue(ring.charging)
                client.receive(None, bytes.fromhex("29 02 00 00 50 00"))
                await expect(IMU_START)
                self.assertFalse(ring.charging)
                bridge.clients.clear()
                bridge.notify_change()
                await expect(IMU_STOP)
                await asyncio.wait_for(task, 1)
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

    async def test_battery_poll_clears_failed_reads_and_preserves_zero(self):
        ring = RingStream("A", "Ringo Left", connected=True)
        bridge = Bridge()
        bridge.rings["A"] = ring
        events = []
        bridge.publish = lambda message: events.append(message["rings"][0].get("battery"))
        samples = iter([b"\x25", b"\x25", b"\xff", b"\x00", OSError("busy"), b"\x64"])
        async def read(uuid, *, use_cached):
            self.assertEqual(uuid, BATTERY_LEVEL)
            self.assertFalse(use_cached)
            value = next(samples)
            if isinstance(value, Exception):
                raise value
            return value

        async def pause(_):
            if events and events[-1] == 100:
                ring.connected = False

        with patch("bridge.ble_bridge.asyncio.sleep", pause):
            await asyncio.wait_for(poll_battery(types.SimpleNamespace(read_gatt_char=read), bridge, ring), 1)
        self.assertEqual(events, [37, None, 0, None, 100])
        self.assertNotIn("battery", ring.status())

    async def test_macos_scan_is_unfiltered_so_rings_advertising_only_smp_are_found(self):
        # Ringo firmware advertises the SMP service; NUS exists only in the GATT
        # table. A NUS advertisement filter would hide both rings on macOS.
        uuid = '243E23AE-4A99-406C-B317-18F1BD7B4CBE'
        calls = []
        class Scanner:
            @staticmethod
            async def discover(**options):
                calls.append(options)
                return {uuid: (types.SimpleNamespace(address=uuid, name='Ringo6CCC'),
                               types.SimpleNamespace(local_name='Ringo6CCC',
                                                     service_uuids=['8d53dc1d-1db7-4cd3-868b-8a527460aa84']))}
        with patch.dict('sys.modules', {'bleak': types.SimpleNamespace(BleakScanner=Scanner)}), \
                patch('bridge.ble_bridge.platform.system', return_value='Darwin'):
            found = await scan_rings()
        self.assertIn(uuid, found)
        self.assertEqual(calls, [{'timeout': 3, 'return_adv': True}])

    async def test_macos_scan_falls_back_to_nus_filter_when_unfiltered_scan_is_empty(self):
        # macOS 12.0–12.2 command-line scans need a nonempty service filter.
        uuid = '243E23AE-4A99-406C-B317-18F1BD7B4CBE'
        calls = []
        class Scanner:
            @staticmethod
            async def discover(**options):
                calls.append(options)
                if 'service_uuids' not in options:
                    return {}
                return {uuid: (types.SimpleNamespace(address=uuid, name='Ringo6CCC'),
                               types.SimpleNamespace(local_name='Ringo6CCC'))}
        with patch.dict('sys.modules', {'bleak': types.SimpleNamespace(BleakScanner=Scanner)}), \
                patch('bridge.ble_bridge.platform.system', return_value='Darwin'):
            found = await scan_rings()
        self.assertIn(uuid, found)
        self.assertEqual([('service_uuids' in call) for call in calls], [False, True])

    async def test_macos_named_rings_reconnect_without_switching_to_another_uuid(self):
        scans, attempts = [], []
        reconnected = asyncio.Event()
        class Scanner:
            @staticmethod
            async def discover(**options):
                self.assertNotIn('service_uuids', options)
                scans.append(True)
                rows = [('uuid-a', 'Ringo6CCC'), ('uuid-b', 'Ringo3E1A'), ('uuid-x', 'RingoOther')]
                if len(scans) > 1:
                    rows += [('uuid-c', 'Ringo6CCC')]
                return {address: (types.SimpleNamespace(address=address, name=name),
                                  types.SimpleNamespace(local_name=name)) for address, name in rows}
        async def connection(bridge, ring, device):
            self.assertEqual(ring.address, device.address)
            attempts.append(ring.address)
            ring.connected = True
            if len(attempts) == 2:
                bridge.reconnect_requested.set()
            if len(attempts) == 4:
                reconnected.set()
            await asyncio.Future()
        with patch.dict('sys.modules', {'bleak': types.SimpleNamespace(BleakScanner=Scanner)}), \
                patch('bridge.ble_bridge.platform.system', return_value='Darwin'), \
                patch('bridge.ble_bridge.connect_ring', connection):
            task = asyncio.create_task(run_with_client(0, 'Ringo', [], names=DEFAULT_NAMES))
            try:
                await asyncio.wait_for(reconnected.wait(), 4)
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        self.assertEqual(attempts, ['uuid-a', 'uuid-b', 'uuid-a', 'uuid-b'])

    async def test_address_allowlist_ignores_other_rings_and_matching_names(self):
        devices = [types.SimpleNamespace(address=address, name='Ringo6CCC') for address in
                   ['00:00:00:00:6C:CC', DEFAULT_ADDRESSES[0].lower(), '00:00:00:00:3E:1A', DEFAULT_ADDRESSES[1]]]
        attempts = []
        connected = asyncio.Event()
        class Scanner:
            @staticmethod
            async def discover(**_):
                return {d.address: (d, types.SimpleNamespace(local_name=d.name)) for d in devices}
        async def connection(_bridge, ring, _device):
            attempts.append(ring.address.upper())
            if len(attempts) == 2:
                connected.set()
            await asyncio.Future()
        with patch.dict('sys.modules', {'bleak': types.SimpleNamespace(BleakScanner=Scanner)}), \
                patch('bridge.ble_bridge.connect_ring', connection):
            task = asyncio.create_task(run_with_client(0, 'Ringo', DEFAULT_ADDRESSES))
            try:
                await asyncio.wait_for(connected.wait(), 4)
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        self.assertEqual(attempts, list(DEFAULT_ADDRESSES), 'matching names and suffixes must not bypass full-address filtering')

    async def test_manual_reconnect_cancels_connection_and_scans_again(self):
        device = types.SimpleNamespace(address='A', name='Ringo A')
        attempts, stopped = [], []
        reconnected = asyncio.Event()

        class Scanner:
            @staticmethod
            async def discover(**_):
                return {'A': (device, types.SimpleNamespace(local_name=device.name))}

        async def connection(bridge, ring, _):
            attempts.append(ring.address)
            if len(attempts) == 1:
                ring.connected = True
                ring.last_packet = (10, 1000)
                ring.frame_sequence = 20
                bridge.reconnect_requested.set()
            else:
                self.assertEqual(stopped, ['A'], 'the old connection must stop before reconnecting')
                self.assertIsNone(ring.last_packet)
                self.assertEqual(ring.frame_sequence, -1)
                reconnected.set()
            try:
                await asyncio.Future()
            finally:
                stopped.append(ring.address)

        with patch.dict('sys.modules', {'bleak': types.SimpleNamespace(BleakScanner=Scanner)}), \
                patch('bridge.ble_bridge.connect_ring', connection):
            task = asyncio.create_task(run_with_client(0, 'Ringo', []))
            try:
                await asyncio.wait_for(reconnected.wait(), 4)
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        self.assertEqual(attempts, ['A', 'A'])
        self.assertEqual(stopped, ['A', 'A'])

    async def test_scanner_retries_the_same_device_with_a_two_ring_limit(self):
        devices = [types.SimpleNamespace(address=address, name=f"Ringo {address}") for address in "ABC"]
        attempts = []
        stopped = []
        reconnected = asyncio.Event()

        class FakeScanner:
            @staticmethod
            async def discover(*, timeout, return_adv):
                self.assertEqual(timeout, 3)
                self.assertTrue(return_adv)
                return {device.address: (device, types.SimpleNamespace(local_name=device.name))
                        for device in devices}

        async def connect_device(_bridge, ring, _device):
            attempts.append(ring.address)
            if ring.address == "A":
                if attempts.count("A") == 1:
                    return  # first connection drops
                reconnected.set()
            try:
                await asyncio.Future()
            finally:
                stopped.append(ring.address)

        with patch.dict("sys.modules", {"bleak": types.SimpleNamespace(BleakScanner=FakeScanner)}), \
                patch("bridge.ble_bridge.connect_ring", connect_device):
            task = asyncio.create_task(run_with_client(0, "Ringo", []))
            try:
                await asyncio.wait_for(reconnected.wait(), 4)
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        self.assertEqual(attempts, ["A", "B", "A"])
        self.assertCountEqual(stopped, ["A", "B"])

    async def test_loopback_origin_and_notifications(self):
        bridge = Bridge()
        ring = RingStream("A", "Ringo Left", connected=True)
        bridge.rings["a"] = ring
        logger = logging.getLogger("test-ble-loopback")
        logger.disabled = True
        async with serve(bridge.handle, "127.0.0.1", 0, origins=[None, LOCAL_ORIGIN], logger=logger) as server:
            port = server.sockets[0].getsockname()[1]
            url = f"ws://127.0.0.1:{port}"
            for origin in (None, f"http://localhost:{port}"):
                async with connect(url, origin=origin) as client:
                    async def read():
                        return json.loads(await asyncio.wait_for(client.recv(), 1))
                    self.assertEqual(await read(), {"type": "bridge", "source": "ble"})
                    self.assertEqual(await read(), {"type": "status", "rings": [ring.status()]})
                    for code, (action, _) in enumerate(BUTTONS):
                        packet = header(0x27, 2, code, code, 1000 + code * 5)
                        bridge.publish(next(ring.messages(packet)))
                        self.assertEqual((await read())["action"], action)
                    for message in ring.messages(RAW):
                        bridge.publish(message)
                        self.assertEqual(await read(), message)
                    ring.connected = False
                    bridge.publish(bridge.status())
                    self.assertFalse((await read())["rings"][0]["connected"])
                    ring.connected = True
                    await client.send('invalid json')
                    await client.send(json.dumps({'cmd': 'unknown'}))
                    await client.send(json.dumps({'cmd': 'reconnect'}))
                    self.assertEqual(await read(), {'type': 'bridge', 'source': 'ble', 'reconnecting': True})
                    self.assertTrue(bridge.reconnect_requested.is_set())
                    bridge.reconnect_requested.clear()
            with self.assertRaises(InvalidStatus):
                async with connect(url, origin="https://other.example"):
                    self.fail("a remote origin reached the bridge")

    @unittest.skipUnless(shutil.which("node"), "Node.js is required for game input integration")
    async def test_ble_notifications_reach_real_game_input(self):
        bridge = Bridge()
        ring = RingStream("243E23AE-4A99-406C-B317-18F1BD7B4CBE", "Ringo Right", connected=True)
        bridge.rings[ring.address.casefold()] = ring
        async with serve(bridge.handle, "127.0.0.1", 0, origins=[None, LOCAL_ORIGIN]) as server:
            port = server.sockets[0].getsockname()[1]
            fixture = Path(__file__).parent / 'fixtures' / 'ble-input.mjs'
            process = await asyncio.create_subprocess_exec(shutil.which('node'), str(fixture),
                f'ws://127.0.0.1:{port}', ring.address, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
            async def transmit():
                while not bridge.clients:
                    await asyncio.sleep(0.01)
                for message in ring.messages(RAW):
                    bridge.publish(message)
                for code in range(len(BUTTONS)):
                    bridge.publish(next(ring.messages(header(0x27, 2, code, code, 1015 + code * 5))))
                return await process.communicate()
            try:
                stdout, stderr = await asyncio.wait_for(transmit(), 8)
                self.assertEqual(process.returncode, 0, stderr.decode())
                result = json.loads(stdout)
                self.assertEqual(result['actions'], [action for action, _ in BUTTONS])
                self.assertEqual(result['hands'], ['right'] * len(BUTTONS))
                self.assertTrue(result['live'])
                self.assertEqual(result['source'], 'ble')
                self.assertFalse(result['studio'])
            finally:
                if process.returncode is None:
                    process.kill()
                    await process.wait()

    async def test_gatt_setup_and_reconnect(self):
        ring = RingStream("A", "Ringo Left")
        seen = []
        device = object()
        services = types.SimpleNamespace(get_service=lambda uuid: object() if uuid == SERVICE else None)
        mode = "disconnect"

        class FakeClient:
            def __init__(self, discovered, disconnected_callback):
                self.callback = disconnected_callback
                self.services = services
                assert discovered is device

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_):
                seen.append("disconnect")

            async def start_notify(self, uuid, on_data):
                self.receive = on_data
                seen.append(uuid)

            async def write_gatt_char(self, uuid, value, *, response):
                seen.append((uuid, value, response))
                if value == IMU_START:
                    if mode == "disconnect":
                        self.receive(None, RAW)
                        asyncio.get_running_loop().call_soon(self.callback, self)
                    elif mode == "no initial data":
                        self.receive(None, header(0x27, 2, 1, 0, 1000))
                    else:
                        self.receive(None, header(0x21, 2, 1, 1, 1015) + bytes(12))
                elif value == IMU_STOP and seen.count("disconnect") == 0:
                    raise OSError("the device has already disconnected")

        bridge = Bridge()
        bridge.rings["a"] = ring
        bridge.clients.add(object())
        bridge.publish = lambda message: seen.append(message["type"])
        with patch.dict("sys.modules", {"bleak": types.SimpleNamespace(BleakClient=FakeClient)}):
            await connect_ring(bridge, ring, device)
            await connect_ring(bridge, ring, device)
        self.assertFalse(ring.connected)
        setup = [TX, (RX, NORMAL_NOTIFICATIONS, False), (RX, IMU_START, False)]
        teardown = [(RX, IMU_STOP, False), "disconnect", "status"]
        started = ["status", (RX, RUNTIME_QUERY, False)]
        self.assertEqual(seen, setup + ["imu", "imu"] + started + teardown + setup + started + teardown)

        with patch.dict("sys.modules", {"bleak": types.SimpleNamespace(BleakClient=FakeClient)}), \
                patch("bridge.ble_bridge.IMU_START_TIMEOUT", 0.02), \
                patch("bridge.ble_bridge.IMU_IDLE_TIMEOUT", 0.02):
            for mode, notice, forwarded in (
                ("no initial data", "no initial IMU data", "button"),
                ("stream stalls", "IMU stream stalled", "imu"),
            ):
                with self.subTest(mode=mode), self.assertLogs("ring-ble", level="WARNING") as logs:
                    seen.clear()
                    await asyncio.wait_for(connect_ring(bridge, ring, device), 1)
                    self.assertIn(notice, logs.output[0])
                    self.assertEqual(seen, setup + [forwarded] + started + [(RX, BATTERY_QUERY, False)] + teardown)
                    self.assertFalse(ring.connected)


if __name__ == "__main__":
    unittest.main()
