export const ARRIVAL: Record<'pace' | 'hurry' | 'lantern' | 'cabin' | 'door', number>

export interface ArrivalHandlers {
  /** Every frame: seconds on screen, and seconds since she set off (-1 before). */
  onFrame?: (shown: number, walking: number) => void
  onStart?: () => void
  /** A boot lands: which one, and how heavily (0..1). */
  onStep?: (foot: number, weight: number) => void
  onLight?: (which: 'lantern' | 'cabin') => void
  onDoor?: () => void
}
export interface Stage {
  canvas: HTMLCanvasElement
  /** Blows the menu away; resolves once there is nothing to see but snow. */
  gust(): Promise<void>
  /** The walk home, in the player's hands from the first step. */
  arrive(handlers?: ArrivalHandlers): void
  /**
   * Returns true when the picture had to cut, false when it was already there.
   * `wake` lights the cabin up out of the dark.
   */
  menu(options?: { wake?: boolean }): boolean
  idle(): void
}
export function createStage(base: string): Promise<Stage>
