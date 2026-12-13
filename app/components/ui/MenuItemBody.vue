<script setup lang="ts">
import type { MenuItem } from './menu'

defineProps<{ item: MenuItem; sub?: boolean }>()
</script>

<template>
  <template v-if="item.checked !== undefined">
    <Icon v-if="item.checked" name="lucide:check" class="size-4 shrink-0 text-accent" />
    <span v-else class="size-4 shrink-0" />
  </template>
  <Icon v-else-if="item.icon" :name="item.icon" class="size-4 shrink-0" />
  <span class="min-w-0 flex-1 truncate" :title="item.label">{{ item.label }}</span>
  <span v-if="item.kbd" class="font-data ml-4 shrink-0 text-xs text-fg-subtle">{{ item.kbd }}</span>
  <Icon v-if="sub" name="lucide:chevron-right" class="ml-2 size-3.5 shrink-0 text-fg-muted" />
</template>
