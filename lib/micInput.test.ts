import { test } from "node:test";
import assert from "node:assert/strict";
import { preferredInput } from "./micInput.ts";

const mic = (deviceId: string, label: string, groupId = deviceId) => ({ kind: "audioinput" as const, deviceId, label, groupId });
const realtek = mic("r1", "Micrófono (Realtek(R) Audio)", "g-realtek");
const focusrite = mic("f1", "Analogue 1 + 2 (Focusrite USB Audio)", "g-focus");

test("an audio interface wins over the laptop mic", () => {
  assert.equal(preferredInput([mic("default", "Predeterminado - Micrófono (Realtek(R) Audio)", "g-realtek"), realtek, focusrite], "g-realtek"), "f1");
});

test("no interface plugged in: stay on the default", () => {
  assert.equal(preferredInput([realtek, mic("w1", "Micrófono (HD Webcam)")], "g-realtek"), undefined);
});

test("the interface already is the default: no reopen", () => {
  assert.equal(preferredInput([mic("default", "Default - Analogue 1 + 2 (Focusrite USB Audio)", "g-focus"), realtek, focusrite], "g-focus"), undefined);
  assert.equal(preferredInput([realtek, focusrite], "g-focus"), undefined);
});

test("Windows' communications entry is never picked", () => {
  assert.equal(preferredInput([mic("communications", "Comunicaciones - Analogue 1 + 2 (Focusrite USB Audio)", "g-focus"), realtek, focusrite], "g-realtek"), "f1");
});

test("AirPods and Zoom's virtual device aren't interfaces", () => {
  assert.equal(preferredInput([mic("a1", "AirPods Pro"), mic("z1", "Zoom Audio Device")], "x"), undefined);
});
