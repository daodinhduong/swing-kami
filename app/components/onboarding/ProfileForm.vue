<script setup lang="ts">
import type { InjuryType, PlayerProfileInput } from '../../../shared/types/profile'

const props = defineProps<{
  initialValue?: Partial<PlayerProfileInput> | null
  loading?: boolean
}>()

const emit = defineEmits<{
  submit: [payload: PlayerProfileInput]
}>()

const { locale } = useI18n()

const form = reactive<PlayerProfileInput>({
  gender: props.initialValue?.gender ?? 'male',
  age: props.initialValue?.age ?? 32,
  heightCm: props.initialValue?.heightCm ?? 170,
  weightKg: props.initialValue?.weightKg ?? 68,
  handedness: props.initialValue?.handedness ?? 'right',
  skillLevel: props.initialValue?.skillLevel ?? 'beginner',
  injuries: [...(props.initialValue?.injuries ?? [])],
  preferredLang: (props.initialValue?.preferredLang ?? locale.value) as 'vi' | 'ja',
})

const injuryOptions: InjuryType[] = ['lower_back', 'neck_shoulder', 'knee']

function toggleInjury(injury: InjuryType) {
  const idx = form.injuries.indexOf(injury)
  if (idx >= 0) form.injuries.splice(idx, 1)
  else form.injuries.push(injury)
}

function handleSubmit() {
  emit('submit', { ...form, injuries: [...form.injuries] })
}
</script>

<template>
  <form class="space-y-5" @submit.prevent="handleSubmit">
    <div class="grid grid-cols-2 gap-4">
      <label class="block space-y-1">
        <span class="text-xs font-medium text-slate-300">{{ $t('profile.gender') }}</span>
        <select v-model="form.gender" class="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm">
          <option value="male">{{ $t('profile.genderMale') }}</option>
          <option value="female">{{ $t('profile.genderFemale') }}</option>
          <option value="other">{{ $t('profile.genderOther') }}</option>
        </select>
      </label>

      <label class="block space-y-1">
        <span class="text-xs font-medium text-slate-300">{{ $t('profile.age') }}</span>
        <input v-model.number="form.age" type="number" min="8" max="100" required class="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm">
      </label>

      <label class="block space-y-1">
        <span class="text-xs font-medium text-slate-300">{{ $t('profile.heightCm') }}</span>
        <input v-model.number="form.heightCm" type="number" min="100" max="230" required class="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm">
      </label>

      <label class="block space-y-1">
        <span class="text-xs font-medium text-slate-300">{{ $t('profile.weightKg') }}</span>
        <input v-model.number="form.weightKg" type="number" min="30" max="200" required class="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm">
      </label>

      <label class="block space-y-1">
        <span class="text-xs font-medium text-slate-300">{{ $t('profile.handedness') }}</span>
        <select v-model="form.handedness" class="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm">
          <option value="right">{{ $t('profile.rightHanded') }}</option>
          <option value="left">{{ $t('profile.leftHanded') }}</option>
        </select>
      </label>

      <label class="block space-y-1">
        <span class="text-xs font-medium text-slate-300">{{ $t('profile.skillLevel') }}</span>
        <select v-model="form.skillLevel" class="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm">
          <option value="beginner">{{ $t('profile.beginner') }}</option>
          <option value="intermediate">{{ $t('profile.intermediate') }}</option>
          <option value="advanced">{{ $t('profile.advanced') }}</option>
        </select>
      </label>
    </div>

    <div class="space-y-2">
      <span class="text-xs font-medium text-slate-300">{{ $t('profile.injuries') }}</span>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="item in injuryOptions"
          :key="item"
          type="button"
          class="px-3 py-1.5 rounded-full text-xs font-medium border transition"
          :class="form.injuries.includes(item)
            ? 'bg-amber-500/20 border-amber-400 text-amber-200'
            : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'"
          @click="toggleInjury(item)"
        >
          {{ $t(`profile.injury_${item}`) }}
        </button>
      </div>
    </div>

    <button
      type="submit"
      :disabled="loading"
      class="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 font-semibold text-white transition"
    >
      {{ loading ? $t('common.saving') : $t('profile.saveContinue') }}
    </button>
  </form>
</template>
