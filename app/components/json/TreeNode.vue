<script setup lang="ts">
import { copyTextOf, jsonPath, TREE_PAGE, type JsonSegment } from '#shared/json-view'

/**
 * One node of the JSON tree. Containers open down to `openDepth` and list their children in pages
 * of `TREE_PAGE`, so a document with thousands of items stays responsive. Hover shows copy value and
 * copy path (`$.a.b[0]`).
 */
const props = withDefaults(
  defineProps<{ value: unknown; label?: string | number; path?: JsonSegment[]; openDepth?: number }>(),
  { label: undefined, path: () => [], openDepth: 2 },
)
const emit = defineEmits<{ copy: [text: string, what: 'value' | 'path'] }>()
const { t } = useI18n()

const isContainer = (v: unknown): v is Record<string, unknown> | unknown[] => typeof v === 'object' && v !== null
const container = computed(() => isContainer(props.value))
const size = computed(() => {
  const v = props.value
  if (!isContainer(v)) return 0
  return Array.isArray(v) ? v.length : Object.keys(v).length
})
const open = ref(props.path.length < props.openDepth)
const shown = ref(TREE_PAGE)

const entries = computed(() => {
  const v = props.value
  if (!isContainer(v) || !open.value) return []
  if (Array.isArray(v)) return v.slice(0, shown.value).map((item, i) => [i, item] as const)
  return Object.entries(v).slice(0, shown.value)
})
const summary = computed(() => (Array.isArray(props.value) ? `[${size.value}]` : `{${size.value}}`))

const primitiveClass = computed(() => {
  const v = props.value
  if (v === null) return 'italic text-type-null'
  if (typeof v === 'number') return 'text-type-number'
  if (typeof v === 'boolean') return 'text-type-boolean'
  return 'text-type-string'
})
const primitiveText = computed(() => {
  const v = props.value
  if (v === null) return 'null'
  return typeof v === 'string' ? JSON.stringify(v) : String(v)
})

const copyValue = () => emit('copy', copyTextOf(props.value), 'value')
const copyPath = () => emit('copy', jsonPath(props.path), 'path')
</script>

<template>
  <div class="font-data text-xs leading-5" :data-json-node="jsonPath(path)">
    <div class="group/node flex min-w-0 items-center gap-1 rounded-sm pr-1 hover:bg-surface-hover">
      <button
        v-if="container"
        type="button"
        class="inline-flex size-4 shrink-0 items-center justify-center text-fg-muted hover:text-fg"
        :aria-expanded="open"
        :aria-label="open ? t('json.collapse') : t('json.expand')"
        @click="open = !open"
      >
        <Icon :name="open ? 'lucide:chevron-down' : 'lucide:chevron-right'" class="size-3" />
      </button>
      <span v-else class="size-4 shrink-0" />
      <span v-if="label !== undefined" class="shrink-0" :class="typeof label === 'number' ? 'text-fg-subtle' : 'text-accent'">{{ label }}:</span>
      <span v-if="container" class="text-fg-subtle">{{ summary }}</span>
      <span v-else class="min-w-0 truncate" :class="primitiveClass" :title="primitiveText.length > 80 ? primitiveText : undefined">{{ primitiveText }}</span>
      <span class="ml-auto hidden shrink-0 items-center gap-0.5 group-hover/node:flex">
        <button type="button" class="rounded-sm px-1 text-[10px] text-fg-subtle hover:text-accent" data-json-copy-value @click="copyValue">{{ t('json.copyValue') }}</button>
        <button type="button" class="rounded-sm px-1 text-[10px] text-fg-subtle hover:text-accent" data-json-copy-path @click="copyPath">{{ t('json.copyPath') }}</button>
      </span>
    </div>
    <div v-if="container && open" class="ml-2 border-l border-border pl-2">
      <JsonTreeNode
        v-for="[key, item] in entries"
        :key="key"
        :value="item"
        :label="key"
        :path="[...path, key]"
        :open-depth="openDepth"
        @copy="(text, what) => emit('copy', text, what)"
      />
      <button
        v-if="shown < size"
        type="button"
        class="ml-5 text-[11px] text-accent hover:underline"
        data-json-more
        @click="shown += TREE_PAGE"
      >
        {{ t('json.showMore', { shown: Math.min(shown, size), total: size }) }}
      </button>
    </div>
  </div>
</template>
