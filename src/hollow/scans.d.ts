export interface ScanMeshDef {
  near: string
  far: string
  primitives?: unknown[]
}

export interface ScanDoc {
  meshes: ScanMeshDef[]
  accessors: unknown[]
  bufferViews: unknown[]
}

export function readMesh(
  doc: ScanDoc,
  data: Uint8Array,
  mesh: ScanMeshDef,
): {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  indices: Uint16Array | Uint32Array
}
