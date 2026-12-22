// Read the indexed, uncompressed Poly Haven meshes bundled with the scene.
export function readMesh(doc,data,mesh){
  function attribute(id){
    const a=doc.accessors[id],view=doc.bufferViews[a.bufferView]
    const Type={5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType]
    const n={VEC3:3,VEC2:2,SCALAR:1}[a.type]
    return new Type(data.buffer,data.byteOffset+(view.byteOffset||0)+(a.byteOffset||0),a.count*n)
  }
  const {attributes,indices}=mesh.primitives[0]
  return {positions:attribute(attributes.POSITION),normals:attribute(attributes.NORMAL),
    uvs:attribute(attributes.TEXCOORD_0),indices:attribute(indices)}
}
