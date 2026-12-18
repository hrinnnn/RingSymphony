// Exercises real scene geometry and raycasts with only the GPU renderer stubbed.
// This does not replace a browser visual or audio playthrough.
import * as Three from 'three'
import { createRenderBatches } from '../src/render-batches.js'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { buildChart, STUDIES } from '../src/chart.js'
import { eventsFor } from '../src/score.js'
import { lassoParts } from '../src/lasso.js'
import { PERFECT, GOOD } from '../src/judge.js'
import { laneLayout, beatFlight, beatLanding, stageHalfFovTangent } from '../src/lane.js'
const noop = () => {}
let rendered
class TestRenderer {
  shadowMap = {}; capabilities = { getMaxAnisotropy: () => 1 }
  setPixelRatio() {} setSize() {}
  render(scene, camera) { scene.updateMatrixWorld(true); rendered = { scene, camera } }
}
globalThis.__THREE = { ...Three, WebGLRenderer: TestRenderer }
globalThis.__renderBatches = createRenderBatches
globalThis.__lane = { laneLayout, beatFlight, stageHalfFovTangent }
globalThis.window = { devicePixelRatio: 1 }
globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => noop, set: () => true }) }) }
const source = (await readFile(new URL('../src/world.js', import.meta.url), 'utf8'))
  .replace('import * as THREE from "three"', 'const THREE = globalThis.__THREE')
  .replace('import { createRenderBatches } from "./render-batches.js"', 'const createRenderBatches = globalThis.__renderBatches')
  .replace('import { beatFlight, laneLayout, stageHalfFovTangent } from "./lane.js"', 'const { beatFlight, laneLayout, stageHalfFovTangent } = globalThis.__lane')
const { createWorld } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
let width = 1440, height = 900
const canvas = { getBoundingClientRect: () => ({ width, height, left: 0, top: 0 }) }
const laneCanvas = { width: 1440, height: 900 }
const world = createWorld(canvas, laneCanvas)
world.resize(); world.update(0, new Set())
let effectsTexture
rendered.scene.traverse(object => {
  if (object.material?.map?.image === laneCanvas) effectsTexture = object.material.map
})
assert.ok(effectsTexture)
world.setLevelHands(true)
world.update(0, new Set())
const effectsVersion = effectsTexture.version
world.update(0.01, new Set())
assert.equal(effectsTexture.version, effectsVersion, 'unchanged effects are not uploaded again')
laneCanvas.laneRevision = 1
world.update(0.02, new Set())
assert.equal(effectsTexture.version, effectsVersion + 1, 'changed effects request one upload')
world.setLevelHands(false)
assert.equal(world.players.length, 13)
const { scene, camera } = rendered
const spotLights = []
scene.traverse(object => { if (object.isSpotLight) spotLights.push(object) })
assert.ok(spotLights.length > 0)
world.setQuality(0.75, 960 * 600)
assert.ok(spotLights.every(light => !light.visible), 'flow mode removes spot-light shader work')
world.setQuality(2)
assert.ok(spotLights.every(light => light.visible), 'high quality restores all spot lights')
let objects = 0
scene.traverse(o => { objects++; if (o.isMesh) { assert.ok(o.geometry.attributes.position); assert.ok([...o.geometry.attributes.position.array].every(Number.isFinite)) } })
console.log('Scene construction:', objects, 'objects; 13 seated musicians; all vertices finite')
for (const player of world.players) {
  const pos = player.position.clone().add(new Three.Vector3(0, 1.3, 0)).project(camera)
  assert.ok(Math.abs(pos.x) < 1 && Math.abs(pos.y) < 1, `${player.userData.part} outside camera`)
  const part = world.pick((pos.x + 1) / 2 * width, (1 - pos.y) / 2 * height)
  assert.equal(part, player.userData.part, `Picking ${player.userData.part}`)
}
console.log('Camera projection and musician raycast picking: all 13 pass')
world.showChamber(true)
const chamberCello = scene.children.find(child => child.visible && child.userData.halo && child.userData.of === 'cello')
for (const sounding of [false, true]) {
  for (const selected of [false, true]) {
    for (const hovered of [false, true]) {
      const celloSet = active => new Set(active ? ['cello'] : [])
      world.update(0, celloSet(sounding), { selected: celloSet(selected), hovered: celloSet(hovered), pending: new Map() })
      assert.equal(chamberCello.material.opacity, sounding ? 0.42 : 0)
      assert.equal(chamberCello.userData.ring.material.opacity > 0, selected)
      assert.equal(chamberCello.userData.hoverArcs.visible, hovered)
    }
  }
}
world.update(0, new Set(), { selected: new Set(), hovered: new Set(['cello']), pending: new Map(), dwellProgress: new Map([['cello', 0.5]]) })
assert.ok(chamberCello.userData.dwell.visible)
assert.equal(chamberCello.userData.dwell.geometry.drawRange.count, 48 * 6)
const handBadge = chamberCello.userData.handBadge
for (const [owners, label] of [[['left'], 'L'], [['right'], 'R'], [['left', 'right'], 'L · R'], [[], null]]) {
  const handSelections = Object.fromEntries(['left', 'right'].map(hand => [hand, new Set(owners.includes(hand) ? ['cello'] : [])]))
  const selected = new Set(['cello'])
  world.update(0, new Set(['cello']), { selected, handSelections, hovered: new Set(['violin']), pending: new Map() })
  assert.equal(handBadge.visible, Boolean(label), 'only hand-owned selections have a badge')
  if (label) assert.equal(handBadge.material.name, label)
  assert.equal(chamberCello.userData.hoverArcs.visible, false, 'the owner badge persists after the cursor moves elsewhere')
}
world.update(0, new Set(), { selected: new Set(), hovered: new Set(['cello']), pending: new Map() })
assert.ok(!handBadge.visible && chamberCello.userData.hoverArcs.visible, 'hovering alone only shows the arcs')
for (const [w, h] of [[1440, 900], [390, 844]]) {
  width = w; height = h; world.resize()
  world.update(0.3, new Set(['violin', 'flute', 'horn', 'cello', 'piano']))
  const points = world.screenPositions()
  assert.equal(points.length, 5)
  for (const point of points) {
    assert.ok(point.x > 0 && point.x < w && point.y > 0 && point.y < h, `${point.part} is framed`)
    assert.equal(world.pick(point.x, point.y), point.part, `${point.part} can be selected independently`)
  }
  const chamber = scene.children.find(object => object.visible && object.children.some(child => child.userData.part === 'piano'))
  const performers = chamber.children.filter(child => child.userData.part)
  const piano = performers.find(player => player.userData.part === 'piano')
  const pianoSpot = points.find(point => point.part === 'piano')
  const box = pianoSpot.instrumentBox
  const lowerLip = box.bottom - (box.bottom - box.top) * 0.12
  const outerEdge = box.left + (box.right - box.left) * 0.12
  assert.ok(outerEdge < pianoSpot.x, 'the case extends inward from the pianist')
  const ensembleLoop = [{ x: 0, y: 0 }, { x: outerEdge, y: 0 }, { x: outerEdge, y: h }, { x: 0, y: h }]
  assert.deepEqual(lassoParts(ensembleLoop, points), points.map(p => p.part), 'a group lasso can stop at the case and still select all five')
  const band = (top, bottom) => [{ x: box.left - 10, y: top }, { x: outerEdge, y: top },
    { x: outerEdge, y: bottom }, { x: box.left - 10, y: bottom }]
  assert.deepEqual(lassoParts(band(lowerLip, box.bottom + 1), points), ['piano'], 'circling the lower edge of the case includes piano')
  assert.deepEqual(lassoParts(band(box.bottom + 2, box.bottom + 5), points), [], 'circling the floor below the case misses')
  const pianoBounds = new Three.Box3().setFromObject(piano, true)
  for (const player of performers.filter(item => item !== piano)) {
    const bounds = new Three.Box3().setFromObject(player, true)
    assert.ok(bounds.max.x + 0.15 < pianoBounds.min.x, `${player.userData.part} clears the piano horizontally`)
  }
}
world.showChamber(false)
width = 1440; height = 900; world.resize()
console.log('Chamber placement: five pickable performers and clearance around the piano')
{
  const volume = scene.getObjectByName('Volume cue')
  const [wall, target, edge, cursor] = volume.children
  for (const dir of ['up', 'down']) {
    let lastCursorY
    for (const progress of [0, 0.5, 1]) {
      const lift = dir === 'up' ? progress : 1 - progress
      world.update(5, new Set(), {
        selected: new Set(), pending: new Map([['flute', 'in']]),
        prompt: { kind: 'swell', parts: 'all', dir, progress, lift },
      })
      assert.ok(volume.visible && cursor.visible)
      assert.equal(scene.getObjectByName('Gesture meter').visible, false)
      assert.equal(wall.visible, lift > 0)
      assert.equal(target.visible, progress < 1)
      assert.equal(wall.position.y - wall.scale.y / 2, 0, 'the base of the wall stays fixed')
      assert.equal(wall.position.y + wall.scale.y / 2, edge.position.y)
      assert.equal(cursor.geometry.type, 'CircleGeometry', 'the volume cursor is distinct from beat arrows')
      assert.equal(cursor.position.y, edge.position.y)
      if (lastCursorY !== undefined) assert.equal(cursor.position.y > lastCursorY, dir === 'up')
      lastCursorY = cursor.position.y
      if (progress === 1) assert.equal(edge.position.y, target.position.y)
    }
  }
  for (const dir of ['up', 'down']) {
    world.update(5, new Set(), {
      selected: new Set(), pending: new Map(), levelMeter: 0.5,
      prompt: { kind: 'swell', parts: 'all', dir, progress: 0.5, lift: 0.5 },
    })
    const meter = scene.getObjectByName('Gesture meter')
    assert.ok(meter.visible && Math.abs(meter.position.clone().project(camera).y) < 1)
    assert.equal(meter.children[1].scale.x, 0.5)
    const arrow = volume.children.at(-1)
    assert.ok(arrow.visible && !cursor.visible)
    assert.equal(arrow.rotation.z, dir === 'down' ? Math.PI : 0)
  }
  world.update(5, new Set())
  assert.equal(scene.getObjectByName('Gesture meter').visible, false)
  assert.equal(volume.visible, false, 'a cue cannot leave a wall behind')
}
for (const part of ['violin', 'flute']) {
  world.update(5.5, new Set(), {
    selected: new Set(), pending: new Map([['cello', 'in'], [part, 'in']]),
    pointCues: new Map([[part, 0]]), prompt: { kind: 'swell', parts: ['cello'] },
  })
  const marker = scene.getObjectByName(`Point cue: ${part}`)
  const head = marker.children.find(child => child.geometry.type === 'SphereGeometry')
  assert.equal(marker.visible, true, 'another gesture does not hide an approaching entrance')
  assert.equal(head.position.x, -0.675)
  const centers = world.screenPositions().filter(position => position.part === part)
  const screenX = centers.reduce((sum, position) => sum + position.x, 0) / centers.length
  const projected = marker.position.clone().project(camera)
  assert.ok(Math.abs((projected.x + 1) / 2 * width - screenX) < 30, 'the entrance is centered above the section')
  for (const progress of [0.5, 1]) {
    world.update(6, new Set(), { selected: new Set(), pending: new Map(), pointCues: new Map([[part, progress]]) })
    assert.ok(Math.abs(head.position.x - (-0.675 + progress * 1.35)) < 1e-8)
  }
  const sectionHalos = scene.children.filter(child => child.userData.halo && child.visible && child.userData.of === part)
  assert.ok(sectionHalos.length && sectionHalos.every(halo => halo.userData.ring.material.opacity === 1))
  const target = world.screenPositions().find(point => point.part === part)
  assert.equal(world.pick(target.x, target.y), part, 'point cues leave the musician selectable')
  assert.ok(scene.children.every(o => o.geometry?.type !== 'RingGeometry'), 'no stand-alone rings appear over the musicians')
}
for (const direction of ['up','down']) { world.pose('left','palm',direction); world.update(8,new Set()) }
world.pose('left','point','flute'); world.update(8,new Set())
world.pose('right','beat','down'); world.update(8,new Set(['violin','flute','cello','piano']))
assert.ok(world.players.filter(p=>p.userData.part === 'violin').some(p=>Math.abs(p.userData.moving.position.x)>0))
const rightHand = camera.children.find(child => child.userData.tip)
const leftHand = camera.children.find(child => child.userData.fingers && !child.userData.tip)
assert.ok(rightHand && leftHand)
const realPerformance = globalThis.performance
let visualTime = 1000
globalThis.performance = { now: () => visualTime }
world.reset()
const violinHalo = scene.children.find(child => child.visible && child.userData.halo && child.userData.of === 'violin')
world.update(0, new Set(['violin']))
assert.ok(violinHalo.userData.ring.material.opacity < 0.5)
world.note('violin', { dur: 1 })
world.update(0.01, new Set(['violin']))
assert.equal(violinHalo.userData.ring.material.opacity, 1, 'the first sounding note lights the musician')
visualTime += 1000
world.update(1, new Set(['violin']))
assert.ok(violinHalo.userData.ring.material.opacity < 0.5, 'the entrance highlight subsides')
// Selection reads as a soft bloom outside the ring; sections that merely play keep none.
const celloHalo = scene.children.find(child => child.visible && child.userData.halo && child.userData.of === 'cello')
const selectionGlow = violinHalo.userData.selectionGlow
const glowFrames = sections => {
  for (let i = 0; i < 60; i += 1) { visualTime += 16; world.update(1, new Set(['violin', 'cello']), sections) }
}
glowFrames({ selected: new Set(['violin']), pending: new Map() })
assert.ok(selectionGlow.visible && selectionGlow.material.opacity > 0.3, 'a selected section gets a soft glow')
assert.ok(selectionGlow.material.opacity < 0.75, 'the selection glow stays understated')
assert.equal(celloHalo.userData.selectionGlow.visible, false, 'a playing but unselected section does not glow')
glowFrames({ selected: new Set(), pending: new Map() })
assert.equal(selectionGlow.visible, false, 'the glow clears when the selection moves away')
const settle = () => { for (let i = 0; i < 12; i++) world.update(8, new Set()) }
for (const [side, hand] of [['left', leftHand], ['right', rightHand]]) {
  for (const [direction, axis, sign] of [['up', 'y', 1], ['down', 'y', -1], ['left', 'x', -1], ['right', 'x', 1]]) {
    visualTime += 5000; world.reset(); settle()
    const rest = hand.position.clone()
    world.pose(side, 'beat', direction)
    visualTime += 16; world.update(8, new Set())
    assert.ok((hand.position[axis] - rest[axis]) * sign > 0.005, `${side} ${direction} animation starts on the first frame after its event`)
    visualTime += 134; settle()
    assert.ok((hand.position[axis] - rest[axis]) * sign > 0.05, `${side} ${direction} beat moves the hand in the requested direction`)
    assert.ok(Math.abs(hand.position[axis] - rest[axis]) <= 0.141, `${side} ${direction} stays within the same small range`)
    assert.ok(Math.abs(hand.position.z - rest.z) < 1e-9, 'beats stay in the screen plane')
    visualTime += 600; settle()
    assert.ok(hand.position.distanceTo(rest) < 0.002, 'hand returns to its fixed rest')
  }
}
world.setLevelHands(true)
visualTime += 5000; world.reset(); settle()
const levelRest = leftHand.position.clone()
world.pose('left', 'circle'); visualTime += 280; settle()
assert.ok(leftHand.position.distanceTo(levelRest) > 0.05, 'the left hand traces a circle in lessons and levels')
world.pose('left', 'point', 'flute'); visualTime += 200; settle()
assert.ok(Math.abs(leftHand.position.x - levelRest.x) < 0.001, 'a level point does not sweep sideways to the musician')
assert.ok(Math.abs(leftHand.position.z - levelRest.z) <= 0.051, 'a level point has only a small reach')
world.syncBeats(1, [{ kind: 'beat', time: 1, hand: 'right', direction: 'down' }], 0.6)
const beatRoot = camera.children.find(child => child.isGroup && child.children.some(item => item.children.some(layer => layer.geometry?.type === "ShapeGeometry")))
assert.ok(beatRoot)
assert.equal(beatRoot.children.filter(child => child.isGroup && child.visible).length, 1, 'one right-hand note draws exactly one arrow')
const firstNote = beatRoot.children.find(child => child.isGroup && child.visible)
const shape = firstNote.children[0].geometry
const studyBeat = [{ kind: 'beat', time: 1, hand: 'right', direction: 'down' }]
world.syncBeats(1, studyBeat, 0.6, true)
assert.equal(firstNote.children[0].geometry.type, 'CircleGeometry')
assert.equal(firstNote.position.x, 0)
world.syncBeats(1, studyBeat, 0.6)
assert.equal(firstNote.children[0].geometry, shape)
world.setLevelHands(false)
console.log('Both hands: all four beats move in the screen plane, with one arrow per note')
const lanePlane = camera.children.find(child => child.material?.map?.image === laneCanvas)
assert.ok(lanePlane && !lanePlane.visible && lanePlane.material.depthTest && !lanePlane.material.depthWrite)
assert.ok(beatRoot.children.filter(child => child.isGroup && child.visible).every(arrow =>
  arrow.renderOrder === 0 && arrow.children.every(layer => layer.renderOrder < lanePlane.renderOrder)),
'the grade texture draws above arrows')
world.syncBeats(1.001, [{ kind: 'beat', time: 1, hand: 'right', direction: 'down' }], 0.6)
assert.ok(beatRoot.children.every(child => !child.isGroup || !child.visible), 'the arrow does not pause at the judgment line')
let laneDisposals = 0
lanePlane.material.map.addEventListener('dispose', () => { laneDisposals += 1 })
function sleeveEnds() {
  const { forearm, cuff } = leftHand.userData
  const end = (object, y) => object.localToWorld(new Three.Vector3(0, y, 0))
  return { anchor: end(forearm, -0.5), forearmEnd: end(forearm, 0.5), cuffStart: end(cuff, -0.5), cuffEnd: end(cuff, 0.5), wrist: leftHand.localToWorld(new Three.Vector3(0, -0.04, 0.012)) }
}
for (const [direction, sign] of [['up', 1], ['down', -1]]) {
  visualTime += 5000; world.reset(); settle()
  const rest = leftHand.position.clone()
  const restRotation = leftHand.rotation.x
  const anchor = sleeveEnds().anchor
  world.pose('left', 'palm', direction)
  const start = visualTime
  const advance = (elapsed) => {
    while (visualTime < start + elapsed) {
      visualTime = Math.min(visualTime + 16, start + elapsed)
      world.update(8, new Set())
    }
    return (leftHand.position.y - rest.y) * sign
  }
  const early = advance(32)
  const peak = advance(200)
  assert.ok(early > 0.005 && peak > early, `${direction} responds promptly`)
  assert.ok(peak > 0.08 && peak <= 0.101, `${direction} palm stays within a small range`)
  assert.ok(Math.abs(leftHand.position.z - rest.z) < 1e-9, `${direction} palm does not move toward or away from the player`)
  assert.ok(Math.abs(leftHand.rotation.x - restRotation) < 0.01, `${direction} moves the arm without bending the wrist`)
  assert.ok(leftHand.userData.fingers.every(finger => Math.abs(finger.rotation.x) < 0.3), `${direction} keeps the hand open`)
  const sleeve = sleeveEnds()
  assert.ok(sleeve.anchor.distanceTo(anchor) < 1e-8, `${direction} keeps the forearm anchored`)
  assert.ok(sleeve.forearmEnd.distanceTo(sleeve.cuffStart) < 1e-8 && sleeve.cuffEnd.distanceTo(sleeve.wrist) < 1e-8, `${direction} keeps the sleeve connected to the wrist`)
  assert.ok(Math.abs(sleeve.wrist.clone().project(camera).y) < 1, `${direction} keeps the wrist visible`)
  const returning = advance(450)
  assert.ok(returning > 0 && returning < peak, `${direction} returns gradually`)
  advance(800); settle()
  assert.ok(Math.abs(leftHand.position.y - rest.y) < 0.03, `${direction} returns to rest`)
}
visualTime += 5000; world.reset(); settle()
const leftRest = leftHand.position.clone()
world.pose('left', 'point', 'flute'); visualTime += 200; settle()
assert.ok(leftHand.position.z < leftRest.z - 0.1, 'point reaches forward')
assert.ok(leftHand.userData.fingers[0].rotation.x > -0.2 && leftHand.userData.fingers[1].rotation.x < -1, 'point extends the index finger and curls the others')
assert.ok(sleeveEnds().cuffEnd.distanceTo(sleeveEnds().wrist) < 1e-8, 'point keeps the sleeve connected to the wrist')
world.pose('left', 'point'); visualTime += 200; settle()
assert.ok(Math.abs(leftHand.position.x - leftRest.x) < 0.02, 'an untargeted point does not retain the previous target')
for (const [w, h] of [[1440, 900], [800, 600], [375, 667]]) {
  width = w; height = h
  const expectedDisposals = laneDisposals + (laneCanvas.width !== w || laneCanvas.height !== h ? 1 : 0)
  laneCanvas.width = w; laneCanvas.height = h
  world.setLevelHands(true); world.resize()
  assert.ok(lanePlane.visible && lanePlane.position.z < leftHand.position.z && lanePlane.position.z < rightHand.position.z, 'lane is in the scene behind both hands')
  visualTime += 5000; world.reset()
  for (let i = 0; i < 50; i++) world.update(8, new Set())
  assert.equal(laneDisposals, expectedDisposals, 'the lane texture is recreated exactly once when its dimensions change')
  const corner = lanePlane.localToWorld(new Three.Vector3(0.5, 0.5, 0)).project(camera)
  assert.ok(Math.abs(corner.x - 1) < 1e-8 && Math.abs(corner.y - 1) < 1e-8, 'lane plane covers the viewport after resize')
  const targets = laneLayout(width, height)
  world.syncBeats(1, [{ kind: 'beat', time: 1, hand: 'both', direction: 'down' }])
  world.update(1, new Set())
  const arrows = beatRoot.children.filter(child => child.isGroup && child.visible)
  for (const [index, hand] of ['left', 'right'].entries()) {
    const point = arrows[index].getWorldPosition(new Three.Vector3()).project(camera)
    const landing = beatLanding(hand, width, height)
    assert.ok(Math.abs((point.x + 1) / 2 * width - landing.x) < 0.01)
    assert.ok(Math.abs((1 - point.y) / 2 * height - landing.y) < 0.01)
  }
  for (const [hand, item] of [['left', leftHand], ['right', rightHand]]) {
    const projected = item.localToWorld(new Three.Vector3(0, 0.02, -0.02)).project(camera)
    const point = { x: (projected.x + 1) / 2 * width, y: (1 - projected.y) / 2 * height }
    assert.ok(Math.abs(point.x - targets[hand].target.x) < 1 && Math.abs(point.y - (targets[hand].target.y + height * 0.1)) < 1, `${hand} hit target sits beyond the palm at ${width}x${height}`)
  }
}
world.setLevelHands(false)
assert.equal(lanePlane.visible, false, 'free mode hides the lane plane')
width = 1440; height = 900; world.resize()
visualTime += 5000; world.reset(); settle()
assert.ok(Math.abs(leftHand.position.x + 0.26) < 0.01 && Math.abs(rightHand.position.x - 0.4) < 0.01, 'free mode restores the original hand positions')
visualTime += 5000; world.reset(); settle()
const fixedRight = rightHand.position.clone()
world.pose('right', 'palm', 'up'); visualTime += 200; settle()
assert.ok(rightHand.position.y > fixedRight.y + 0.08 && rightHand.position.y < fixedRight.y + 0.101, 'right palm uses the same small movement')
visualTime += 5000; world.reset(); settle()
world.pose('left', 'circle'); visualTime += 280; settle()
assert.ok(leftHand.position.x > leftRest.x + 0.07 && leftHand.position.y > leftRest.y + 0.05, 'circle moves through an arc')
world.pose('left', 'fist'); visualTime += 200; settle()
assert.ok(leftHand.userData.fingers.every(finger => finger.rotation.x < -1.45), 'fist closes every finger')
globalThis.performance = realPerformance
console.log('Hand gestures and active musician animation: pass')
world.reset(); let cueCount=0; scene.traverse(o=>{if(o.userData.cue||o.userData.person)cueCount++}); assert.equal(cueCount,0)
width=390; height=844; world.resize(); world.update(0,new Set())
for (const player of world.players) {
  const pos = player.position.clone().add(new Three.Vector3(0, 1.3, 0)).project(camera)
  assert.ok(Math.abs(pos.x) < 1 && Math.abs(pos.y) < 1, 'Portrait orchestra framing')
}
console.log('Replay cleanup and portrait resize: pass')
const chart = buildChart()
assert.equal(chart.bpm,80); assert.equal(chart.meter,4); assert.equal(chart.bars,8); assert.equal(chart.countIn,3)
assert.equal(chart.cues.filter(c=>c.kind==='beat').length,32)
// Every left-hand cue shares its moment with a right-hand beat, so the player tracks one grid
// rather than two: entries now land on the bar line instead of half a beat ahead of it.
assert.equal(chart.cues.find(c=>c.part==='violin').time,9)
assert.equal(chart.cues.find(c=>c.part==='flute').time,15)
assert.equal(chart.cues.find(c=>c.kind==='dynamics'&&c.direction==='up').time,18)
assert.equal(chart.cues.find(c=>c.kind==='dynamics'&&c.direction==='down').time,22.5)
for (const cue of chart.cues.filter(c=>c.hand==='left')) {
  assert.ok(chart.cues.some(c=>c.hand==='right'&&Math.abs(c.time-cue.time)<1e-9),
    `left-hand ${cue.kind} at ${cue.time}s must share a beat with a right-hand cue`)
}
assert.equal(PERFECT,.15); assert.equal(GOOD,.4)
console.log('Chart I, cue positions, 120 ms / 250 ms windows: pass')
for (const study of STUDIES) {
  const built = buildChart(study)
  const events = eventsFor(study)
  const seconds = (time) => { const [bar, beat] = time.split(':').map(Number); return (bar * study.meter + beat) * built.beat }
  const beats = built.cues.filter(c => c.kind === 'beat')
  const sounding = (c, parts) => events.some(e => parts.includes(e.part) && Math.abs(seconds(e.time) - c.time) < 1e-9)
  assert.ok(beats.every(c => sounding(c, ['piano'])), `${study.id}: every right-hand cue lands on a piano chord`)
  assert.ok(beats.every(c => sounding(c, ['kick', 'tick'])), `${study.id}: every right-hand cue lands on an audible pulse`)
  assert.ok(events.filter(e => e.time.startsWith('0:')).every(e => e.part === 'tick'), `${study.id}: the count-in is pulse only`)
  assert.equal(events.filter(e => e.part === 'tick' && e.time.startsWith('0:')).length, study.meter, `${study.id}: one count-in click per beat`)
  for (const c of built.cues.filter(c => c.kind === 'cue')) {
    const bars = (c.time - built.countIn) / (study.meter * built.beat)
    assert.ok(Math.abs(bars - Math.round(bars)) < 1e-9, `${study.id}: ${c.part} is cued on the bar line`)
  }
  // Both hands act together: a left-hand cue always shares its moment with a right-hand beat,
  // so the player counts one grid instead of two.
  for (const c of built.cues.filter(c => c.hand === 'left')) {
    assert.ok(beats.some((b) => Math.abs(b.time - c.time) < 1e-9),
      `${study.id}: left-hand ${c.kind} at ${c.time.toFixed(3)}s shares a beat with a right-hand cue`)
  }
}
console.log('Every level: cues sit on audible pulses and piano chords, count-in is pulse only')
