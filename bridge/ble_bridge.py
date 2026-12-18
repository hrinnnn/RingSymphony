# /// script
# requires-python = ">=3.10"
# dependencies = ["bleak>=0.22,<3", "websockets>=14,<17"]
# ///
"""Connect up to two Ringo rings directly over BLE; stream IMU and buttons to the game."""

import argparse
import asyncio
import json
import logging
import math
import platform
import re
import struct
import time
from dataclasses import dataclass

SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"
NORMAL_NOTIFICATIONS = bytes.fromhex("2c 00 00")
IMU_START = b"\x21\x00" + struct.pack("<HHHBB", 200, 200, 2000, 16, 10) + b"\x00\x00"
IMU_STOP = bytes.fromhex("21 01")
IMU_MENU = b"\x21\x00" + struct.pack("<HHHBB", 50, 50, 2000, 16, 10) + b"\x00\x00"
BATTERY_QUERY = bytes.fromhex("29 01")
RUNTIME_QUERY = bytes.fromhex("2c 03")
POWER_RATES = {"active": 200, "menu": 50, "sleep": 0}
IMU_START_TIMEOUT = 3.0
IMU_IDLE_TIMEOUT = 2.0
BATTERY_LEVEL = "00002a19-0000-1000-8000-00805f9b34fb"
BATTERY_INTERVAL = 15
HEADER = struct.Struct("<BBHBI")
SIX_AXES = struct.Struct("<6h")
ACC_SCALE = 9.80665 / 2048
GYR_SCALE = math.pi / 180 / 16.4
DEFAULT_ADDRESSES = ("F3:9A:8D:93:6C:CC", "EC:82:B5:45:3E:1A")
DEFAULT_NAMES = ("Ringo6CCC", "Ringo3E1A")
BUTTONS = (
    ("down", "按下"), ("up", "松开"), ("click", "单击"),
    ("long", "长按"), ("double", "双击"),
)
LOCAL_ORIGIN = re.compile(r"^https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$")
LOG = logging.getLogger("ring-ble")


def decode_notification(data):
    """Return (kind, packet sequence, uptime in ms, samples or button code)."""
    if len(data) < 2 or data[:2] not in (b"\x21\x02", b"\x21\x04", b"\x27\x02"):
        return None
    if len(data) < HEADER.size:
        raise ValueError("truncated notification header")
    cmd, sub, seq, count, uptime = HEADER.unpack_from(data)
    payload = memoryview(data)[HEADER.size:]
    if cmd == 0x27:
        if payload or count >= len(BUTTONS):
            raise ValueError("invalid button notification")
        return "button", seq, uptime, count
    if not count:
        raise ValueError("empty IMU notification")
    if sub == 2:
        if len(payload) != count * SIX_AXES.size:
            raise ValueError("invalid raw IMU length")
        return "imu", seq, uptime, list(SIX_AXES.iter_unpack(payload))
    if len(payload) < SIX_AXES.size + 3:
        raise ValueError("truncated differential IMU prefix")
    first = SIX_AXES.unpack_from(payload)
    widths = [((payload[12 + axis // 2] >> ((axis % 2) * 4)) & 15) + 1 for axis in range(6)]
    bits = payload[15:]
    if len(bits) != ((count - 1) * sum(widths) + 7) // 8:
        raise ValueError("invalid differential IMU length")
    packed = int.from_bytes(bits, "little")
    frames = [first]
    for _ in range(count - 1):
        frame = []
        for value, width in zip(frames[-1], widths):
            modulus = 1 << width
            delta = packed & (modulus - 1)
            if delta & (modulus >> 1):
                delta -= modulus
            frame.append((value + delta + 32768) % 65536 - 32768)
            packed >>= width
        frames.append(tuple(frame))
    return "imu", seq, uptime, frames


@dataclass
class RingStream:
    address: str
    name: str
    connected: bool = False
    last_packet: tuple | None = None
    frame_sequence: int = -1
    battery: int | None = None
    sampling_hz: int | None = None
    charging: bool = False

    def status(self):
        item = {"address": self.address, "name": self.name, "connected": self.connected}
        if self.connected and self.battery is not None:
            item["battery"] = self.battery
        if self.sampling_hz is not None:
            item["samplingHz"] = self.sampling_hz
        item["charging"] = self.charging
        return item

    def messages(self, data, host_received_ms=None):
        decoded = decode_notification(data)
        if decoded is None:
            return
        kind, seq, uptime, content = decoded
        identity = {"address": self.address, "name": self.name}
        if kind == "button":
            action, label = BUTTONS[content]
            yield {"type": "button", **identity, "timestamp": uptime / 1000,
                   "seq": seq, "event": content, "action": action, "label": label}
            return
        if self.last_packet == (seq, uptime):
            return
        count = len(content)
        if host_received_ms is None:
            host_received_ms = time.time_ns() / 1_000_000
        if self.last_packet is not None:
            last_uptime = self.last_packet[1]
            if uptime < last_uptime:
                self.frame_sequence = -1
            else:
                # Compatibility sequence measures sample slots inferred from
                # uptime. Its gaps do not establish that BLE packets were lost.
                self.frame_sequence += max(0, (uptime - last_uptime + 2) // 5 - count)
        self.last_packet = (seq, uptime)
        for i, sample in enumerate(content):
            self.frame_sequence += 1
            t = uptime / 1000 - (count - 1 - i) / 200
            yield {"type": "imu", **identity, "timestamp": t, "local_timestamp": t,
                   "sequence": self.frame_sequence,
                   "packet_seq": seq, "packet_count": count, "sample_index": i,
                   "host_received_ms": host_received_ms,
                   "acc": [value * ACC_SCALE for value in sample[:3]],
                   "gyr": [value * GYR_SCALE for value in sample[3:]]}


class Bridge:
    def __init__(self):
        self.rings = {}
        self.clients = set()
        self.requests = {}
        self.changed = asyncio.Event()
        self.reconnect_requested = asyncio.Event()

    @property
    def rate(self):
        # Legacy readers that don't negotiate power still expect full-rate data.
        return max((self.requests.get(client, 200) for client in self.clients), default=0)

    def notify_change(self):
        previous = self.changed
        self.changed = asyncio.Event()
        previous.set()

    def status(self):
        return {"type": "status", "rings": [ring.status() for ring in self.rings.values()]}

    async def handle(self, connection):
        await connection.send(json.dumps({"type": "bridge", "source": "ble"}))
        await connection.send(json.dumps(self.status()))
        self.clients.add(connection)
        self.notify_change()
        try:
            async for raw in connection:
                try:
                    command = json.loads(raw)
                except (ValueError, TypeError):
                    continue
                if not isinstance(command, dict):
                    continue
                if command.get("cmd") == "power" and isinstance(command.get("mode"), str) and command["mode"] in POWER_RATES:
                    before = self.rate
                    self.requests[connection] = POWER_RATES[command["mode"]]
                    if self.rate != before:
                        self.notify_change()
                elif command.get('cmd') == 'reconnect':
                    self.reconnect_requested.set()
                    self.publish({'type': 'bridge', 'source': 'ble', 'reconnecting': True})
        finally:
            self.clients.discard(connection)
            self.requests.pop(connection, None)
            self.notify_change()

    def publish(self, message):
        from websockets.asyncio.server import broadcast

        ready = [client for client in self.clients if client.transport.get_write_buffer_size() < 1 << 20]
        broadcast(ready, json.dumps(message, ensure_ascii=False))


async def poll_battery(client, bridge, ring):
    # Read the standard Battery Level independently of the IMU watchdog.
    while ring.connected:
        try:
            data = await asyncio.wait_for(client.read_gatt_char(BATTERY_LEVEL, use_cached=False), timeout=3)
            level = data[0] if len(data) == 1 and data[0] <= 100 else None
        except Exception as error:
            LOG.debug("%s battery unavailable: %s", ring.name, error)
            level = None
        if ring.connected and ring.battery != level:
            ring.battery = level
            bridge.publish(bridge.status())
        await asyncio.sleep(BATTERY_INTERVAL)


async def connect_ring(bridge, ring, device):
    from bleak import BleakClient

    disconnected = asyncio.Event()
    clock = asyncio.get_running_loop().time
    last_imu = None
    requested = 0
    charge_seen = None
    menu_supported = True
    def lost(_client):
        disconnected.set()
        bridge.notify_change()

    def on_data(_sender, data):
        nonlocal last_imu, charge_seen, menu_supported
        host_received_ms = time.time_ns() / 1_000_000
        if data[:2] == b"\x29\x02" and len(data) in (6, 11):
            charge_seen = clock()
            ring.charging = (data[5] & 0x7f) in (1, 2)
            if data[4] <= 100:
                ring.battery = data[4]
            bridge.publish(bridge.status())
            bridge.notify_change()
            return
        if data[:2] == b"\x2c\x04" and len(data) == 29 and data[2] == 1:
            gyro, accel = struct.unpack_from("<HH", data, 10)
            if requested == 50 and (gyro, accel) != (50, 50):
                menu_supported = False
                bridge.notify_change()
            if requested == 200 and (gyro, accel) != (200, 200):
                ring.sampling_hz = 0
                bridge.publish(bridge.status())
                bridge.notify_change()
            return
        # Menu packets never reach the 200 Hz decoder or the gesture history.
        if data[:1] == b"\x21" and (requested != 200 or ring.sampling_hz != 200):
            if requested == 50:
                last_imu = clock()
            return
        try:
            for message in ring.messages(data, host_received_ms):
                if message["type"] == "imu":
                    last_imu = clock()
                bridge.publish(message)
        except ValueError as error:
            LOG.debug("%s ignored a notification: %s", ring.address, error)

    try:
        async with BleakClient(device, disconnected_callback=lost) as client:
            if client.services.get_service(SERVICE) is None:
                raise ValueError("Ringo NUS service unavailable")
            await client.start_notify(TX, on_data)
            await client.write_gatt_char(RX, NORMAL_NOTIFICATIONS, response=False)
            battery_task = None
            try:
                ring.connected = True
                LOG.info("%s connected (%s)", ring.name, ring.address)
                if client.services.get_service("0000180f-0000-1000-8000-00805f9b34fb") is not None:
                    battery_task = asyncio.create_task(poll_battery(client, bridge, ring))
                deadline = next_charge_check = 0
                initialized = False
                while not disconnected.is_set() and bridge.clients:
                    changed = bridge.changed
                    target = bridge.rate
                    if ring.charging or (target == 50 and not menu_supported):
                        target = 0
                    if target != requested or not initialized:
                        initialized = True
                        if requested:
                            requested = ring.sampling_hz = 0
                            await client.write_gatt_char(RX, IMU_STOP, response=False)
                            ring.last_packet, ring.frame_sequence = None, -1
                            bridge.publish(bridge.status())
                        last_imu = None
                        requested = ring.sampling_hz = target
                        if target:
                            try:
                                await client.write_gatt_char(RX, IMU_START if target == 200 else IMU_MENU, response=False)
                            except Exception:
                                if target != 50:
                                    raise
                                menu_supported = False
                                continue
                            deadline = clock() + IMU_START_TIMEOUT
                        bridge.publish(bridge.status())
                        if target:
                            try:
                                await client.write_gatt_char(RX, RUNTIME_QUERY, response=False)
                            except Exception as error:
                                LOG.debug("Runtime status unavailable: %s", error)
                    if requested == 200 and ring.sampling_hz != 200:
                        # A charger can inhibit IMU startup. Check before retrying BLE.
                        deadline = 0
                        last_imu = None
                    remaining = None
                    if requested:
                        remaining = (last_imu + IMU_IDLE_TIMEOUT if last_imu is not None else deadline) - clock()
                        if remaining <= 0:
                            if requested == 50:
                                menu_supported = False
                                continue
                            if charge_seen is None or clock() - charge_seen > IMU_START_TIMEOUT:
                                await client.write_gatt_char(RX, BATTERY_QUERY, response=False)
                                try:
                                    await asyncio.wait_for(changed.wait(), 0.4)
                                except asyncio.TimeoutError:
                                    pass
                            if ring.charging or bridge.rate != requested or (last_imu and clock() - last_imu < IMU_IDLE_TIMEOUT):
                                continue
                            reason = "no initial IMU data" if last_imu is None else "IMU stream stalled"
                            LOG.warning("%s: %s; restarting BLE connection", ring.name, reason)
                            break
                    elif ring.charging:
                        if clock() >= next_charge_check:
                            if charge_seen is not None and clock() - charge_seen > 30:
                                break
                            next_charge_check = clock() + 8
                            await client.write_gatt_char(RX, BATTERY_QUERY, response=False)
                        remaining = max(0, next_charge_check - clock())
                    try:
                        await asyncio.wait_for(changed.wait(), remaining)
                    except asyncio.TimeoutError:
                        pass
            finally:
                if battery_task is not None:
                    battery_task.cancel()
                    await asyncio.gather(battery_task, return_exceptions=True)
                try:
                    if requested:
                        await asyncio.wait_for(client.write_gatt_char(RX, IMU_STOP, response=False), timeout=1)
                except Exception as error:
                    LOG.debug("%s could not stop IMU: %s", ring.address, error)
    except Exception as error:
        LOG.warning("%s: %s", ring.address, error)
    finally:
        if ring.connected:
            ring.connected = False
            ring.battery = None
            ring.sampling_hz = 0
            ring.charging = False
            bridge.publish(bridge.status())
            LOG.info("%s disconnected", ring.name)


async def scan_rings():
    from bleak import BleakScanner

    # Ringo firmware advertises the SMP service, not NUS — NUS is only present
    # in the GATT table after connecting — so macOS must scan unfiltered or it
    # never sees the rings. CoreBluetooth uses local UUIDs rather than MAC
    # addresses. macOS 12.0–12.2 silently requires a nonempty service filter
    # for command-line scans, so fall back to the NUS filter only if unfiltered
    # discovery returns nothing.
    found = await BleakScanner.discover(timeout=3, return_adv=True)
    if platform.system() == "Darwin" and not found:
        found = await BleakScanner.discover(timeout=3, return_adv=True, service_uuids=[SERVICE])
    return found


def resolve_named_devices(candidates, pinned):
    """Resolve exact advertised names once, then retain UUIDs across reconnects."""
    groups = {name: {} for name in pinned}
    for device, adv in candidates.values():
        name = (adv.local_name or device.name or "").casefold()
        if name in groups:
            groups[name][device.address.casefold()] = (device, adv)
    allowed = {}
    for name, devices in groups.items():
        if pinned[name] is None:
            if len(devices) > 1:
                LOG.warning("Multiple rings named %s; use --scan and --addresses UUID to select one", name)
                continue
            if devices:
                pinned[name] = next(iter(devices))
                LOG.info("Resolved %s: %s", name, pinned[name])
        # A connected ring may no longer advertise its name; its pinned UUID
        # remains authoritative even after a manual reconnect.
        for device, adv in candidates.values():
            if device.address.casefold() == pinned[name]:
                allowed[pinned[name]] = (device, adv)
    return allowed


async def run(port, prefix, addresses, *, names=()):
    from websockets.asyncio.server import serve

    bridge = Bridge()
    selected = {address.casefold(): address for address in addresses}
    pinned = {name.casefold(): None for name in names}
    if selected:
        LOG.info('Allowed rings: %s', ', '.join(selected.values()))
    if pinned:
        LOG.info('Allowed ring names (macOS): %s', ', '.join(names))
    tasks = {}
    hinted = False
    async with serve(bridge.handle, "127.0.0.1", port, origins=[None, LOCAL_ORIGIN]):
        LOG.info("ws://127.0.0.1:%s", port)
        try:
            while True:
                if not bridge.clients:
                    for task in tasks.values():
                        task.cancel()
                    await asyncio.gather(*tasks.values(), return_exceptions=True)
                    tasks.clear()
                    if not bridge.clients:
                        await bridge.changed.wait()
                    continue
                if bridge.reconnect_requested.is_set():
                    bridge.reconnect_requested.clear()
                    for task in tasks.values():
                        task.cancel()
                    await asyncio.gather(*tasks.values(), return_exceptions=True)
                    tasks.clear()
                    for ring in bridge.rings.values():
                        ring.connected = False
                        ring.last_packet = None
                        ring.frame_sequence = -1
                    bridge.publish(bridge.status())
                    LOG.info('Reconnecting rings: restarting BLE scan')
                tasks = {key: task for key, task in tasks.items() if not task.done()}
                if len(tasks) < (len(selected) or len(pinned) or 2):
                    try:
                        candidates = await scan_rings()
                    except Exception as error:
                        LOG.warning("BLE scan: %s", error)
                        candidates = {}
                    if pinned:
                        candidates = resolve_named_devices(candidates, pinned)
                    if not candidates and not hinted:
                        hinted = True
                        LOG.info("No BLE devices found; allow Bluetooth for this terminal in System Settings → "
                                 "Privacy & Security → Bluetooth, and check that the rings are on and not "
                                 "connected to another device")
                    for device, adv in candidates.values():
                        if not bridge.clients:
                            break
                        key = device.address.casefold()
                        name = adv.local_name or device.name or ""
                        if key in tasks or (selected and key not in selected):
                            continue
                        if not selected and not pinned and key not in bridge.rings and not name.casefold().startswith(prefix.casefold()):
                            continue
                        if key not in bridge.rings and len(bridge.rings) >= 2:
                            continue
                        ring = bridge.rings.setdefault(key, RingStream(device.address, name or "Ringo"))
                        tasks[key] = asyncio.create_task(connect_ring(bridge, ring, device))
                try:
                    await asyncio.wait_for(bridge.reconnect_requested.wait(), 1)
                except asyncio.TimeoutError:
                    pass
        finally:
            for task in tasks.values():
                task.cancel()
            await asyncio.gather(*tasks.values(), return_exceptions=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--prefix", default="Ringo")
    parser.add_argument("--addresses", nargs="+", metavar="ADDRESS",
                        help="allowed MAC addresses or macOS UUIDs (overrides default ring selection)")
    parser.add_argument("--scan", action="store_true", help="list nearby BLE names and MAC addresses / macOS UUIDs, then exit")
    args = parser.parse_args()
    macos = platform.system() == "Darwin"
    defaults = () if macos else DEFAULT_ADDRESSES
    addresses = [address.strip() for entry in (args.addresses if args.addresses is not None else defaults)
                 for address in entry.split(",") if address.strip()]
    if args.addresses is not None and not addresses:
        parser.error("--addresses requires at least one nonempty address or UUID")
    if len(set(address.casefold() for address in addresses)) > 2:
        parser.error("--addresses accepts at most two devices")
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if macos:
        if args.addresses and any(re.fullmatch(r"(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", address) for address in addresses):
            parser.error("macOS requires local device UUIDs, not MAC addresses; run npm run ring -- --scan")

    async def scan_and_print():
        candidates = await scan_rings()
        for device, adv in candidates.values():
            print(f"{adv.local_name or device.name or '(unnamed)'}\t{device.address}")
        if not candidates:
            LOG.info("No BLE devices found; check Bluetooth permissions, ring power and other connected apps")

    try:
        if args.scan:
            asyncio.run(scan_and_print())
        elif macos and args.addresses is None:
            asyncio.run(run(args.port, args.prefix, addresses, names=DEFAULT_NAMES))
        else:
            asyncio.run(run(args.port, args.prefix, addresses))
    except KeyboardInterrupt:
        pass
    except OSError as error:
        parser.exit(1, f"Unable to open WebSocket server: {error}\n")


if __name__ == "__main__":
    main()
