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
IMU_START_TIMEOUT = 3.0
IMU_IDLE_TIMEOUT = 2.0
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

    def status(self):
        return {"address": self.address, "name": self.name, "connected": self.connected}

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
        self.reconnect_requested = asyncio.Event()

    def status(self):
        return {"type": "status", "rings": [ring.status() for ring in self.rings.values()]}

    async def handle(self, connection):
        await connection.send(json.dumps({"type": "bridge", "source": "ble"}))
        await connection.send(json.dumps(self.status()))
        self.clients.add(connection)
        try:
            async for raw in connection:
                try:
                    command = json.loads(raw)
                except (ValueError, TypeError):
                    continue
                if isinstance(command, dict) and command.get('cmd') == 'reconnect':
                    self.reconnect_requested.set()
                    self.publish({'type': 'bridge', 'source': 'ble', 'reconnecting': True})
        finally:
            self.clients.discard(connection)

    def publish(self, message):
        from websockets.asyncio.server import broadcast

        ready = [client for client in self.clients if client.transport.get_write_buffer_size() < 1 << 20]
        broadcast(ready, json.dumps(message, ensure_ascii=False))


async def connect_ring(bridge, ring, device):
    from bleak import BleakClient

    disconnected = asyncio.Event()
    clock = asyncio.get_running_loop().time
    last_imu = None

    def on_data(_sender, data):
        nonlocal last_imu
        host_received_ms = time.time_ns() / 1_000_000
        try:
            for message in ring.messages(data, host_received_ms):
                if message["type"] == "imu":
                    last_imu = clock()
                bridge.publish(message)
        except ValueError as error:
            LOG.debug("%s ignored a notification: %s", ring.address, error)

    try:
        async with BleakClient(device, disconnected_callback=lambda _: disconnected.set()) as client:
            if client.services.get_service(SERVICE) is None:
                raise ValueError("Ringo NUS service unavailable")
            await client.start_notify(TX, on_data)
            await client.write_gatt_char(RX, NORMAL_NOTIFICATIONS, response=False)
            try:
                await client.write_gatt_char(RX, IMU_START, response=False)
                ring.connected = True
                bridge.publish(bridge.status())
                LOG.info("%s connected (%s)", ring.name, ring.address)
                deadline = clock() + IMU_START_TIMEOUT
                while not disconnected.is_set():
                    if last_imu is not None:
                        deadline = last_imu + IMU_IDLE_TIMEOUT
                    remaining = deadline - clock()
                    if remaining <= 0:
                        reason = "no initial IMU data" if last_imu is None else "IMU stream stalled"
                        LOG.warning("%s: %s; restarting BLE connection", ring.name, reason)
                        break
                    try:
                        await asyncio.wait_for(disconnected.wait(), remaining)
                    except asyncio.TimeoutError:
                        # A valid sample may have moved the deadline while we waited.
                        pass
            finally:
                try:
                    await asyncio.wait_for(client.write_gatt_char(RX, IMU_STOP, response=False), timeout=1)
                except Exception as error:
                    LOG.debug("%s could not stop IMU: %s", ring.address, error)
    except Exception as error:
        LOG.warning("%s: %s", ring.address, error)
    finally:
        if ring.connected:
            ring.connected = False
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
