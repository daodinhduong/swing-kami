export type Language = 'vi' | 'ja' | 'en'
export type Gender = 'male' | 'female' | 'other'
export type Handedness = 'right' | 'left'
export type SkillLevel = 'beginner' | 'intermediate' | 'advanced'
export type InjuryType = 'lower_back' | 'neck_shoulder' | 'knee'
export type CameraView = 'face_on' | 'dtl'

export type ClubType =
  | 'driver'
  | 'wood_3'
  | 'wood_5'
  | 'hybrid'
  | 'iron_4'
  | 'iron_5'
  | 'iron_6'
  | 'iron_7'
  | 'iron_8'
  | 'iron_9'
  | 'pw'
  | 'sw'
  | 'lw'

export type ClubGroup = 'wood' | 'hybrid' | 'long_iron' | 'mid_iron' | 'short_iron' | 'wedge'

export type GoalOrIssue =
  | 'fix_slice'
  | 'fix_hook'
  | 'increase_distance'
  | 'keep_head_steady'
  | 'general_consistency'

export interface PlayerProfileInput {
  gender: Gender
  age: number
  heightCm: number
  weightKg: number
  handedness: Handedness
  skillLevel: SkillLevel
  injuries: InjuryType[]
  preferredLang: Language
}

export interface PlayerProfileDto extends PlayerProfileInput {
  id: string
  userId?: string | null
  deviceId?: string | null
  createdAt: string
  updatedAt: string
}

export interface SwingContext {
  clubType: ClubType
  cameraView: CameraView
  goalOrIssue?: GoalOrIssue | null
}
