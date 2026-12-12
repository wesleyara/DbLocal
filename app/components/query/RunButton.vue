<script setup lang="ts">
import type { MenuItem } from '~/components/ui/menu'

/**
 * Run as a split button: the main part runs (or cancels while running), the arrow opens the
 * secondary actions the caller passes (Run all, Explain, Format, "Alert before run", ...).
 */
const props = defineProps<{ running?: boolean; loading?: boolean; disabled?: boolean; items: MenuItem[]; kbd?: string }>()
const emit = defineEmits<{ run: []; cancel: [] }>()
const { t } = useI18n()
const menuItems = computed(() => props.items)
</script>

<template>
  <div class="inline-flex items-stretch" data-run-split>
    <UiButton v-if="running" size="sm" variant="danger" data-cancel @click="emit('cancel')">
      <Icon name="lucide:square" class="size-3.5" />{{ t('query.cancel') }}
    </UiButton>
    <UiButton v-else size="sm" variant="primary" class="rounded-r-none" :loading="loading" :disabled="disabled" data-run @click="emit('run')">
      <Icon v-if="!loading" name="lucide:play" class="size-3.5" />{{ t('query.run') }}
      <UiKbd v-if="kbd">{{ kbd }}</UiKbd>
    </UiButton>
    <UiDropdownMenu v-if="!running" :items="menuItems" align="start">
      <button
        type="button"
        class="inline-flex h-6 w-5 items-center justify-center rounded-r-md border-l border-accent-fg/20 bg-accent text-accent-fg hover:brightness-110"
        :aria-label="t('query.moreRun')"
        :title="t('query.moreRun')"
        data-run-menu
      >
        <Icon name="lucide:chevron-down" class="size-3" />
      </button>
    </UiDropdownMenu>
  </div>
</template>
