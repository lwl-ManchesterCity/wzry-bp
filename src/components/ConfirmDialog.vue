<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { AlertTriangle } from 'lucide-vue-next'

defineProps<{
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}>()

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('cancel')
  else if (event.key === 'Enter') emit('confirm')
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="confirm-backdrop" @click.self="emit('cancel')">
    <div class="confirm-dialog" role="alertdialog" aria-modal="true" :aria-label="title">
      <div class="confirm-head">
        <span class="confirm-icon" :class="{ danger }"><AlertTriangle :size="18" /></span>
        <div class="confirm-copy">
          <h3>{{ title }}</h3>
          <p>{{ message }}</p>
        </div>
      </div>
      <div class="confirm-actions">
        <button type="button" class="confirm-cancel" @click="emit('cancel')">{{ cancelLabel || '取消' }}</button>
        <button type="button" class="confirm-ok" :class="{ danger }" @click="emit('confirm')">{{ confirmLabel || '确认' }}</button>
      </div>
    </div>
  </div>
</template>
