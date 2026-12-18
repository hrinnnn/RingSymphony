import * as THREE from "three"
import { beatFlight, laneLayout, stageHalfFovTangent } from "./lane.js"
import { createRenderBatches } from "./render-batches.js"

// All scenery, people, instruments and UI geometry are original procedural assets.
// Classical hall: black formal wear, one restrained accent per section, gold for the conductor.
const GOLD = 0xe6c98a
const WINE = 0x8d3a45
const CREAM = 0xf3ead7
const BRASS = 0xc4a15a
const SILVER = 0xc5d0d6
const PINK = GOLD
const MINT = SILVER
const LILAC = WINE
const BUTTER = BRASS
const SKY = SILVER
export const SECTION_COLOR = { violin: GOLD, flute: SILVER, horn: BRASS, cello: WINE, piano: CREAM }
const chamberFloorColor = { violin: 0x527da1, flute: 0x608c6b, horn: 0xc09b56, cello: 0xa04652, piano: 0xd58da3 }
const toonRamp = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255, 215, 215, 215, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat)
toonRamp.minFilter = THREE.NearestFilter
toonRamp.magFilter = THREE.NearestFilter
toonRamp.needsUpdate = true
const material = (color, roughness = 0.65, metalness = 0, emissive = 0x000000) => new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive })
const shade = (hex, k) => new THREE.Color(hex).multiplyScalar(k).getHex()
const black = material(0x161a23)
const shoe = material(0x090c12, 0.3)
const white = material(0xf5eee0)
const brass = material(0xbb9353, 0.35, 0.7)
const silver = material(0xc5d8df, 0.24, 0.8)
const oak = material(0x743d1d, 0.4)
const bowWood = material(0xe0a85a, 0.38, 0.05, 0x3a240c)
const glow = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide })
const ivory = material(0xfffaf2)
const gilt = material(BUTTER, 0, 0, 0x3a2a00)
const lip = material(0xa8585f)
const eyeInk = material(0x2b2d3a)
const blush = glow(0xe39a96, 0.3)
const skins = [0xd7a784, 0xa36d4d, 0xf0c7a6, 0xc48b62].map((color) => material(color, 0.8))
const hairColors = [0x1b140f, 0x6a432c, 0xb7aea4, 0x241816, 0x3a2418].map((color) => material(color, 0.5, 0.08))
const suits = Object.fromEntries(Object.entries(SECTION_COLOR).map(([part, color]) => [part, {
  color: new THREE.Color(color),
  coat: material(0x1a1e28, 0.55, 0.06),
  deep: material(0x10131a, 0.7),
  pants: material(0x14161c, 0.6),
}]))
const sectionMat = Object.fromEntries(Object.entries(SECTION_COLOR).map(([part, color]) => [part, material(color)]))

function mesh(parent, geometry, mat, x = 0, y = 0, z = 0) {
  const item = new THREE.Mesh(geometry, mat)
  item.position.set(x, y, z)
  item.castShadow = true
  item.receiveShadow = true
  parent.add(item)
  return item
}
function box(parent, size, mat, x = 0, y = 0, z = 0) {
  return mesh(parent, new THREE.BoxGeometry(...size), mat, x, y, z)
}
function oval(parent, size, mat, x = 0, y = 0, z = 0) {
  const item = mesh(parent, new THREE.SphereGeometry(1, 16, 12), mat, x, y, z)
  item.scale.set(...size)
  return item
}
function rod(parent, a, b, radius, mat, endRadius = radius) {
  const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b)
  const item = mesh(parent, new THREE.CylinderGeometry(endRadius, radius, from.distanceTo(to), 10), mat)
  item.position.copy(from).add(to).multiplyScalar(0.5)
  item.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize())
  return item
}
function setRod(item, a, b) {
  const from = new THREE.Vector3(a[0], a[1], a[2])
  const to = new THREE.Vector3(b[0], b[1], b[2])
  const delta = new THREE.Vector3().subVectors(to, from)
  const len = Math.max(delta.length(), 0.001)
  item.position.copy(from).add(to).multiplyScalar(0.5)
  item.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.multiplyScalar(1 / len))
  item.scale.y = len
}
function makeRod(parent, radius, mat, endRadius = radius) {
  const item = mesh(parent, new THREE.CylinderGeometry(endRadius, radius, 1, 12), mat)
  setRod(item, [0, 1, 0], [0, 0, 0])
  return item
}
function createLimb(parent, cloth, skin, radius) {
  const upper = makeRod(parent, radius, cloth, radius * 0.86)
  const fore = makeRod(parent, radius * 0.78, cloth, radius * 0.68)
  const joint = oval(parent, [radius * 1.05, radius, radius * 1.05], cloth)
  const cap = oval(parent, [radius * 1.35, radius * 1.05, radius * 1.15], cloth)
  const hand = new THREE.Group()
  parent.add(hand)
  oval(hand, [radius * 1.05, radius * 0.62, radius * 1.25], skin, 0, 0.01, 0.03)
  box(hand, [radius * 1.2, radius * 0.35, radius * 0.55], ivory, 0, 0.005, -0.045)
  return { upper, fore, joint, cap, hand }
}
function applyLimb(limb, shoulder, elbow, wrist) {
  setRod(limb.upper, shoulder, elbow)
  setRod(limb.fore, elbow, wrist)
  limb.joint.position.set(elbow[0], elbow[1], elbow[2])
  limb.cap.position.set(shoulder[0], shoulder[1], shoulder[2])
  limb.hand.position.set(wrist[0], wrist[1], wrist[2])
}
const HOLDS = {
  violin: {
    bow: { s: [0.17, 1.05, 0.02], e: [0.34, 0.8, 0.2], w: [0.16, 1.0, 0.34], travel: 0.18, rx: 0.45, ry: 0.25, rz: 0.5 },
    finger: { s: [-0.16, 1.06, 0.02], e: [-0.3, 0.98, 0.16], w: [-0.18, 1.2, 0.22] },
  },
  cello: {
    bow: { s: [0.18, 1.02, 0.04], e: [0.36, 0.68, 0.24], w: [0.18, 0.76, 0.42], travel: 0.15, rx: 0.15, ry: -0.1, rz: 0.28 },
    finger: { s: [-0.12, 1.02, 0.08], e: [-0.08, 0.9, 0.24], w: [-0.02, 1.06, 0.36] },
  },
  flute: {
    left: { s: [-0.15, 1.06, 0.04], e: [-0.04, 1.14, 0.16], w: [0.05, 1.21, 0.2] },
    right: { s: [0.16, 1.04, 0.02], e: [0.36, 1.08, 0.12], w: [0.42, 1.19, 0.24] },
  },
  piano: {
    left: { s: [-0.16, 1.02, 0.04], e: [-0.24, 0.76, 0.28], w: [-0.16, 0.86, 0.58] },
    right: { s: [0.16, 1.02, 0.04], e: [0.26, 0.74, 0.3], w: [0.18, 0.86, 0.6] },
  },

}
function texture(draw, width = 512, height = 512) {
  const canvas = document.createElement("canvas")
  canvas.width = width; canvas.height = height
  draw(canvas.getContext("2d"), width, height)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}
const scoreMap = () => texture((g, w, h) => {
  g.fillStyle = '#f7f1e6'; g.fillRect(0, 0, w, h)
  g.fillStyle = '#4a4d5e'; g.font = 'bold 26px "Arial Rounded MT Bold", sans-serif'; g.textAlign = 'center'; g.fillText('♪ ÉTUDE · I ♪', w / 2, 45)
  g.fillStyle = '#3d4050'
  for (let staff = 0; staff < 5; staff++) {
    const y = 85 + staff * 80
    g.strokeStyle = '#a9a39a'; g.lineWidth = 1.5
    for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(32, y + i * 9); g.lineTo(w - 32, y + i * 9); g.stroke() }
    for (let n = 0; n < 12; n++) {
      const x = 52 + n * 35, ny = y + ((n * 7 + staff * 3) % 9) * 4.5
      g.beginPath(); g.ellipse(x, ny, 5, 3, -0.4, 0, Math.PI * 2); g.fill()
      g.fillRect(x + 4, ny - 24, 1.5, 24)
    }
  }
})
let paper
function stand(parent, x, z, scale = 1) {
  const group = new THREE.Group(); group.position.set(x, 0, z); group.scale.setScalar(scale); parent.add(group)
  rod(group, [0, 0.05, 0], [0, 0.94, 0], 0.017, black)
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3
    rod(group, [0, 0.16, 0], [Math.cos(a) * 0.25, 0.025, Math.sin(a) * 0.25], 0.012, black)
  }
  const desk = box(group, [0.57, 0.36, 0.025], black, 0, 1.04, 0)
  desk.rotation.x = -0.35
  const page = mesh(desk, new THREE.PlaneGeometry(0.49, 0.30), new THREE.MeshStandardMaterial({ map: paper, side: THREE.DoubleSide }), 0, 0.005, -0.016)
  page.rotation.y = Math.PI
  return group
}
function chair(parent, accent) {
  const seatMat = material(0x44212a, 0.9)
  box(parent, [0.43, 0.09, 0.43], seatMat, 0, 0.46)
  const back = box(parent, [0.43, 0.35, 0.07], seatMat, 0, 0.77, -0.2); back.rotation.x = -0.1
  for (const x of [-0.17, 0.17]) for (const z of [-0.17, 0.17]) rod(parent, [x, 0.45, z], [x * 1.2, 0.02, z * 1.2], 0.018, black)
  for (const x of [-0.17, 0.17]) rod(parent, [x, 0.45, -0.19], [x, 0.94, -0.19], 0.015, black)
  if (accent) {
    const band = box(parent, [0.4, 0.016, 0.018], accent, 0, 0.9, -0.18)
    band.rotation.x = -0.1
  }
}
function bench(parent) {
  box(parent, [0.72, 0.07, 0.34], material(0x3a2428, 0.85), 0, 0.48)
  for (const x of [-0.28, 0.28]) for (const z of [-0.12, 0.12]) rod(parent, [x, 0.45, z], [x, 0.03, z], 0.02, black)
}
function stringInstrument(parent, cello) {
  const group = new THREE.Group(); parent.add(group)
  const s = cello ? 1 : 0.44
  group.scale.setScalar(s)
  // The paired bouts and narrow waist give the instrument its violin silhouette.
  oval(group, [0.18, 0.21, 0.063], oak, 0, -0.14)
  oval(group, [0.135, 0.155, 0.06], oak, 0, 0.11)
  oval(group, [0.088, 0.14, 0.057], oak, 0, 0)
  box(group, [0.042, 0.48, 0.038], shoe, 0, 0.32, 0.05)
  oval(group, [0.045, 0.065, 0.032], oak, 0, 0.58)
  box(group, [0.10, 0.018, 0.033], white, 0, -0.025, 0.066)
  for (let i = 0; i < 4; i++) rod(group, [(i - 1.5) * 0.009, -0.26, 0.077], [(i - 1.5) * 0.009, 0.53, 0.077], 0.0015, silver)
  for (const x of [-0.078, 0.078]) {
    const f = box(group, [0.012, 0.11, 0.005], shoe, x, -0.01, 0.063); f.rotation.z = x > 0 ? -0.2 : 0.2
    for (const y of [-0.055, 0.055]) oval(group, [0.013, 0.012, 0.005], shoe, x, y - 0.01, 0.063)
  }
  if (cello) rod(group, [0, -0.32, 0], [0, -0.56, 0], 0.007, silver)
  oval(group, [0.038, 0.05, 0.028], oak, 0, 0.67, 0.02)
  oval(group, [0.026, 0.026, 0.018], shoe, 0.028, 0.69, 0.02)
  box(group, [0.046, 0.028, 0.01], oak, 0, -0.08, 0.072)
  box(group, [0.036, 0.07, 0.012], shoe, 0, -0.28, 0.074)
  if (!cello) oval(group, [0.05, 0.028, 0.026], shoe, -0.09, -0.18, 0.05)
  return group
}
function hairStyle(head, hair, index) {
  const style = index % 5
  if (style === 0) {
    oval(head, [0.13, 0.08, 0.12], hair, 0, 0.09, -0.012)
    oval(head, [0.11, 0.05, 0.05], hair, 0, 0.03, -0.08)
  } else if (style === 1) {
    oval(head, [0.135, 0.086, 0.12], hair, 0.03, 0.09, -0.01)
    oval(head, [0.08, 0.07, 0.06], hair, 0.09, 0.015, 0.02)
  } else if (style === 2) {
    oval(head, [0.125, 0.07, 0.12], hair, 0, 0.095, -0.02)
    oval(head, [0.06, 0.062, 0.06], hair, 0.01, 0.15, -0.06)
  } else if (style === 3) {
    oval(head, [0.14, 0.12, 0.12], hair, 0, 0.03, -0.015)
    box(head, [0.055, 0.12, 0.05], hair, -0.11, -0.02, 0.02)
    box(head, [0.055, 0.12, 0.05], hair, 0.11, -0.02, 0.02)
  } else {
    oval(head, [0.132, 0.09, 0.13], hair, 0, 0.08, -0.02)
    for (const s of [-1, 1]) oval(head, [0.05, 0.11, 0.055], hair, s * 0.11, -0.03, 0.03)
  }
}
function buildHead(head, skin, hair, index, part) {
  oval(head, [0.104, 0.128, 0.096], skin)
  oval(head, [0.084, 0.05, 0.068], skin, 0, -0.055, 0.018)
  hairStyle(head, hair, index)
  for (const s of [-1, 1]) {
    oval(head, [0.018, 0.032, 0.014], skin, s * 0.104, -0.008, 0)
    oval(head, [0.017, 0.021, 0.008], eyeInk, s * 0.038, 0.012, 0.09)
    oval(head, [0.0065, 0.0065, 0.004], glow(0xffffff), s * 0.038 + 0.006, 0.02, 0.098)
    oval(head, [0.024, 0.012, 0.006], blush, s * 0.064, -0.026, 0.082)
  }
  const smile = mesh(head, new THREE.TorusGeometry(0.014, 0.0032, 6, 14, Math.PI), lip, 0, -0.036, 0.091)
  smile.rotation.z = Math.PI
  if (part === "piano") {
    for (const s of [-1, 1]) {
      const rim = mesh(head, new THREE.TorusGeometry(0.026, 0.003, 6, 14), gilt, s * 0.038, 0.018, 0.09)
      rim.rotation.y = s * -0.35
    }
    rod(head, [-0.012, 0.02, 0.098], [0.012, 0.02, 0.098], 0.003, gilt)
  }
}
function buildTorso(body, part, accent, skin, index) {
  const flute = part === "flute"
  const ink = suits[part].coat
  const inkDeep = suits[part].deep
  oval(body, [0.15, 0.07, 0.11], ink, 0, 0.64, 0.02)
  const torso = mesh(body, new THREE.CylinderGeometry(0.15, 0.12, 0.4, 12), ink, 0, 0.9, 0)
  torso.scale.z = 0.68
  box(body, [0.44, 0.05, 0.17], ink, 0, 1.08, 0.01)
  box(body, [0.12, 0.3, 0.02], ivory, 0, 0.94, 0.128)
  for (const s of [-1, 1]) {
    const lapel = box(body, [0.055, 0.28, 0.016], inkDeep, s * 0.078, 0.96, 0.132)
    lapel.rotation.z = s * -0.28
    const facing = box(body, [0.038, 0.24, 0.012], accent, s * 0.052, 0.97, 0.148)
    facing.rotation.z = s * -0.16
  }
  rod(body, [0, 1.1, 0], [0, 1.24, 0], 0.046, skin)
  if (flute) {
    const gown = mesh(body, new THREE.CylinderGeometry(0.17, 0.27, 0.62, 14), ink, 0, 0.4, 0.02)
    gown.scale.z = 0.7
    box(body, [0.2, 0.016, 0.016], accent, 0, 0.7, 0.145)
  } else {
    for (const s of [-1, 1]) {
      const wing = box(body, [0.038, 0.02, 0.01], ivory, s * 0.024, 1.118, 0.148)
      wing.rotation.z = s * 0.4
      const tail = box(body, [0.1, 0.34, 0.016], inkDeep, s * 0.08, 0.5, -0.07)
      tail.rotation.x = 0.2
    }
    oval(body, [0.012, 0.012, 0.01], gilt, 0, 1.108, 0.156)
    if (index === 9) oval(body, [0.016, 0.016, 0.01], gilt, 0.1, 1.02, 0.14)
  }
}
function buildLegs(group, part) {
  const ink = suits[part].pants
  for (const s of [-1, 1]) {
    rod(group, [s * 0.09, 0.58, 0.02], [s * 0.15, 0.3, 0.24], 0.062, ink)
    rod(group, [s * 0.15, 0.3, 0.24], [s * 0.17, 0.08, 0.36], 0.05, ink)
    oval(group, [0.06, 0.032, 0.11], shoe, s * 0.17, 0.05, 0.42)
  }
}
function addBow(hand, cello) {
  const reach = cello ? 0.58 : 0.5
  rod(hand, [0.04, 0.01, 0.04], [-reach, 0.03, 0.08], cello ? 0.016 : 0.013, bowWood, 0.007)
  rod(hand, [0.02, -0.008, 0.045], [-reach + 0.06, 0.004, 0.085], 0.004, ivory)
  box(hand, [0.045, 0.02, 0.016], shoe, 0, 0.01, 0.045)
}
function addNubs(hand, skin) {
  for (let i = 0; i < 4; i++) oval(hand, [0.011, 0.012, 0.016], skin, 0.008, 0.006 + i * 0.01, 0.045)
}
function addFlute(body, rig) {
  rod(body, [-0.02, 1.22, 0.16], [0.62, 1.2, 0.28], 0.015, silver, 0.012)
  oval(body, [0.028, 0.012, 0.02], silver, 0.02, 1.236, 0.15)
  oval(body, [0.018, 0.018, 0.018], gilt, 0.62, 1.198, 0.28)
  rig.pads = []
  for (let i = 0; i < 8; i++) {
    const pad = oval(body, [0.016, 0.008, 0.016], silver, 0.12 + i * 0.055, 1.232, 0.2)
    pad.userData.restY = pad.position.y
    rig.pads.push(pad)
  }
}
function grandPiano(parent) {
  const body = new THREE.Shape()
  body.moveTo(-0.65, 0); body.lineTo(0.65, 0); body.lineTo(0.65, -0.65)
  body.bezierCurveTo(0.65, -1.7, -0.25, -1.75, -0.37, -0.95)
  body.bezierCurveTo(-0.4, -0.6, -0.65, -0.5, -0.65, 0)
  const shell = mesh(parent, new THREE.ExtrudeGeometry(body, { depth: 0.2, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 2, steps: 1 }), material(0x10121a, 0.2))
  shell.rotation.x = -Math.PI / 2; shell.position.set(0, 0.77, 0.75)
  const lid = mesh(parent, new THREE.ShapeGeometry(body), material(0x1c1a19, 0.23))
  lid.rotation.set(-Math.PI / 2, 0.42, 0); lid.position.set(0, 1.04, 0.75); lid.material.side = THREE.DoubleSide
  rod(parent, [0.48, 0.94, 1.25], [0.48, 1.37, 1.25], 0.012, brass)
  for (const [x, z] of [[-0.55, 0.6], [0.55, 0.6], [0.18, 1.85]]) {
    rod(parent, [x, 0.75, z], [x, 0.09, z], 0.045, shoe)
    oval(parent, [0.06, 0.04, 0.06], brass, x, 0.07, z)
  }
  box(parent, [1.3, 0.09, 0.25], shoe, 0, 0.79, 0.48)
  const keys = new THREE.Group(); parent.add(keys)
  for (let i = 0; i < 28; i++) {
    const key = box(keys, [0.039, 0.025, 0.18], white, -0.58 + i * 0.043, 0.85, 0.46)
    if (![2, 6].includes(i % 7)) box(keys, [0.023, 0.03, 0.1], shoe, key.position.x + 0.02, 0.874, 0.5)
  }
  keys.children.forEach(key => { key.userData.restY = key.position.y })
  return { keys, shell }
}
function musician(part, x, z, index) {
  const group = new THREE.Group(); group.position.set(x, 0, z)
  const skin = skins[index % skins.length]
  const hair = hairColors[index % hairColors.length]
  const accent = sectionMat[part]
  const ink = suits[part].coat
  if (part === "piano") bench(group)
  else chair(group, ink)
  if (part !== "flute") buildLegs(group, part)
  const body = new THREE.Group(); group.add(body)
  buildTorso(body, part, accent, skin, index)
  const head = new THREE.Group(); head.position.y = 1.31; head.scale.setScalar(1); body.add(head)
  buildHead(head, skin, hair, index, part)
  const rig = {}
  let moving = null
  let keys = null
  if (part === "violin" || part === "cello") {
    const cello = part === "cello"
    const inst = stringInstrument(body, cello)
    inst.position.set(cello ? 0.02 : -0.08, cello ? 0.5 : 1.08, cello ? 0.32 : 0.18)
    inst.rotation.set(cello ? 0.1 : 0.25, cello ? 0.25 : 0.1, cello ? 0.18 : 1.12)
    const hold = cello ? HOLDS.cello : HOLDS.violin
    rig.bow = createLimb(body, ink, skin, 0.046)
    rig.finger = createLimb(body, ink, skin, 0.042)
    addBow(rig.bow.hand, cello)
    addNubs(rig.finger.hand, skin)
    applyLimb(rig.bow, hold.bow.s, hold.bow.e, hold.bow.w)
    applyLimb(rig.finger, hold.finger.s, hold.finger.e, hold.finger.w)
    moving = rig.bow.hand
  } else if (part === "flute" || part === "horn") {
    rig.left = createLimb(body, ink, skin, 0.04)
    rig.right = createLimb(body, ink, skin, 0.04)
    applyLimb(rig.left, HOLDS.flute.left.s, HOLDS.flute.left.e, HOLDS.flute.left.w)
    applyLimb(rig.right, HOLDS.flute.right.s, HOLDS.flute.right.e, HOLDS.flute.right.w)
    if (part === "flute") addFlute(body, rig)
    else {
      const bell = new THREE.Group(); body.add(bell)
      bell.position.set(0.04, 1.14, 0.16)
      const coil = mesh(bell, new THREE.TorusGeometry(0.07, 0.016, 8, 18), brass)
      coil.rotation.y = 0.9
      rod(bell, [0.05, 0, 0.02], [0.34, 0.08, 0.22], 0.015, brass, 0.05)
      rig.bell = bell
    }
    moving = rig.right.hand
  } else {
    const piano = new THREE.Group(); piano.position.set(0, 0, 0.22); body.add(piano)
    const instrument = grandPiano(piano)
    keys = instrument.keys
    rig.pianoCase = instrument.shell
    rig.left = createLimb(body, ink, skin, 0.044)
    rig.right = createLimb(body, ink, skin, 0.044)
    applyLimb(rig.left, HOLDS.piano.left.s, HOLDS.piano.left.e, HOLDS.piano.left.w)
    applyLimb(rig.right, HOLDS.piano.right.s, HOLDS.piano.right.e, HOLDS.piano.right.w)
    moving = rig.right.hand
  }
  if (part !== "piano") stand(group, part === "flute" ? 0.02 : 0.18, 0.78, 0.86)
  group.userData = { part, body, head, moving, keys, index, rig, wasActive: false, entered: null }
  return group
}
function addFinger(group, skin, x, length, curl) {
  const finger = new THREE.Group()
  finger.position.set(x, 0.028, -0.078)
  group.add(finger)
  const proximal = length * 0.52
  rod(finger, [0, 0, 0], [0, 0, -proximal], 0.015, skin, 0.013)
  const mid = new THREE.Group()
  mid.position.set(0, 0, -proximal)
  finger.add(mid)
  rod(mid, [0, 0, 0], [0, 0, -(length - proximal)], 0.013, skin, 0.011)
  oval(mid, [0.012, 0.013, 0.014], skin, 0, 0.002, -(length - proximal))
  finger.rotation.x = curl
  finger.userData.mid = mid
  return finger
}
function hand(right) {
  const group = new THREE.Group()
  const skin = material(0xf0c8ad)
  const ink = material(0x3a3f58)
  const forearm = makeRod(group, 0.052, ink, 0.04)
  const cuff = makeRod(group, 0.046, ivory, 0.042)
  oval(group, [0.011, 0.011, 0.007], gilt, right ? 0.03 : -0.03, -0.045, 0.03)
  box(group, [0.1, 0.034, 0.1], skin, 0, 0.02, -0.02)
  oval(group, [0.048, 0.03, 0.04], skin, 0, 0.016, 0.035)
  if (!right) oval(group, [0.038, 0.042, 0.035], skin, 0, -0.022, 0.025)
  const fingers = []
  const xs = right ? [-0.042, -0.014, 0.014, 0.042] : [0.042, 0.014, -0.014, -0.042]
  const lengths = [0.11, 0.124, 0.112, 0.086]
  const curl = right ? -1.15 : -0.12
  xs.forEach((x) => oval(group, [0.016, 0.014, 0.016], skin, x, 0.04, -0.07))
  for (let i = 0; i < 4; i++) fingers.push(addFinger(group, skin, xs[i], lengths[i], curl))
  const thumb = new THREE.Group()
  thumb.position.set(right ? -0.055 : 0.055, 0.016, -0.02)
  group.add(thumb)
  rod(thumb, [0, 0, 0], [right ? -0.05 : 0.05, -0.005, -0.05], 0.015, skin, 0.012)
  oval(thumb, [0.014, 0.014, 0.016], skin, right ? -0.05 : 0.05, -0.005, -0.05)
  thumb.rotation.set(right ? -0.85 : -0.4, 0, right ? 0.45 : -0.45)
  let batonLag = null
  let tip = null
  if (right) {
    batonLag = new THREE.Group()
    group.add(batonLag)
    rod(batonLag, [0.02, -0.01, -0.04], [-0.01, 0.08, -0.1], 0.014, oak, 0.011)
    tip = rod(batonLag, [-0.01, 0.08, -0.1], [-0.12, 0.43, -0.38], 0.006, material(0xbca785), 0.004)
  }
  group.userData = { fingers, thumb, batonLag, tip, forearm, cuff }
  group.renderOrder = 6
  return group
}
const clamp01 = (t) => Math.min(1, Math.max(0, t))
const smooth = (t) => { const x = clamp01(t); return x * x * (3 - 2 * x) }
function ictus(u) {
  return Math.sin(Math.pow(clamp01(u), 0.36) * Math.PI)
}
function animatePlayers(players, seconds, playing, sections, wall) {
  const hz = sections.beatHz ?? 96 / 60
  for (const person of players) {
    const { part, body, head, keys, index, rig } = person.userData
    const active = playing.has(part)
    if (active && !person.userData.wasActive) person.userData.entered = seconds
    if (!active) person.userData.entered = null
    person.userData.wasActive = active
    const since = person.userData.entered == null ? 8 : seconds - person.userData.entered
    const entrance = Math.exp(-Math.max(0, since) * 2.4)
    const breath = Math.sin(seconds * Math.PI * 2 * 0.42 + index * 0.7)
    const phase = seconds * Math.PI * 2 * hz / (part === "cello" ? 2 : 1) + index * 0.05
    // A player only moves while their own part is sounding a note. The stroke is one
    // gesture per note: its length is the note's length, its size is the note's velocity.
    const stroke = person.userData.stroke
    const age = stroke ? wall - stroke.start : 0
    const sounding = active && Boolean(stroke) && age >= 0 && age <= stroke.dur
    const waiting = sections.pending.has(part) && !active
    const closing = sections.prompt?.kind === "cut" && active
    // A sounding note is one bow. Between notes an active player keeps a smaller stroke,
    // so the last bars do not freeze just because a long note has reached its end.
    const phrase = Math.sin(seconds * Math.PI * 2 * hz + index * 0.4)
    const swelling = sections.prompt?.kind === "swell" && sections.pending.has(part)
    const swellLift = sections.prompt?.lift ?? sections.prompt?.progress ?? 0
    const rising = sections.prompt?.dir !== "down"
    const along = sounding
      ? Math.sin((age / stroke.dur) * Math.PI) * (0.45 + 0.55 * stroke.vel)
      : active ? phrase * 0.42 + (swelling && rising ? swellLift * 0.6 : 0) : waiting ? 0.7 : 0
    // Waiting players lift the instrument. A swell lifts or settles the body. A cut bows.
    const eager = waiting ? Math.abs(Math.sin(wall * 3 + index)) * 0.02 : 0
    const bounce = active && !closing ? entrance * Math.abs(Math.sin(since * 14)) * 0.06 : 0
    body.position.y = breath * (active ? 0.01 : 0.004) + eager + bounce + (swelling && rising ? swellLift * 0.04 : 0)
    body.rotation.set(
      closing ? 0.32 : swelling ? (rising ? -0.2 * swellLift : 0.26 * (1 - swellLift)) : waiting ? 0.1 : (active ? 0.035 : 0.012) + breath * 0.008 + entrance * 0.07,
      active && !closing ? along * 0.045 : 0,
      active && !closing ? -along * 0.05 : breath * 0.006,
    )
    head.rotation.set(
      active ? 0.04 - along * 0.05 : 0.03,
      active ? along * 0.07 : Math.sin(seconds * 0.35 + index) * 0.045,
      active ? -along * 0.04 : 0,
    )
    if (part === "violin" || part === "cello") {
      const hold = part === "cello" ? HOLDS.cello : HOLDS.violin
      const elbow = [
        hold.bow.e[0] + along * hold.bow.travel * 0.28,
        hold.bow.e[1] + Math.cos(phase) * 0.02 * (active ? 1 : 0),
        hold.bow.e[2],
      ]
      const wrist = [hold.bow.w[0] + along * hold.bow.travel, hold.bow.w[1] + Math.abs(along) * 0.012, hold.bow.w[2]]
      applyLimb(rig.bow, hold.bow.s, elbow, wrist)
      rig.bow.hand.rotation.set(hold.bow.rx, hold.bow.ry + along * 0.2, along * hold.bow.rz)
      const vib = active ? Math.sin(seconds * 26 + index) * 0.01 : 0
      const fingerWrist = [hold.finger.w[0], hold.finger.w[1] + vib, hold.finger.w[2] + vib * 0.4]
      applyLimb(rig.finger, hold.finger.s, hold.finger.e, fingerWrist)
    } else if (part === "flute") {
      const lift = waiting ? 0.07 : breath * (active ? 0.016 : 0.004)
      const left = HOLDS.flute.left
      const right = HOLDS.flute.right
      applyLimb(rig.left, left.s, left.e, [left.w[0], left.w[1] + lift, left.w[2]])
      applyLimb(rig.right, right.s, right.e, [right.w[0], right.w[1] + lift * 0.6, right.w[2]])
      rig.right.hand.rotation.x = sounding ? along * 0.12 : 0
      if (rig.bell) rig.bell.rotation.z = sounding ? -along * 0.5 : 0
      rig.pads.forEach((pad, i) => {
        const down = sounding && ((i + Math.floor(age * 8)) % 3 === 0)
        pad.position.y = pad.userData.restY + (down ? -0.007 : 0.003)
      })
    } else if (part === "horn") {
      const lift = along * 0.05
      const left = HOLDS.flute.left
      const right = HOLDS.flute.right
      applyLimb(rig.left, left.s, left.e, [left.w[0], left.w[1] + lift, left.w[2]])
      applyLimb(rig.right, right.s, right.e, [right.w[0], right.w[1] + lift, right.w[2]])
      if (rig.bell) rig.bell.rotation.x = -along * 0.35
    } else {
      const leftLift = along * 0.045
      const rightLift = along * 0.045
      const left = HOLDS.piano.left
      const right = HOLDS.piano.right
      applyLimb(rig.left, left.s, [left.e[0], left.e[1] + leftLift, left.e[2]], [left.w[0], left.w[1] + leftLift, left.w[2]])
      applyLimb(rig.right, right.s, [right.e[0], right.e[1] + rightLift, right.e[2]], [right.w[0], right.w[1] + rightLift, right.w[2]])
      rig.left.hand.rotation.x = -0.35 - leftLift * 6
      rig.right.hand.rotation.x = -0.35 - rightLift * 6
      if (keys) {
        keys.children.forEach((key, i) => {
          const play = sounding && (i % 8 === Math.floor((stroke.pitch || 0) / 2) % 8 || (i + 3) % 8 === Math.floor(age * 6) % 8)
          key.position.y = key.userData.restY - (play ? 0.012 : 0)
        })
      }
    }
  }
}

// Vertical colour bands instead of canvas gradients, so textures also build headless.
function bands(g, w, h, stops) {
  const steps = 64
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1)
    const k = Math.min(stops.length - 2, Math.floor(t * (stops.length - 1)))
    const local = t * (stops.length - 1) - k
    g.fillStyle = '#' + new THREE.Color(stops[k]).lerp(new THREE.Color(stops[k + 1]), local).getHexString()
    g.fillRect(0, Math.floor(i * h / steps), w, Math.ceil(h / steps) + 1)
  }
}
export function createWorld(canvas, laneCanvas) {
  paper = scoreMap()
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  // Lower presets also limit total pixels, so a large stage stays within budget.
  // CSS dimensions still drive projection, picking and the hand/beat layout.
  let qualityCap = 2
  let qualityMaxPixels = Infinity
  let appliedRatio = null
  function applyQuality(rect = canvas.getBoundingClientRect()) {
    const area = rect.width * rect.height
    const budgetRatio = area > 0 ? Math.sqrt(qualityMaxPixels / area) : Infinity
    const ratio = Math.min(window.devicePixelRatio || 1, qualityCap, budgetRatio)
    if (ratio !== appliedRatio) {
      renderer.setPixelRatio(ratio)
      appliedRatio = ratio
    }
  }
  applyQuality()
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = false
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x080b12)
  scene.fog = new THREE.FogExp2(0x0c0e16, 0.036)
  const camera = new THREE.PerspectiveCamera(53, 1, 0.05, 60)
  camera.position.set(0, 2.2, 4.7)
  camera.lookAt(0, 1.25, -3)
  scene.add(camera)
  scene.add(new THREE.HemisphereLight(0xd1ddf8, 0x513021, 0.68))
  const key = new THREE.DirectionalLight(0xffdfad, 2.75); key.position.set(-3, 7, 4)
  key.castShadow = false
  Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 25 })
  key.shadow.bias = -0.001; scene.add(key)
  const rim = new THREE.DirectionalLight(0x8baaff, 0.62); rim.position.set(4, 4, -7); scene.add(rim)
  const hallLights = []
  for (const x of [-4, 0, 4]) {
    const spot = new THREE.SpotLight(0xffd3a0, 9, 17, 0.51, 0.82, 1.7)
    spot.position.set(x, 6, -1); spot.target.position.set(x * 0.7, 0, -3)
    scene.add(spot, spot.target)
    hallLights.push(spot)
    oval(scene, [0.09, 0.045, 0.09], glow(0xffe9bd), x, 5.8, -1)
  }
  const floorMap = texture((g, w, h) => {
    g.fillStyle = '#84502e'; g.fillRect(0, 0, w, h)
    let seed = 42
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
    for (let row = 0; row < 8; row++) {
      g.fillStyle = `hsl(29 38% ${32 + rand() * 11}%)`; g.fillRect(0, row * 64, w, 63)
      g.fillStyle = '#372519'; g.fillRect(0, row * 64, w, 2)
      for (let n = 0; n < 45; n++) {
        g.strokeStyle = `rgba(32,18,9,${rand() * 0.15})`; g.beginPath()
        const y = row * 64 + rand() * 64
        g.moveTo(0, y); g.bezierCurveTo(150, y + rand() * 7, 340, y - rand() * 7, w, y); g.stroke()
      }
      g.fillStyle = '#46301f'; g.fillRect(row % 2 ? 120 : 360, row * 64, 2, 64)
    }
  })
  floorMap.wrapS = floorMap.wrapT = THREE.RepeatWrapping; floorMap.repeat.set(4, 5); floorMap.anisotropy = renderer.capabilities.getMaxAnisotropy()
  const floor = mesh(scene, new THREE.PlaneGeometry(19, 23, 19, 23), new THREE.MeshStandardMaterial({ map: floorMap, roughness: 0.62 }), 0, -0.01, -3)
  floor.rotation.x = -Math.PI / 2
  box(scene, [19, 0.35, 20], material(0x38251c), 0, -0.2, -4)
  // Timber hall, brass organ pipes, burgundy curtains. The first version of the room.
  box(scene, [18, 7, 0.3], material(0x241c1a), 0, 3.4, -10)
  for (let i = -8; i <= 8; i++) {
    box(scene, [0.79, 5.4, 0.15], material(i % 2 ? 0x4e3426 : 0x5e3e2c), i * 0.96, 2.8, -9.75)
    rod(scene, [i * 0.96 - 0.42, 0, -9.6], [i * 0.96 - 0.42, 5.6, -9.6], 0.023, brass)
  }
  for (let i = -10; i <= 10; i++) {
    const h = 2.3 + (1 - Math.abs(i) / 11) * 1.9
    rod(scene, [i * 0.17, 1.5, -9.35], [i * 0.17, 1.5 + h, -9.35], 0.064, material(0xa99c7c, 0.37, 0.65))
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 18; i++) {
      const curtain = mesh(scene, new THREE.CylinderGeometry(0.22, 0.24, 7.5, 12), material(i % 2 ? 0x401624 : 0x591e2d), s * (6.3 + i * 0.16), 3.5, -7.6 + Math.sin(i) * 0.12)
      curtain.scale.z = 0.8
    }
    box(scene, [0.6, 6, 15], material(0x171620), s * 9, 3, -2)
    for (const y of [2.9, 5.1]) {
      box(scene, [0.7, 0.2, 14], oak, s * 8.4, y, -2.5)
      rod(scene, [s * 8, y + 0.55, -9], [s * 8, y + 0.55, 4], 0.035, brass)
      for (let z = -9; z < 4; z += 0.5) rod(scene, [s * 8, y, z], [s * 8, y + 0.55, z], 0.014, brass)
    }
  }
  const podium = box(scene, [2.8, 0.19, 4.2], oak, 0, 0.095, 3.3)
  box(podium, [2.64, 0.018, 4.03], material(0x5f2630), 0, 0.105, 0)
  for (const x of [-1.35, 1.35]) box(scene, [0.025, 0.012, 4.15], brass, x, 0.2, 3.3)
  box(scene, [2.72, 0.012, 0.025], brass, 0, 0.2, 1.23)
  const desk = stand(scene, 0, 2.6, 1.18)
  desk.rotation.y = Math.PI
  let conductorPage = null
  desk.traverse((obj) => { if (obj.material?.map === paper) conductorPage = obj })
  const players = []
  // Fan, left to right as the conductor sees it: violins, flutes, horns, cellos, piano.
  const layout = [
    ['violin', -3.3, -1.55], ['violin', -2.15, -1.05], ['violin', -1.0, -0.85], ['violin', 0.15, -1.05], ['violin', 1.3, -1.6],
    ['flute', -2.75, -3.7], ['flute', -1.5, -4.0],
    ['horn', -0.2, -4.45], ['horn', 1.15, -4.25],
    ['cello', 1.85, -2.25], ['cello', 2.85, -1.7], ['cello', 3.55, -2.55],
    ['piano', 3.2, -5.2],
  ]
  const RISER = { violin: 0, cello: 0.16, flute: 0.4, horn: 0.55, piano: 0.55 }
  const orchestraRisers = new THREE.Group()
  scene.add(orchestraRisers)
  for (const [x, height, z, depth, width, color] of [[0, 0.55, -4.7, 2.4, 8.2, 0x3a2a22], [2.7, 0.16, -2.15, 1.5, 2.6, 0x4a3428]]) {
    const riser = box(orchestraRisers, [width, height, depth], material(color), x, height / 2, z)
      box(riser, [width + 0.02, 0.03, 0.04], glow(0xe6c98a, 0.65), 0, height / 2 - 0.01, depth / 2)
  }
  layout.forEach(([part, x, z], i) => {
    const person = musician(part, x, z, i)
    person.position.y = RISER[part]
    person.rotation.y = part === "piano" ? -0.95 : Math.atan2(-x, 4.7 - z) * 0.65
    scene.add(person); players.push(person)
  })
  const left = hand(false), right = hand(true)
  const laneDepth = 1.65
  const laneTexture = new THREE.CanvasTexture(laneCanvas)
  let laneRevision = -1
  laneTexture.colorSpace = THREE.SRGBColorSpace
  let laneWidth = laneCanvas.width, laneHeight = laneCanvas.height
  const lanePlane = mesh(camera, new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: laneTexture, transparent: true, depthWrite: false, toneMapped: false,
  }), 0, 0, -laneDepth)
  lanePlane.castShadow = false
  lanePlane.receiveShadow = false
  lanePlane.visible = false
  lanePlane.renderOrder = 50
  const freeRests = [new THREE.Vector3(-0.26, -0.26, -0.95), new THREE.Vector3(0.4, -0.35, -0.98)]
  const rests = freeRests.map(rest => rest.clone())
  let levelHands = false
  left.position.copy(rests[0]); right.position.copy(rests[1]); camera.add(left, right)
  const handStates = [{ until: 0, pose: 'rest' }, { until: 0, pose: 'rest' }]

  const chamber = new THREE.Group()
  chamber.visible = false
  scene.add(chamber)
  // Give the winds a low riser and leave the grand piano on its own side of the stage.
  const windRiserHeight = 0.18
  const windRiser = box(chamber, [3.45, windRiserHeight, 1.65], material(0x3a2a22), -0.66, windRiserHeight / 2, -3.47)
  box(windRiser, [3.47, 0.016, 0.03], glow(0xe6c98a, 0.52), 0, windRiserHeight / 2 - 0.009, 0.825)
  const chamberPlayers = [
    ["violin", -2.95, -2.18, 0],
    ["flute", -1.47, -3.87, windRiserHeight],
    ["horn", 0.11, -3.87, windRiserHeight],
    ["cello", 1.43, -2.23, 0],
    ["piano", 3.72, -3.5, 0],
  ].map(([part, x, z, y], i) => {
    const person = musician(part, x, z, i * 2 + 1)
    person.position.y = y
    person.rotation.y = part === "piano" ? -0.55 : Math.atan2(-x, 4.7 - z) * 0.65
    chamber.add(person)
    return person
  })
  // A selected section already gets a brighter, larger ring, but from the podium that reads
  // much like a section that is merely playing. A soft pool of warm light under the selection
  // makes it distinct without a hard second outline competing with the ring.
  const selectionGlowMap = texture((g, w, h) => {
    const c = w / 2
    // A ring-shaped soft glow drawn as closely spaced thin strokes: it fades in from just
    // outside the solid ring and dissolves before it reaches the neighbouring players.
    for (let i = 0; i < 48; i += 1) {
      const t = i / 47
      const radius = w * (0.30 + 0.14 * t)
      g.globalAlpha = 0.16 * Math.sin(Math.PI * t) ** 1.2
      g.strokeStyle = "#fff1cd"
      g.lineWidth = 1.5
      g.beginPath()
      g.arc(c, c, radius, 0, Math.PI * 2)
      g.stroke()
    }
    g.globalAlpha = 1
  }, 128, 128)
  const chamberRingScale = 1.19
  const handBadgeMaterials = new Map(["L", "R", "L · R"].map(label => {
    const map = texture((g, w, h) => {
      g.fillStyle = "#e7d9bd"
      g.beginPath()
      g.roundRect(2, 2, w - 4, h - 4, 14)
      g.fill()
      g.fillStyle = "#27231f"
      g.font = "bold 52px Arial, sans-serif"
      g.textAlign = "center"
      g.textBaseline = "middle"
      g.fillText(label, w / 2, h / 2 + 2)
    }, label.length === 1 ? 88 : 168, 80)
    const material = new THREE.SpriteMaterial({ map, sizeAttenuation: false, depthTest: false, depthWrite: false, fog: false, toneMapped: false })
    material.name = label
    return [label, material]
  }))
  const halos = [...players, ...chamberPlayers].map((person) => {
    const isChamber = person.parent === chamber
    const color = (isChamber ? chamberFloorColor : SECTION_COLOR)[person.userData.part]
    const disc = mesh(scene, new THREE.CircleGeometry(0.5, 40), glow(color, 0), person.position.x, person.position.y + 0.026, person.position.z + 0.17)
    disc.rotation.x = -Math.PI / 2; disc.castShadow = false; disc.receiveShadow = false
    const ring = mesh(disc, new THREE.RingGeometry(0.5, 0.58, 48), glow(0xffffff, 0))
    ring.castShadow = false; ring.receiveShadow = false
    const selectionGlow = mesh(disc, new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({
      map: selectionGlowMap, transparent: true, opacity: 0, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
    }), 0, 0, 0.001)
    selectionGlow.castShadow = false; selectionGlow.receiveShadow = false
    selectionGlow.renderOrder = 2
    selectionGlow.visible = false
    disc.userData = { halo: true, part: null, of: person.userData.part, chamber: person.parent === chamber, ring, selectionGlow }
    if (isChamber) {
      const badge = new THREE.Sprite(handBadgeMaterials.get("L"))
      badge.position.set(0, -0.54, 0.003) // Front rim of the floor ring in its local plane.
      badge.renderOrder = 4
      badge.visible = false
      disc.add(badge)
      disc.userData.handBadge = badge
      const arcs = new THREE.Group()
      disc.add(arcs)
      const segment = new THREE.RingGeometry(0.61, 0.64, 12, 1, 0, Math.PI / 3)
      const ivory = glow(0xe7d9bd, 0.85)
      for (let i = 0; i < 4; i++) {
        const arc = mesh(arcs, segment, ivory)
        arc.rotation.z = i * Math.PI / 2
        arc.castShadow = false
        arc.receiveShadow = false
      }
      arcs.visible = false
      disc.userData.hoverArcs = arcs
      const timer = mesh(disc, new THREE.RingGeometry(0.56, 0.605, 96), glow(0xffcb63, 1))
      timer.rotation.z = Math.PI / 2
      timer.position.z = 0.005
      timer.castShadow = timer.receiveShadow = timer.visible = false
      disc.userData.dwell = timer
    }
    disc.visible = !disc.userData.chamber
    disc.renderOrder = 1
    return disc
  })
  const notes = []
  const noteGeo = new THREE.PlaneGeometry(0.26, 0.26)
  let lastFrame = performance.now() / 1000

  const sectionOrder = Object.keys(SECTION_COLOR)
  function sectionLightingPositions(ensemble) {
    return new Map(sectionOrder.map((part) => {
      const musicians = ensemble.filter((player) => player.userData.part === part)
      const center = new THREE.Vector3()
      for (const player of musicians) center.add(player.position)
      center.divideScalar(musicians.length)
      const spread = Math.max(...musicians.map((player) => Math.abs(player.position.x - center.x)))
      return [part, { center, angle: Math.min(0.53, 0.32 + spread * 0.12) }]
    }))
  }
  const orchestraLighting = sectionLightingPositions(players)
  const chamberLighting = sectionLightingPositions(chamberPlayers)
  const sectionNotes = new Map()
  const sectionEntrances = new Map()
  const entranceGlow = (part, t) => Math.max(0, 1 - (t - (sectionEntrances.get(part) ?? -Infinity)) / 0.9)
  const stageSpots = Array.from({ length: 2 }, () => {
    const light = new THREE.SpotLight(0xffdcb4, 0, 3.6, 0.38, 0.88, 2)
    scene.add(light, light.target)
    return { light, part: null }
  })

  function updateStageSpots(t, dt, playing, prompt) {
    const placements = chamber.visible ? chamberLighting : orchestraLighting
    const cuePart = prompt?.kind === "point" ? prompt.part : null
    const sounding = [...sectionNotes]
      .filter(([part, end]) => playing.has(part) && end + 0.28 > t)
      .map(([part]) => part)
    const held = stageSpots.map((spot) => spot.part).filter((part) => sounding.includes(part))
    const entering = sounding.filter(part => entranceGlow(part, t) > 0)
    const focus = [...new Set([cuePart, ...entering, ...held, ...sounding])].filter((part) => placements.has(part)).slice(0, stageSpots.length)

    for (const spot of stageSpots) {
      const { light } = spot
      if (!focus.includes(spot.part)) {
        light.intensity *= Math.exp(-dt * 5)
        if (light.intensity < 0.25 || entering.some(part => focus.includes(part) && !stageSpots.some(other => other.part === part))) {
          light.intensity = 0
          spot.part = null
        }
      }
    }
    for (const spot of stageSpots) {
      spot.part ??= focus.find((part) => !stageSpots.some((other) => other.part === part)) ?? null
      if (!focus.includes(spot.part)) continue
      const { light, part } = spot
      const { center, angle } = placements.get(part)
      light.target.position.copy(center)
      light.target.position.y += 1.05
      light.position.copy(center)
      light.position.x += center.x < 0 ? -0.84 : 0.84
      light.position.y += 2.7
      light.position.z -= 0.64
      light.angle = angle
      const target = Math.max(part === cuePart ? 12 : 8, 8 + 9 * entranceGlow(part, t))
      light.intensity = THREE.MathUtils.lerp(light.intensity, target, 1 - Math.exp(-dt * 8))
    }
  }
  // Target markers: one small light per targeted musician, seated just above their
  // own head so the cue points at a person rather than at the middle of a section.
  // A bobbing crystal over a short soft beam reads as a spotlight landing on a player.
  const HEAD_ORIGIN = 1.31   // body-space height of the head group
  const HEAD_TOP = 0.19      // head-group origin up to the top of the hair
  const MARKER_GAP = 0.22    // clear air between the hair and the crystal
  const markerGemGeo = new THREE.OctahedronGeometry(0.085, 0)
  const markerHaloGeo = new THREE.TorusGeometry(0.135, 0.0065, 6, 24)
  const markerBeamGeo = new THREE.CylinderGeometry(0.012, 0.075, 1, 14, 1, true)
  function makeTargetMarker() {
    const group = new THREE.Group()
    group.name = "Target marker"
    const beam = mesh(group, markerBeamGeo, glow(0xffe3a8, 0.14))
    const crystal = new THREE.Group()
    group.add(crystal)
    const gem = mesh(crystal, markerGemGeo, glow(0xfff6df, 0.95))
    const halo = mesh(crystal, markerHaloGeo, glow(0xffe3a8, 0.5))
    for (const piece of [beam, gem, halo]) {
      piece.castShadow = false
      piece.receiveShadow = false
      piece.material.fog = false
      piece.renderOrder = 6
    }
    beam.material.blending = THREE.AdditiveBlending
    beam.position.y = -MARKER_GAP / 2
    beam.scale.set(1, MARKER_GAP, 1)
    group.visible = false
    scene.add(group)
    return { group, beam, crystal, gem, halo }
  }
  // 13 players in the full orchestra, so a pool of 16 covers every section at once.
  const targetMarkers = Array.from({ length: 16 }, makeTargetMarker)
  const arch = mesh(scene, new THREE.TorusGeometry(1, 0.055, 8, 32, Math.PI), glow(0xfff1cc, 0.96))
  arch.castShadow = false
  arch.receiveShadow = false
  arch.visible = false
  function arrowShape() {
    const shape = new THREE.Shape()
    shape.moveTo(0, 0.36)
    shape.lineTo(0.24, 0.05)
    shape.lineTo(0.09, 0.05)
    shape.lineTo(0.09, -0.3)
    shape.lineTo(-0.09, -0.3)
    shape.lineTo(-0.09, 0.05)
    shape.lineTo(-0.24, 0.05)
    shape.closePath()
    return new THREE.ShapeGeometry(shape)
  }
  const arrowGeo = arrowShape()
  const arrowFace = glow(0xfff6df, 1)
  const arrowRim = glow(0x6b5124, 1)
  const beatRoot = new THREE.Group()
  beatRoot.visible = false
  camera.add(beatRoot)
  const hitLine = box(beatRoot, [1.7, 0.01, 0.006], glow(0xe6c98a, 0.95), 0, -0.32, -1.58)
  const hitGlow = box(beatRoot, [1.7, 0.045, 0.002], glow(0xe6c98a, 0.16), 0, -0.32, -1.55)
  // A soft warm-dark shadow under the gold line, not an outline on it: it
  // seats the line on the floor without drawing a black edge of its own.
  const hitEdge = box(beatRoot, [1.72, 0.022, 0.004], glow(0x2b1d0f, 0.3), 0, -0.325, -1.588)
  for (const [i, marker] of [hitEdge, hitGlow, hitLine].entries()) {
    marker.material.depthTest = false
    marker.material.fog = false
    marker.renderOrder = 8 + i
  }
  hitEdge.castShadow = false
  hitEdge.receiveShadow = false
  hitLine.castShadow = false
  hitGlow.castShadow = false
  hitLine.receiveShadow = false
  hitGlow.receiveShadow = false
  const BEAT_ROT = { up: 0, right: -Math.PI / 2, down: Math.PI, left: Math.PI / 2 }
  // Aura for the one arrow that shares its beat with a left-hand section cue.
  const arrowAuraGeo = new THREE.RingGeometry(0.56, 0.665, 40)
  const arrowAuraMat = glow(0xffcf7a, 0.85)
  function makeArrow(overlay = false) {
    const group = new THREE.Group()
    const rim = mesh(group, arrowGeo, overlay ? beatRim : arrowRim)
    rim.scale.setScalar(1.18)
    rim.position.z = -0.02
    const face = mesh(group, arrowGeo, overlay ? beatFace : arrowFace)
    const aura = mesh(group, arrowAuraGeo, arrowAuraMat.clone())
    aura.position.z = -0.05
    aura.material.blending = THREE.AdditiveBlending
    aura.visible = false
    group.userData.aura = aura
    rim.renderOrder = 0
    face.renderOrder = 1
    for (const layer of [rim, face, aura]) {
      layer.castShadow = false
      layer.receiveShadow = false
    }
    group.visible = false
    beatRoot.add(group)
    return group
  }
  const beatFace = arrowFace.clone()
  const beatRim = arrowRim.clone()
  beatRim.color.setHex(0x493618)
  for (const mat of [beatFace, beatRim]) {
    mat.depthTest = false
    mat.fog = false
    mat.toneMapped = false
  }
  const flyers = Array.from({ length: 12 }, () => makeArrow(true))
  const beatDisc = new THREE.CircleGeometry(0.29, 32)
  const swell = new THREE.Group()
  swell.name = "Volume cue"
  swell.visible = false
  scene.add(swell)
  const band = mesh(swell, new THREE.PlaneGeometry(1, 1), glow(0xffdb8c, 0.12))
  const targetLine = mesh(swell, new THREE.PlaneGeometry(1, 0.018), glow(0xffd887, 0.85))
  const edge = mesh(swell, new THREE.PlaneGeometry(1, 0.025), glow(0xfff6df, 0.95))
  for (const piece of [band, targetLine, edge]) {
    piece.castShadow = piece.receiveShadow = false
  }
  const swellSign = mesh(swell, new THREE.CircleGeometry(0.065, 24), glow(0xffda87, 1))
  swellSign.castShadow = swellSign.receiveShadow = false
  function createMeter(name) {
    const meter = new THREE.Group()
    meter.name = name
    const rail = mesh(meter, new THREE.BoxGeometry(1.35, 0.09, 0.03), glow(0x3a3124, 0.92))
    const fill = mesh(meter, new THREE.BoxGeometry(1.35, 0.09, 0.04), glow(0xfff1cc, 1), 0, 0, 0.012)
    const head = mesh(meter, new THREE.SphereGeometry(0.09, 12, 10), glow(0xfff6df, 1))
    for (const piece of [rail, fill, head]) {
      piece.castShadow = false
      piece.receiveShadow = false
    }
    meter.visible = false
    scene.add(meter)
    return { group: meter, fill, head }
  }
  const meter = createMeter("Gesture meter")
  const pointMeters = sectionOrder.map(part => createMeter(`Point cue: ${part}`))
  const levelArrow = makeArrow()
  swell.add(levelArrow)
  levelArrow.scale.setScalar(1.2)
  for (const point of pointMeters) point.group.scale.set(1.28, 1.3, 1)
  const headScratch = new THREE.Vector3()
  function updateMeter({ group, fill, head }, center, progress) {
    group.visible = true
    group.position.copy(center)
    group.quaternion.copy(camera.quaternion)
    fill.visible = progress > 0
    fill.scale.x = progress
    fill.position.x = -0.675 + 0.675 * progress
    head.position.x = -0.675 + 1.35 * progress
    head.scale.setScalar(progress > 0.92 ? 1.26 : 1)
  }
  function beatHands(cue) {
    if (cue.hand === "both") return ["left", "right"]
    return [cue.hand === "left" ? "left" : "right"]
  }
  let unitsPerPixel = 0.002
  let nearArrowPixels = 85
  function placeArrow(group, hand, remain, lead, direction, slot, highlight = false) {
    const flight = beatFlight(hand, remain, lead)
    group.visible = true
    group.position.set(flight.x, flight.y, flight.z)
    const progress = clamp01(1 - remain / lead)
    const size = nearArrowPixels * (0.45 + 0.55 * progress)
    group.scale.setScalar(unitsPerPixel * -flight.z * size / 0.66)
    group.children.forEach((layer, index) => { layer.renderOrder = 40 - slot * 2 + index })
    group.rotation.z = BEAT_ROT[direction] || 0
    const aura = group.userData.aura
    aura.visible = highlight
    if (highlight) {
      aura.scale.setScalar(1 + 0.06 * Math.sin(progress * 16))
      aura.material.opacity = 0.5 + 0.4 * progress
    }
  }
  function syncBeats(now, cues = [], beat = 0.6, neutral = false, pulse = 0) {
    hitGlow.material.opacity = 0.16 + 0.75 * pulse
    hitGlow.scale.y = 1 + 1.5 * pulse
    for (const group of flyers) group.visible = false
    const lead = Math.max(0.25, beat) * 2.75
    const visible = (cues || []).filter((cue) => cue.kind === "beat" && cue.direction && cue.time - now < lead && now <= cue.time)
    // A left-hand section cue is charted on the bar line, on top of one of these
    // arrows, so the arrow carrying the same time is the one to point with.
    const pointTimes = (cues || [])
      .filter((cue) => (cue.kind === "cue" || cue.kind === "circle") && cue.hand === "left" && cue.time !== undefined)
      .map((cue) => cue.time)
    let slot = 0
    for (const cue of visible) {
      const highlight = pointTimes.some((time) => Math.abs(time - cue.time) < 1e-6)
      for (const hand of beatHands(cue)) {
        if (slot >= flyers.length) break
        const remain = cue.time - now
        const flyer = flyers[slot]
        flyer.children[0].geometry = flyer.children[1].geometry = neutral ? beatDisc : arrowGeo
        placeArrow(flyer, hand, remain, lead, cue.direction, slot, highlight)
        if (neutral) flyer.position.x = 0
        slot += 1
      }
    }
  }
  const scoreCanvas = document.createElement("canvas")
  scoreCanvas.width = 512
  scoreCanvas.height = 256
  const scoreContext = scoreCanvas.getContext("2d")
  const scoreTexture = new THREE.CanvasTexture(scoreCanvas)
  scoreTexture.colorSpace = THREE.SRGBColorSpace
  if (conductorPage) {
    conductorPage.material = conductorPage.material.clone()
    conductorPage.material.map = scoreTexture
  }
  let painted = ""
  function paintScore(line) {
    if (!scoreContext || line === painted) return
    painted = line
    scoreContext.fillStyle = "#f7f1e6"
    scoreContext.fillRect(0, 0, 512, 256)
    scoreContext.fillStyle = "#4a4d5e"
    scoreContext.font = '28px "Iowan Old Style", Palatino, serif'
    scoreContext.textAlign = "center"
    scoreContext.fillText(line || "指挥谱", 256, 148)
    scoreTexture.needsUpdate = true
  }
  paintScore("指挥谱")
  let viewport = { width: 1, height: 1 }, projectedPositions = null
  function resize() {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    viewport = { width: rect.width, height: rect.height }
    projectedPositions = null
    applyQuality(rect)
    renderer.setSize(rect.width, rect.height, false)
    camera.aspect = rect.width / rect.height
    // Keep the full orchestra in portrait layouts too.
    const halfFovTangent = stageHalfFovTangent(camera.aspect)
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(halfFovTangent))
    camera.updateProjectionMatrix()
    unitsPerPixel = 2 * halfFovTangent / rect.height
    nearArrowPixels = THREE.MathUtils.clamp(Math.min(rect.width, rect.height) * 0.105, 50, 90)
    const planeHeight = 2 * laneDepth * halfFovTangent
    lanePlane.scale.set(planeHeight * camera.aspect, planeHeight, 1)
    rests.forEach((rest, index) => {
      rest.copy(freeRests[index])
      if (!levelHands) {
        rest.y *= Math.max(1, 1.4 / camera.aspect)
        return
      }
      const target = laneLayout(rect.width, rect.height)[index ? "right" : "left"].target
      const palm = new THREE.Vector3(0, 0.02, -0.02).applyAxisAngle(new THREE.Vector3(1, 0, 0), index ? 0 : 0.45)
      const depth = -(rest.z + palm.z)
      const halfHeight = halfFovTangent * depth
      rest.x = (target.x / rect.width * 2 - 1) * halfHeight * camera.aspect - palm.x
      rest.y = (1 - (target.y + rect.height * 0.1) / rect.height * 2) * halfHeight - palm.y
    })
  }
  const pitchTextures = new Map()
  function pitchTexture(pitch) {
    const letter = String(pitch).replace(/[0-9]/g, "") || "♪"
    if (pitchTextures.has(letter)) return pitchTextures.get(letter)
    const map = texture((g, w, h) => {
      g.clearRect(0, 0, w, h)
      g.font = `bold ${w * 0.62}px Georgia, "Times New Roman", serif`
      g.textAlign = "center"
      g.textBaseline = "middle"
      g.fillStyle = "#f4ead4"
      g.fillText(letter, w / 2, h * 0.54)
    }, 128, 128)
    pitchTextures.set(letter, map)
    return map
  }
  // The pitch itself, rising off the player who just sounded it. A handful of letters,
  // not a new mesh for every note of a full score.
  function emit(part, pitch) {
    if (!pitch || notes.length > 16) return
    const people = (chamber.visible ? chamberPlayers : players).filter((person) => person.userData.part === part)
    const person = people[0]
    if (!person) return
    const note = mesh(scene, noteGeo, new THREE.MeshBasicMaterial({
      map: pitchTexture(pitch), transparent: true, depthWrite: false, toneMapped: false,
    }))
    note.castShadow = false
    note.receiveShadow = false
    const center = new THREE.Vector3()
    person.getWorldPosition(center)
    note.position.copy(center).add(new THREE.Vector3((Math.random() - 0.5) * 0.18, 1.62, 0.25))
    note.userData = { age: 0, sway: Math.random() * 6, drift: (Math.random() - 0.5) * 0.12 }
    notes.push(note)
  }
  function reset() {
    sectionNotes.clear()
    sectionEntrances.clear()
    for (const spot of stageSpots) {
      spot.part = null
      spot.light.intensity = 0
    }
    notes.forEach(note => { note.removeFromParent(); note.material.dispose() }); notes.length = 0
    handStates.forEach((state, index) => {
      state.until = 0
      state.pose = 'rest'
      const item = index ? right : left
      item.position.copy(rests[index])
      item.rotation.set(index ? 0 : 0.45, 0, 0)
    })
    syncBeats(0, [], 1)
    swell.visible = false
    meter.group.visible = false
    for (const pointMeter of pointMeters) pointMeter.group.visible = false
    for (const marker of targetMarkers) marker.group.visible = false
  }
  const NO_SECTIONS = { selected: new Set(), pending: new Map(), solo: null }
  const renderBatches = createRenderBatches(scene, camera)
  scene.matrixWorldAutoUpdate = false
  function update(seconds, playing, sections = NO_SECTIONS) {
    const t = performance.now() / 1000
    const dt = Math.min(0.1, Math.max(0, t - lastFrame)); lastFrame = t
    const ensemble = chamber.visible ? chamberPlayers : players
    const { prompt: asked, pointCues, pointHit } = sections
    const hitGlow = pointHit ? clamp01((pointHit.until - t) / 0.6) : 0
    const miss = sections.miss && sections.miss.until > t ? sections.miss : null
    const missLeft = miss ? Math.max(0, Math.min(1, (miss.until - t) / 0.45)) : 0
    const askedNames = asked ? (asked.parts === "all" ? sectionOrder : [].concat(asked.part || asked.parts || [])) : []
    animatePlayers(ensemble, seconds, playing, sections, t)
    for (const part of sectionOrder) {
      if (!playing.has(part)) sectionEntrances.delete(part)
      else if (!sectionEntrances.has(part) && sectionNotes.get(part) > t) sectionEntrances.set(part, t)
    }
    updateStageSpots(t, dt, playing, asked)
    halos.forEach((disc) => {
      const part = disc.userData.of
      const selected = sections.selected.has(part)
      const badge = disc.userData.handBadge
      if (badge) {
        const leftOwns = sections.handSelections?.left.has(part)
        const rightOwns = sections.handSelections?.right.has(part)
        badge.visible = selected && Boolean(leftOwns || rightOwns)
        if (badge.visible) {
          const label = leftOwns && rightOwns ? "L · R" : leftOwns ? "L" : "R"
          badge.material = handBadgeMaterials.get(label)
          const height = 18 * unitsPerPixel / chamberRingScale
          const { width: w, height: h } = badge.material.map.image
          badge.scale.set(height * w / h, height, 1)
        }
      }
      if (disc.userData.chamber && sections.hovered) {
        disc.material.opacity = playing.has(part) ? 0.42 : 0
        const ring = disc.userData.ring.material
        const timer = disc.userData.dwell
        const progress = sections.dwellProgress?.get(part) ?? 0
        timer.visible = !selected && progress > 0
        timer.geometry.setDrawRange(0, 6 * Math.round(progress * 96))
        ring.color.setHex(0xffcb63)
        ring.opacity = selected ? 0.85 : 0
        disc.userData.hoverArcs.visible = sections.hovered.has(part)
        disc.userData.selectionGlow.visible = false
        disc.scale.setScalar(chamberRingScale)
        return
      }
      const pending = sections.pending.has(part)
      const pointing = pointCues?.has(part)
      const soloing = sections.solo?.has(part)
      const flashing = miss?.parts.includes(part)
      const confirmed = pointHit?.part === part ? hitGlow : 0
      const mood = Math.min(1.6, Math.max(0.55, sections.dynamics ?? 1))
      const energy = (mood - 0.55) / 1.05
      const pulse = Math.exp(-(sections.beatPhase ?? 0) * 6)
      const living = playing.has(part) ? 0.065 + energy * 0.12 + pulse * 0.08 : 0
      const entrance = entranceGlow(part, t)
      const prompted = askedNames.includes(part) ? (asked.kind === "swell" ? 0.2 + (asked.lift ?? asked.progress ?? 0) * 0.55 : 0.72) : 0
      const target = flashing ? 0.65 * missLeft : Math.max(entrance * 0.64, pointing ? 0.42 : Math.max(prompted, pending ? 0.48 : selected ? 0.33 : soloing ? 0.4 : living))
      disc.material.opacity = THREE.MathUtils.lerp(disc.material.opacity, target, 0.25)
      const ring = disc.userData.ring.material
      if (flashing) {
        ring.color.setHex(0xff4444)
        ring.opacity = missLeft
      } else {
        ring.color.setHex(selected ? 0xffc04f : pointing || entrance > 0 || confirmed > 0 ? 0xffdf95 : 0xb4e8de)
        const restingRing = playing.has(part) ? 0.18 + energy * 0.18 : 0
        ring.opacity = Math.max(entrance, confirmed, pointing ? 1 : selected || pending || prompted ? 0.8 : soloing ? 0.42 : restingRing)
      }
      disc.scale.setScalar(pointing ? 1.27 : pending || selected ? 1.19 : playing.has(part) ? 1 + pulse * 0.08 : 1)
      // One slow breath, well under the ring's brightness, so a selection is noticed at a
      // glance but never pulls focus from the musicians themselves.
      const selectionGlow = disc.userData.selectionGlow
      const glowTarget = selected ? 0.76 + 0.08 * Math.sin(t * 1.6) : 0
      selectionGlow.material.opacity = THREE.MathUtils.lerp(selectionGlow.material.opacity, glowTarget, 0.12)
      selectionGlow.visible = selectionGlow.material.opacity > 0.01
    })
    for (let i = notes.length - 1; i >= 0; i--) {
      const note = notes[i], data = note.userData
      data.age += dt
      if (data.age > 1.6) { note.removeFromParent(); note.material.dispose(); notes.splice(i, 1); continue }
      note.position.y += dt * 0.55
      note.position.x += Math.sin(data.age * 5 + data.sway) * dt * 0.25 + data.drift * dt
      note.quaternion.copy(camera.quaternion)
      note.rotateZ(Math.sin(data.age * 4 + data.sway) * 0.3)
      note.scale.setScalar(Math.min(1, data.age * 6) * (1 + 0.15 * Math.sin(data.age * 10)))
      note.material.opacity = 1 - Math.max(0, data.age - 0.9) / 0.7
    }
    ;[left, right].forEach((item, index) => {
      item.visible = !sections.hideHands
      const state = handStates[index], active = t < state.until
      const rest = rests[index].clone()
      const age = t - (state.from || 0)
      const gesture = active ? state.pose : "rest"
      const u = active ? clamp01(age / (state.until - state.from)) : 0
      const direction = state.direction
      let rz = 0

      if (sections.demoPalm === (index ? "right" : "left") && asked?.kind === "swell") {
        rest.y += 0.24 * (asked.lift - 0.5)
      } else if (gesture === "beat" || gesture === "beatPreview") {
        const stroke = gesture === "beat" ? ictus(u) : 0.18 * smooth(u / 0.3) * (1 - smooth((u - 0.55) / 0.45))
        if (direction === "down" || direction === "up") {
          rest.y += (direction === "up" ? 1 : -1) * 0.14 * stroke
        } else {
          const side = direction === "right" ? 1 : -1
          rest.x += side * 0.14 * stroke
          rz = -side * 0.18 * stroke
        }
      } else if (gesture === "palm") {
        const lift = smooth(age / 0.14) * (1 - smooth((age - 0.28) / 0.32))
        rest.y += (direction === "up" ? 1 : -1) * 0.10 * lift
      } else if (gesture === "point") {
        const reach = smooth(age / 0.2) * (1 - smooth((age - 0.55) / 0.35))
        rest.y += 0.06 * reach
        rest.z -= (levelHands ? 0.05 : 0.17) * reach
        if (state.aimX !== undefined && !levelHands) rest.x += (state.aimX - rest.x) * reach
      } else if (gesture === "circle") {
        const angle = smooth(u) * 2 * Math.PI
        const side = index ? -1 : 1
        rest.x += side * 0.13 * Math.sin(angle)
        rest.y += 0.12 * (1 - Math.cos(angle))
        rz = side * 0.22 * Math.sin(angle)
      } else if (gesture === "fist") {
        const close = smooth(age / 0.16) * (1 - smooth((age - 0.48) / 0.32))
        rest.y += 0.07 * close
        rz = (index ? -1 : 1) * 0.28 * close
      }

      item.position.lerp(rest, 0.5)
      item.rotation.z = THREE.MathUtils.lerp(item.rotation.z, rz, 0.32)
      const base = rests[index]
      const anchor = new THREE.Vector3(base.x + (index ? 0.03 : -0.03), base.y - (index ? 0.32 : 0.42), base.z + 0.16)
        .sub(item.position).applyQuaternion(item.quaternion.clone().invert())
      const wrist = new THREE.Vector3(0, -0.04, 0.012)
      const cuffStart = wrist.clone().lerp(anchor, 0.1)
      setRod(item.userData.forearm, anchor.toArray(), cuffStart.toArray())
      setRod(item.userData.cuff, cuffStart.toArray(), wrist.toArray())

      const pointing = gesture === "point" || gesture === "circle"
      const grip = index ? -1.22 : -0.12
      const curl = gesture === "fist" ? -1.65 : pointing ? -1.05 : grip
      const spread = index ? 0 : 0.04
      item.userData.fingers.forEach((finger, i) => {
        const target = pointing && i === 0 ? -0.08 : curl
        finger.rotation.x = THREE.MathUtils.lerp(finger.rotation.x, target, 0.35)
        finger.rotation.y = THREE.MathUtils.lerp(finger.rotation.y, (i - 1.5) * spread, 0.3)
        finger.userData.mid.rotation.x = Math.min(0, finger.rotation.x) * 0.85
      })
      const thumb = gesture === "fist" ? -1.15 : pointing ? -0.65 : index ? -0.85 : -0.4
      item.userData.thumb.rotation.x = THREE.MathUtils.lerp(item.userData.thumb.rotation.x, thumb, 0.3)
      if (item.userData.batonLag) {
        const baton = item.userData.batonLag
        baton.rotation.z = THREE.MathUtils.lerp(baton.rotation.z, -rz * 0.45, 0.18)
      }
    })
    const marked = new Set([...sections.pending.keys(), ...askedNames])
    const placements = chamber.visible ? chamberLighting : orchestraLighting
    const shown = []
    const targeted = []
    const playersOf = part => ensemble.filter(person => person.userData.part === part)
    sectionOrder.forEach((part, index) => {
      const pointMeter = pointMeters[index]
      const progress = pointCues?.get(part)
      pointMeter.group.visible = false
      const center = placements.get(part).center
      if (pointHit?.part === part && hitGlow > 0) {
        for (const person of playersOf(part)) targeted.push({ person, confirmed: hitGlow })
        return
      }
      if (progress !== undefined) {
        // The gesture meter floats just above the tallest head in the section,
        // so it belongs to the group instead of hovering near the ceiling.
        let ceiling = center.y + 1.1
        for (const person of playersOf(part)) {
          ceiling = Math.max(ceiling, person.position.y + HEAD_ORIGIN + HEAD_TOP + 0.75)
        }
        updateMeter(pointMeter, headScratch.set(center.x, ceiling, center.z), progress)
        for (const person of playersOf(part)) targeted.push({ person, progress })
        return
      }
      if (marked.has(part)) {
        if (asked?.kind !== "swell" && asked?.kind !== "cut" && asked?.kind !== "point") {
          for (const person of playersOf(part)) targeted.push({ person, progress: undefined })
        }
        shown.push(center)
      }
    })
    // A failed left-hand cue gets a short red flash on the musicians it named.
    if (miss) {
      for (const part of miss.parts) {
        if (!sectionOrder.includes(part)) continue
        for (const person of playersOf(part)) targeted.push({ person, progress: undefined, missed: true })
      }
    }
    targeted.forEach(({ person, progress, missed, confirmed }, slot) => {
      const marker = targetMarkers[slot]
      if (!marker) return
      const active = progress !== undefined && !missed
      const seatX = person.position.x
      const seatY = person.position.y + HEAD_ORIGIN + HEAD_TOP + MARKER_GAP
      const seatZ = person.position.z
      // Snap into position on first appear; if already visible and tracking the
      // same person, stay put (never lerp across to a different head).
      const target = headScratch.set(seatX, seatY, seatZ)
      if (!marker.group.visible || marker.group.position.distanceTo(target) > 0.5) {
        marker.group.position.copy(target)
      }
      marker.group.visible = true
      marker.group.scale.setScalar(confirmed ? 1.15 + confirmed * 0.42 : active ? 1.35 : 1.15)
      // One slow breath, a couple of pixels at most, so the cue still feels alive.
      marker.crystal.position.y = Math.sin(t * 0.9 + slot * 1.6) * 0.012
      marker.gem.rotation.set(0.3, t * 0.7 + slot * 1.7, 0)
      marker.halo.quaternion.copy(camera.quaternion)
      marker.gem.material.color.setHex(missed ? 0xff7a7a : 0xfff6df)
      marker.halo.material.color.setHex(missed ? 0xff4d4d : 0xffe3a8)
      marker.beam.material.color.setHex(missed ? 0xff4d4d : 0xffe3a8)
      marker.gem.material.opacity = missed ? missLeft : confirmed ?? (active ? 1 : 0.8)
      marker.halo.material.opacity = missed ? missLeft * 0.8 : confirmed ?? (active ? 0.75 : 0.4)
      marker.beam.material.opacity = missed ? missLeft * 0.3 : confirmed ? confirmed * 0.32 : active ? 0.26 : 0.12
    })
    for (let i = targeted.length; i < targetMarkers.length; i++) targetMarkers[i].group.visible = false
    if (asked?.kind === "circle" && shown.length >= 2) {
      const left = shown.reduce((best, spot) => spot.x < best.x ? spot : best)
      const right = shown.reduce((best, spot) => spot.x > best.x ? spot : best)
      const span = Math.max(0.8, right.x - left.x)
      arch.visible = true
      arch.position.set((left.x + right.x) / 2, Math.max(left.y, right.y) + 2.65, (left.z + right.z) / 2)
      arch.scale.set(span / 2, span * 0.22, 1)
      arch.rotation.set(0, 0, 0)
    } else arch.visible = false
    const arrive = Math.min(1, Math.max(0, sections.arrive ?? 0))
    if (sections.levelMeter != null && ensemble.length) {
      const center = ensemble.reduce((v, person) => v.add(person.position), new THREE.Vector3()).multiplyScalar(1 / ensemble.length)
      center.y = Math.max(...ensemble.map(person => person.position.y)) + HEAD_ORIGIN + HEAD_TOP + 0.8
      meter.group.scale.set(1.8, 1.3, 1)
      updateMeter(meter, center, sections.levelMeter)
    } else if (asked && asked.kind !== "point" && asked.kind !== "swell" && asked.kind !== "cut" && shown.length) {
      meter.group.scale.setScalar(1)
      const center = shown.reduce((sum, spot) => sum.add(spot), new THREE.Vector3()).multiplyScalar(1 / shown.length)
      center.y += 2.85
      updateMeter(meter, center, arrive)
    } else meter.group.visible = false
    const targets = asked?.kind === "swell" ? ensemble.filter(person => askedNames.includes(person.userData.part)) : []
    swell.visible = targets.length > 0
    if (swell.visible) {
      const down = asked.dir === "down"
      const height = 2.1
      const width = Math.max(1.25, targets.length * 0.38)
      const column = height * clamp01(asked.lift ?? (down ? 1 : 0))
      swell.position.set(0, 0, 0)
      for (const person of targets) swell.position.add(person.position)
      swell.position.divideScalar(targets.length)
      swell.position.z += 0.25
      band.visible = edge.visible = column > 0
      band.position.y = column / 2
      band.scale.set(width, column, 1)
      edge.scale.x = targetLine.scale.x = width
      edge.position.y = column
      targetLine.position.y = down ? 0 : height
      const complete = asked.progress === 1
      targetLine.visible = !complete
      swellSign.material.color.setHex(complete ? 0xa3edda : 0xffd477)
      edge.material.color.setHex(complete ? 0xa3edda : 0xfff6df)
      swellSign.position.y = column
      levelArrow.visible = sections.levelMeter != null
      swellSign.visible = !levelArrow.visible
      levelArrow.rotation.z = down ? Math.PI : 0
      levelArrow.position.set(0, 1.15 + 1.65 * clamp01(asked.lift ?? 0), 0.5)
    }
    if (sections.score !== undefined) paintScore(sections.score)
    if (lanePlane.visible) {
      if (laneCanvas.width !== laneWidth || laneCanvas.height !== laneHeight) {
        laneTexture.dispose()
        laneWidth = laneCanvas.width
        laneHeight = laneCanvas.height
      }
      if (laneRevision !== laneCanvas.laneRevision) {
        laneTexture.needsUpdate = true
        laneRevision = laneCanvas.laneRevision
      }
    }
    renderBatches.sync()
    renderer.render(scene, camera)
  }
  function screenPositions() {
    if (projectedPositions) return projectedPositions
    const rect = viewport
    const pool = chamber.visible ? chamberPlayers : players
    return projectedPositions = pool.map((person) => {
      const p = person.position.clone().add(new THREE.Vector3(0, 1.4, 0)).project(camera)
      const part = person.userData.part
      const spot = { part, x: (p.x + 1) / 2 * rect.width, y: (1 - p.y) / 2 * rect.height }
      if (chamber.visible && (part === "violin" || part === "piano")) {
        const feet = person.position.clone().project(camera)
        spot.feetY = (1 - feet.y) / 2 * rect.height
      }
      if (chamber.visible && part === "piano") {
        // Fit the target to the solid case, excluding the raised lid and the floor under the legs.
        const shell = person.userData.rig.pianoCase
        shell.updateWorldMatrix(true, false)
        const vertices = shell.geometry.attributes.position
        const bounds = new THREE.Box2()
        const pixel = new THREE.Vector2()
        for (let i = 0; i < vertices.count; i++) {
          p.fromBufferAttribute(vertices, i).applyMatrix4(shell.matrixWorld).project(camera)
          bounds.expandByPoint(pixel.set((p.x + 1) * rect.width / 2, (1 - p.y) * rect.height / 2))
        }
        bounds.expandByScalar((bounds.max.y - bounds.min.y) * 0.05)
        spot.instrumentBox = { left: bounds.min.x, right: bounds.max.x, top: bounds.min.y, bottom: bounds.max.y }
      }
      return spot
    })
  }
  const poseDurations = { beat: 0.30, beatPreview: 0.20, palm: 0.6, point: 0.9, circle: 0.92, fist: 0.8 }
  function pose(which, gesture, detail) {
    const state = handStates[which === "right" ? 1 : 0]
    const now = performance.now() / 1000
    if (gesture === "beatPreview" && now < state.until) return
    state.pose = gesture
    state.from = now
    state.until = state.from + poseDurations[gesture]
    state.direction = gesture === "beat" || gesture === "beatPreview" || gesture === "palm" ? detail : undefined
    state.aimX = undefined
    if (gesture === "point" && detail) {
      const pool = chamber.visible ? chamberPlayers : players
      const person = pool.find(p => p.userData.part === detail)
      const position = person.position.clone().add(new THREE.Vector3(0, 1.3, 0)).project(camera)
      state.aimX = THREE.MathUtils.clamp(position.x * 0.65, -0.65, 0.45)
    }
  }
  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    const mouse = new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1)
    const ray = new THREE.Raycaster(); ray.layers.enable(1); ray.setFromCamera(mouse, camera)
    const pool = chamber.visible ? chamberPlayers : players
    const hit = ray.intersectObjects(pool, true)[0]
    let node = hit?.object
    while (node && !node.userData.part) node = node.parent
    return node?.userData.part || null
  }
  function setLevelHands(value) {
    levelHands = value
    lanePlane.visible = value
    beatRoot.visible = value
    if (!value) {
      swell.visible = false
      meter.group.visible = false
      for (const pointMeter of pointMeters) pointMeter.group.visible = false
    }
  }
  // One bow, breath or key-press per note. `dur` is seconds, `vel` is 0..1.
  function note(part, info = {}) {
    const start = performance.now() / 1000
    const dur = Math.max(0.12, info.dur || 0.4)
    sectionNotes.set(part, Math.max(sectionNotes.get(part) ?? 0, start + dur))
    const vel = Math.min(1, Math.max(0, info.vel ?? 0.6))
    const mark = (person, i) => {
      if (person.userData.part === part) person.userData.stroke = { start: start + (i % 3) * 0.03, dur, vel, pitch: info.pitch || 0 }
    }
    ;(chamber.visible ? chamberPlayers : players).forEach(mark)
  }
  function showChamber(on) {
    projectedPositions = null
    chamber.visible = on
    orchestraRisers.visible = !on
    players.forEach((person) => { person.visible = !on })
    halos.forEach((disc) => { disc.visible = disc.userData.chamber === on })
  }
  // Which section a horizontal screen position is pointing at. Used by the camera hand.
  function sectionAt(clientX) {
    const mids = {}
    for (const spot of screenPositions()) {
      const bucket = mids[spot.part] || (mids[spot.part] = [])
      bucket.push(spot.x)
    }
    let best = null
    let dist = Infinity
    for (const [part, xs] of Object.entries(mids)) {
      const mid = xs.reduce((sum, x) => sum + x, 0) / xs.length
      const gap = Math.abs(mid - clientX)
      if (gap < dist) { dist = gap; best = part }
    }
    return best
  }
  const renderStats = () => ({ ...renderer.info?.render, pixelRatio: renderer.getPixelRatio?.() })
  function setQuality(cap, maxPixels = Infinity) {
    const next = Number(cap)
    if (!Number.isFinite(next)) return
    qualityCap = Math.max(0.5, Math.min(2, next))
    qualityMaxPixels = Number.isFinite(maxPixels) && maxPixels > 0 ? maxPixels : Infinity
    // Keep the key/fill lights and visual cue markers; skip expensive spot-light
    // shading in the lowest preset. Hiding lights also removes their shader loops.
    for (const light of hallLights) light.visible = qualityCap > 1
    for (const { light } of stageSpots) light.visible = qualityCap >= 1
    applyQuality()
  }
  return { resize, update, emit, note, sectionAt, pose, pick, reset, setLevelHands, syncBeats, screenPositions, showChamber, players, renderStats, setQuality }
}
