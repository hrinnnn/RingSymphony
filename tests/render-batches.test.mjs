import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createRenderBatches } from '../src/render-batches.js'
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
scene.add(camera)
const rig = new THREE.Group(); rig.position.set(2, 1, -3); rig.rotation.y = 0.4; scene.add(rig)
const material = new THREE.MeshStandardMaterial({ color: 0x123456 })
const sources = [
  new THREE.Mesh(new THREE.BoxGeometry(2, 3, 4), material),
  new THREE.Mesh(new THREE.BoxGeometry(4, 2, 1), material.clone()),
  new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.2, 3, 10), material),
  new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.6, 2, 10), material),
]
sources.forEach((mesh, i) => { mesh.position.x = i; mesh.rotation.z = i * 0.1; rig.add(mesh) })
const hand = new THREE.Mesh(new THREE.BoxGeometry(), material); camera.add(hand)
const effects = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()); scene.add(effects)
const batches = createRenderBatches(scene, camera)
const meshes = scene.children.filter(o => o.isInstancedMesh)
assert.equal(meshes.length, 2, 'different-sized repeated shapes share a draw call')
assert.equal(hand.layers.mask, 1, 'camera hand animations are not batched')
assert.equal(effects.layers.mask, 1, 'mutable effect materials are not batched')
const actualMatrix = new THREE.Matrix4()
function verify() {
  batches.sync()
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i], batch = meshes[i < 2 ? 0 : 1]
    batch.getMatrixAt(i % 2, actualMatrix)
    const sourcePoints = source.geometry.attributes.position
    const batchPoints = batch.geometry.attributes.position
    assert.equal(sourcePoints.count, batchPoints.count)
    for (let j = 0; j < sourcePoints.count; j++) {
      const expected = new THREE.Vector3().fromBufferAttribute(sourcePoints, j).applyMatrix4(source.matrixWorld)
      const actual = new THREE.Vector3().fromBufferAttribute(batchPoints, j).applyMatrix4(actualMatrix)
      assert.ok(actual.distanceTo(expected) < 1e-5, 'batching preserves every vertex under rig and shape transforms')
    }
  }
}
verify()
rig.rotation.x = 0.6; sources[2].scale.y = 1.5; sources[0].position.y = 2
verify()
rig.visible = false; batches.sync()
assert.ok(meshes.every(mesh => mesh.count === 0), 'hidden ensembles contribute no instances')
rig.visible = true; verify()
console.log('Render batches: exact vertex positions, animated rigs, hidden ensembles and separate effects pass')
