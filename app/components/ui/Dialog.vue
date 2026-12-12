<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui'

const { t } = useI18n()
const open = defineModel<boolean>('open', { default: false })
/**
 * `wide` for tables and lists of records; `medium` for forms whose fields hold long names; `large`
 * for documents (a tall, resizable box); `fullscreen` fills the window.
 */
const props = defineProps<{
  title: string
  description?: string
  closeLabel?: string
  wide?: boolean
  medium?: boolean
  large?: boolean
  fullscreen?: boolean
}>()

const sizeClass = computed(() => {
  if (props.fullscreen) return 'inset-3 flex flex-col'
  if (props.large) return 'left-1/2 top-1/2 flex h-[min(44rem,86vh)] w-[min(72rem,94vw)] min-h-80 min-w-[min(28rem,94vw)] max-w-[98vw] -translate-x-1/2 -translate-y-1/2 resize flex-col'
  const width = props.wide ? 'w-[min(64rem,94vw)]' : props.medium ? 'w-[min(44rem,94vw)]' : 'w-[min(32rem,92vw)]'
  return `left-1/2 top-1/2 max-h-[88vh] -translate-x-1/2 -translate-y-1/2 ${width}`
})

/** An element marked `data-autofocus` takes the focus when the dialog opens, instead of the close button. */
function onOpenAutoFocus(event: Event): void {
  const target = document.querySelector<HTMLElement>('[role="dialog"] [data-autofocus]')
  if (!target) return
  event.preventDefault()
  target.focus()
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-black/50" />
      <DialogContent
        class="fixed z-50 overflow-auto rounded-lg border border-border bg-surface p-4 shadow-pop"
        :class="sizeClass"
        @open-auto-focus="onOpenAutoFocus"
      >
        <div class="mb-3 flex shrink-0 items-start justify-between gap-4">
          <div class="min-w-0">
            <DialogTitle class="text-lg font-semibold text-fg">{{ title }}</DialogTitle>
            <DialogDescription v-if="description" class="mt-1 text-sm text-fg-muted">
              {{ description }}
            </DialogDescription>
          </div>
          <div v-if="$slots.actions" class="ml-auto flex items-center gap-1">
            <slot name="actions" />
          </div>
          <DialogClose as-child>
            <UiIconButton icon="lucide:x" :label="closeLabel ?? t('common.close')" size="sm" />
          </DialogClose>
        </div>
        <slot />
        <div v-if="$slots.footer" class="mt-4 flex shrink-0 justify-end gap-2">
          <slot name="footer" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
