import type { ClubGroup, ClubType } from '../types/profile'

export interface ClubDefinition {
  id: ClubType
  order: number
  group: ClubGroup
  labelVi: string
  labelJa: string
  shortLabel: string
  /** Reference spine tilt range at Address (degrees) */
  spineTiltMin: number
  spineTiltMax: number
  /** Shoulder turn adjustment vs 7-Iron baseline (degrees) */
  shoulderTurnOffset: number
}

/**
 * 13 standard golf clubs (excluding Putter) per BRD v1.3 page 4 & 6.
 */
export const CLUBS: ClubDefinition[] = [
  { id: 'driver', order: 1, group: 'wood', labelVi: 'Driver (1W)', labelJa: 'ドライバー (1W)', shortLabel: '1W', spineTiltMin: 22, spineTiltMax: 30, shoulderTurnOffset: 5 },
  { id: 'wood_3', order: 2, group: 'wood', labelVi: '3-Wood (3W)', labelJa: '3番ウッド (3W)', shortLabel: '3W', spineTiltMin: 24, spineTiltMax: 32, shoulderTurnOffset: 3 },
  { id: 'wood_5', order: 3, group: 'wood', labelVi: '5-Wood (5W)', labelJa: '5番ウッド (5W)', shortLabel: '5W', spineTiltMin: 25, spineTiltMax: 33, shoulderTurnOffset: 2 },
  { id: 'hybrid', order: 4, group: 'hybrid', labelVi: 'Hybrid / Utility', labelJa: 'ユーティリティ (UT)', shortLabel: 'UT', spineTiltMin: 26, spineTiltMax: 35, shoulderTurnOffset: 0 },
  { id: 'iron_4', order: 5, group: 'long_iron', labelVi: '4-Iron', labelJa: '4番アイアン', shortLabel: '4I', spineTiltMin: 27, spineTiltMax: 36, shoulderTurnOffset: 0 },
  { id: 'iron_5', order: 6, group: 'long_iron', labelVi: '5-Iron', labelJa: '5番アイアン', shortLabel: '5I', spineTiltMin: 27, spineTiltMax: 36, shoulderTurnOffset: 0 },
  { id: 'iron_6', order: 7, group: 'mid_iron', labelVi: '6-Iron', labelJa: '6番アイアン', shortLabel: '6I', spineTiltMin: 28, spineTiltMax: 37, shoulderTurnOffset: 0 },
  { id: 'iron_7', order: 8, group: 'mid_iron', labelVi: '7-Iron', labelJa: '7番アイアン', shortLabel: '7I', spineTiltMin: 28, spineTiltMax: 38, shoulderTurnOffset: 0 },
  { id: 'iron_8', order: 9, group: 'short_iron', labelVi: '8-Iron', labelJa: '8番アイアン', shortLabel: '8I', spineTiltMin: 30, spineTiltMax: 39, shoulderTurnOffset: -2 },
  { id: 'iron_9', order: 10, group: 'short_iron', labelVi: '9-Iron', labelJa: '9番アイアン', shortLabel: '9I', spineTiltMin: 32, spineTiltMax: 40, shoulderTurnOffset: -4 },
  { id: 'pw', order: 11, group: 'wedge', labelVi: 'Pitching Wedge (PW)', labelJa: 'ピッチングウェッジ (PW)', shortLabel: 'PW', spineTiltMin: 35, spineTiltMax: 42, shoulderTurnOffset: -6 },
  { id: 'sw', order: 12, group: 'wedge', labelVi: 'Sand Wedge (SW)', labelJa: 'サンドウェッジ (SW)', shortLabel: 'SW', spineTiltMin: 35, spineTiltMax: 42, shoulderTurnOffset: -8 },
  { id: 'lw', order: 13, group: 'wedge', labelVi: 'Lob Wedge (LW)', labelJa: 'ロブウェッジ (LW)', shortLabel: 'LW', spineTiltMin: 35, spineTiltMax: 42, shoulderTurnOffset: -10 },
]

export const CLUB_MAP: Record<ClubType, ClubDefinition> = Object.fromEntries(
  CLUBS.map((c) => [c.id, c]),
) as Record<ClubType, ClubDefinition>
