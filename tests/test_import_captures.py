import importlib.util
import json
import tempfile
import unittest
from pathlib import Path


spec = importlib.util.spec_from_file_location(
    "import_captures", Path(__file__).resolve().parents[1] / "tools" / "import-captures.py",
)
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)


class ImportTests(unittest.TestCase):
    def test_free_capture_preserves_cursor_and_decision_records(self):
        record = {"kind": "game", "durationMs": 1000, "finishReason": "returned", "startAtMs": 10000,
                  "hands": {"A": "right"}, "gaps": [], "game": {
                      "level": {"title": "自由指挥", "mode": "free"},
                      "clock": {"atMs": 10000, "songSeconds": 0},
                      "events": [{"address": "A", "hand": "right", "type": "strike", "t": 80.1,
                                  "receivedAtMs": 10200}],
                      "free": {"version": 1, "sampleIntervalMs": 100,
                               "samples": [{"receivedAtMs": 10100, "hands": {"left": None,
                                            "right": {"x": 0.5, "y": 0.4, "source": "camera", "drawing": True}}}],
                               "actions": [{"receivedAtMs": 10150, "type": "lasso-select", "hand": "right",
                                            "parts": ["flute"], "trail": [{"x": 10, "y": 20}]}]}}}
        frames = [{"address": "A", "hand": "right", "timestamp": 80.0, "sequence": 1,
                   "receivedMs": 0, "acc": [0, 0, 9.81], "gyr": [0, 0, 0]}]
        imported = capture.session_for(record, frames, {"A": "ring-01"})
        game = imported["game"]
        self.assertEqual(game["level"]["mode"], "free")
        self.assertNotIn("chart", game)
        self.assertEqual(game["events"][0]["device"], "ring-01")
        self.assertEqual(game["events"][0]["t"], 0.1)
        self.assertEqual(game["events"][0]["receivedMs"], 200)
        self.assertEqual(game["free"]["samples"][0]["receivedMs"], 100)
        self.assertTrue(game["free"]["samples"][0]["hands"]["right"]["drawing"])
        action = game["free"]["actions"][0]
        self.assertEqual(action["receivedMs"], 150)
        self.assertEqual(action["parts"], ["flute"])
        self.assertEqual(action["trail"], [{"x": 10, "y": 20}])
        self.assertNotIn("receivedAtMs", action)

    def test_paired_study_keeps_trial_and_video_alignment(self):
        record = {"kind": "group", "durationMs": 5000, "finishReason": "complete",
                  "hands": {"A": "right"}, "exercise": "natural-intents", "performingHand": "both",
                  "studyId": "session", "task": "explore", "sessionOffsetMs": 820.25,
                  "effects": [{"effect": "beat", "replays": 1}], "plannedCount": 1,
                  "trials": [{"shownAtMs": 500, "endedAtMs": 4500, "intent": "beat", "repetition": 1}]}
        imported = capture.session_for(record, [], {"A": "ring-01"})
        self.assertEqual(imported["sessionOffsetMs"] + imported["trials"][0]["shownAtMs"], 1320.25)
        self.assertEqual(imported["effects"], record["effects"])

    def test_right_point_keeps_its_hand_and_exercise_label(self):
        record = {"kind": "group", "durationMs": 100, "finishReason": "complete",
                  "hands": {"A": "right"}, "exercise": "point-right", "performingHand": "right",
                  "plannedCount": 1, "trials": [{"shownAtMs": 0, "endedAtMs": 100}]}
        imported = capture.session_for(record, [], {"A": "ring-01"})
        self.assertEqual(imported["exercise"], "point-right")
        self.assertEqual(imported["performingHand"], "right")
        self.assertEqual(set(imported["streams"]), {"right"})

    def test_group_and_game_buttons_use_their_own_device_time_origin(self):
        hands = {"left-address": "left", "right-address": "right"}
        left = {"hand": "left", "address": "left-address", "timestamp": 150.000,
                "receivedMs": 20, "seq": 433, "event": 2, "action": "click", "label": "单击"}
        right = {"hand": "right", "address": "right-address", "timestamp": 37.020,
                 "receivedMs": 29, "seq": 14, "event": 3, "action": "long", "label": "长按"}
        common = {"id": "id", "durationMs": 100, "finishReason": "complete",
                  "hands": hands, "buttons": [left, right]}
        frames = [
            {"address": address, "hand": hand, "timestamp": start + i / 200, "receivedMs": 22 + i * 5,
             "sequence": 50 + i, "acc": [0, 0, 9.81], "gyr": [0, 0, 0]}
            for address, hand, start in (("left-address", "left", 150.005), ("right-address", "right", 37.010))
            for i in range(3)
        ]
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "original"
            destination = Path(tmp) / "imported"
            group = source / "groups" / "ring-test.json"
            game = source / "games" / "test" / "game.json"
            capture.write(group, {**common, "kind": "group", "exercise": "beat-natural", "performingHand": "both",
                                  "frames": frames, "plannedCount": 1, "trials": [{"shownAtMs": 0, "endedAtMs": 100}]})
            capture.write(game, {**common, "kind": "game", "frameCount": len(frames), "gaps": [],
                                 "game": {"level": {"title": "Test"}}})
            game.with_name("imu.jsonl").write_text("".join(json.dumps(row) + "\n" for row in [
                {"type": "session", "id": "id"}, *frames, {"type": "end", "frames": len(frames)},
            ]), encoding="utf-8")
            before = {path: path.read_bytes() for path in source.rglob("*") if path.is_file()}
            capture.import_captures(source, destination)
            for file in ("groups/01-beat-natural.json", "games/01.json"):
                imported = capture.load(destination / file)
                self.assertEqual(imported["streams"]["left"]["t"], [0, 0.005, 0.01])
                self.assertEqual(imported["streams"]["right"]["t"], [0, 0.005, 0.01])
                self.assertEqual(len(imported["buttons"]), 2)
                for raw, relative, event in zip((left, right), (-0.005, 0.01), imported["buttons"]):
                    self.assertEqual(event["timestamp"], relative)
                    self.assertEqual(event["device"], imported["streams"][raw["hand"]]["device"])
                    for key in ("hand", "receivedMs", "seq", "event", "action", "label"):
                        self.assertEqual(event[key], raw[key])
                    self.assertNotIn("address", event)
            self.assertEqual({path: path.read_bytes() for path in before}, before)
            with self.assertRaises(FileExistsError):
                capture.import_captures(source, source)

    def test_button_without_imu_anchor_keeps_its_timestamp_basis(self):
        record = {"kind": "group", "durationMs": 100, "finishReason": "partial",
                  "hands": {"A": "left"}, "trials": [],
                  "buttons": [{"hand": "left", "address": "A", "timestamp": 90.0, "receivedMs": 20}]}
        result = capture.session_for(record, [], {"A": "ring-01"})
        self.assertEqual(result["buttons"][0]["timestamp"], 90)
        self.assertEqual(result["buttons"][0]["timestampBasis"], "device_uptime")
