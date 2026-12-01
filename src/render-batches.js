import * as THREE from 'three'

// Keep the original rigs for animation and picking, but draw repeated opaque parts
// in batches. Materials that change opacity/colour, textures and camera hands stay separate.
export function createRenderBatches(scene, camera) {
  const groups = new Map()
  const scale = new THREE.Matrix4()
  scene.traverse(object => {
    const mat = object.material, geometry = object.geometry
    if (!object.isMesh || object.isInstancedMesh || !mat?.isMeshStandardMaterial || mat.map || mat.transparent) return
    for (let parent = object; parent; parent = parent.parent) if (parent === camera) return
    const p = geometry.parameters
    let shape, factory, dimensions = [1, 1, 1]
    if (geometry.type === 'BoxGeometry') {
      shape = ['box', p.widthSegments, p.heightSegments, p.depthSegments]
      factory = () => new THREE.BoxGeometry(1, 1, 1, p.widthSegments, p.heightSegments, p.depthSegments)
      dimensions = [p.width, p.height, p.depth]
    } else if (geometry.type === 'CylinderGeometry' && p.radiusBottom > 0) {
      shape = ['cylinder', p.radiusTop / p.radiusBottom, p.radialSegments, p.heightSegments, p.openEnded, p.thetaStart, p.thetaLength]
      factory = () => new THREE.CylinderGeometry(p.radiusTop / p.radiusBottom, 1, 1, p.radialSegments, p.heightSegments, p.openEnded, p.thetaStart, p.thetaLength)
      dimensions = [p.radiusBottom, p.height, p.radiusBottom]
    } else if (['SphereGeometry', 'TorusGeometry', 'PlaneGeometry', 'CircleGeometry', 'RingGeometry', 'OctahedronGeometry'].includes(geometry.type)) {
      shape = [geometry.type, p]
      factory = () => geometry
    } else return
    const key = JSON.stringify([shape, mat.color.getHex(), mat.emissive.getHex(), mat.roughness,
      mat.metalness, mat.side, mat.flatShading, mat.depthWrite, mat.toneMapped, mat.emissiveIntensity])
    if (!groups.has(key)) groups.set(key, { items: [], material: mat, factory })
    groups.get(key).items.push({ object, shape: scale.makeScale(...dimensions).clone() })
  })
  const batches = []
  for (const group of groups.values()) {
    if (group.items.length < 2) continue
    const mesh = new THREE.InstancedMesh(group.factory(), group.material, group.items.length)
    mesh.name = 'Batched stage parts'
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.frustumCulled = false
    scene.add(mesh)
    for (const { object } of group.items) { object.layers.disable(0); object.layers.enable(1) }
    batches.push({ mesh, items: group.items })
  }
  const matrix = new THREE.Matrix4()
  return {
    sync() {
      scene.updateMatrix()
      scene.matrixWorld.copy(scene.matrix)
      // Hidden orchestra/chamber rigs need no matrices or uploads this frame.
      for (const child of scene.children) if (child.visible) child.updateMatrixWorld(true)
      for (const { mesh, items } of batches) {
        let count = 0
        for (const { object, shape } of items) {
          let visible = true
          for (let node = object; node; node = node.parent) if (!node.visible) { visible = false; break }
          if (!visible) continue
          mesh.setMatrixAt(count++, matrix.copy(object.matrixWorld).multiply(shape))
        }
        mesh.count = count
        mesh.instanceMatrix.needsUpdate = true
      }
    },
  }
}
