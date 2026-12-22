import type * as THREE from 'three'

export interface Gait {
  /** Metres per full cycle; see `strideLength`. */
  stride?: number
  /** 0..1, how deep the snow is. */
  wade?: number
  /** 0..1, leaning into a gust. */
  wind?: number
  /** -1..1, which way she is turning. */
  turn?: number
}
export interface Figure {
  root: THREE.Group
  head: THREE.Group
  /** Both ankles in her own space after the last `pose`, left then right. */
  feet: THREE.Vector3[]
  /** Poses her at `time` seconds; `phase` is the gait in radians, `walking` and `run` blend 0..1. */
  pose(time: number, phase: number, walking: number, run: number, ground?: (x: number, z: number) => number, gait?: Gait): void
  /** Blends over the last pose into sitting, on a seat `height` above the floor. */
  sit(amount: number, height: number): void
  /** Puts a mitten (0 left, 1 right) on a point in her own space. */
  reach(hand: 0 | 1, point: THREE.Vector3, amount: number): void
  /** Where a mitten is holding something, in the world. */
  palm(hand: 0 | 1, out: THREE.Vector3): THREE.Vector3
  /** World orientation of a mitten. */
  handQuat(hand: 0 | 1, out: THREE.Quaternion): THREE.Quaternion
}
export function makeGirl(material?: THREE.Material): Figure
export function strideLength(speed: number): number
