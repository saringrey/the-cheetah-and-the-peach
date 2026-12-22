import type * as THREE from 'three'

export function V(x?: number, y?: number, z?: number): THREE.Vector3
export function rand(a?: number, b?: number): number

export class Geometry {
  xyz: number[]
  uv: number[]
  idx: number[]
  distant?: Geometry
  point(p: THREE.Vector3, u: number, v: number): void
  quad(a: number, b: number, c: number, d: number): void
  finish(): THREE.BufferGeometry
  limb(points: THREE.Vector3[], radii: number[], sides: number, repeat: number, offset?: number): void
}

export function spruce(young: boolean, dead: boolean): [THREE.BufferGeometry, THREE.BufferGeometry | null]
export function tuft(): THREE.BufferGeometry
