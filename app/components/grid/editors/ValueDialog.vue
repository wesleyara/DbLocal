<script setup lang="ts">
import type { SchemaColumn } from '#shared/types/db'
import { parseInput, toInputText } from '#shared/edit-values'
import { copyTextOf, parseJson } from '#shared/json-view'
import type { MenuItem } from '~/components/ui/menu'

/**
 * Viewer and editor for values that do not fit a cell. JSON and arrays get a large, resizable
 * dialog with a Monaco text tab and a tree tab; long text gets a textarea. With `readonly` there is
 * nothing to apply: the value can be read, formatted and copied. The text is validated as it is
 * typed, so a JSON error shows (with its line) before the user tries to apply.
 */
const props = defineProps<{ column: SchemaColumn | null; value: unknown; readonly?: boolean }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ commit: [value: unknown] }>()
const { t } = useI18n()
const toast = useToast()

const isJson = computed(() => {
  const kind = props.column?.kind
  return kind === 'json' || kind === 'array' || (props.readonly && typeof props.value === 'object' && props.value !== null)
})
const jsonColumn = computed<SchemaColumn | null>(() =>
  props.column && isJson.value && props.column.kind !== 'json' && props.column.kind !== 'array' ? { ...props.column, kind: 'json' } : props.column,
)

const text = ref('')
const tab = ref<'text' | 'tree'>('text')
const fullscreen = ref(false)
const editor = ref<{ format: () => void; reveal: (line: number, column: number) => void } | null>(null)

/** Single-line JSON (as stored in a text column) opens pretty-printed; big documents stay as they are. */
function initialText(): string {
  if (!props.column) return ''
  const raw = toInputText(jsonColumn.value ?? props.column, props.value)
  if (!isJson.value || raw.includes('\n') || raw.length > 2_000_000) return raw
  const parsed = parseJson(raw)
  return parsed.ok ? JSON.stringify(parsed.value, null, 2) : raw
}

watch(
  () => [open.value, props.column?.name, props.value] as const,
  () => {
    if (!open.value || !props.column) return
    text.value = initialText()
    tab.value = 'text'
  },
  { immediate: true },
)

const parsed = computed(() => (jsonColumn.value ? parseInput(jsonColumn.value, text.value) : null))
const error = computed(() => (parsed.value && !parsed.value.ok ? t(`edit.errors.${parsed.value.error}`) : null))
/** Where the JSON breaks, for the "line 3, column 5" link under the editor. */
const errorAt = computed(() => {
  if (!error.value || !isJson.value || text.value.trim() === '') return null
  const result = parseJson(text.value)
  return !result.ok && result.line !== null ? { line: result.line, column: result.column ?? 1 } : null
})
const needsValue = computed(() => !props.readonly && parsed.value?.ok && parsed.value.value === null && props.column && !props.column.nullable)
/** The tree shows the text as it is now; only parsed while the tree tab is on screen. */
const treeValue = computed(() => {
  if (tab.value !== 'tree') return undefined
  const result = parseJson(text.value)
  return result.ok ? { value: result.value } : null
})

async function copy(textToCopy: string, title = t('json.copied')): Promise<void> {
  try {
    await navigator.clipboard.writeText(textToCopy)
    toast.push({ kind: 'success', title })
  } catch {
    toast.push({ kind: 'error', title: t('record.copyFailed') })
  }
}
function minified(): string {
  const result = parseJson(text.value)
  return result.ok ? copyTextOf(result.value, false) : text.value
}

const moreItems = computed<MenuItem[]>(() => [
  ...(isJson.value ? [{ label: t('json.format'), icon: 'lucide:align-left', kbd: 'Shift+Alt+F', testId: 'json-format', onSelect: () => editor.value?.format() }] : []),
  { label: t('json.copy'), icon: 'lucide:copy', testId: 'json-copy', onSelect: () => void copy(text.value) },
  ...(isJson.value ? [{ label: t('json.copyMinified'), icon: 'lucide:copy-minus', testId: 'json-copy-minified', onSelect: () => void copy(minified()) }] : []),
])

function apply(): void {
  if (props.readonly || !parsed.value?.ok || needsValue.value) return
  emit('commit', parsed.value.value)
  open.value = false
}

watch(open, (value) => {
  if (!value) fullscreen.value = false
})
</script>

<template>
  <UiDialog
    v-model:open="open"
    :title="column?.name ?? ''"
    :description="column?.nativeType"
    :large="isJson && !fullscreen"
    :fullscreen="isJson && fullscreen"
  >
    <template v-if="isJson" #actions>
      <div class="mr-1 inline-flex rounded-md border border-border bg-bg-subtle p-0.5 text-xs" role="tablist" :aria-label="t('json.view')">
        <button
          v-for="option in (['text', 'tree'] as const)"
          :key="option"
          type="button"
          role="tab"
          :aria-selected="tab === option"
          class="rounded-sm px-2 py-0.5 text-fg-muted hover:text-fg"
          :class="tab === option && 'bg-surface text-fg shadow-sm'"
          :data-json-tab="option"
          @click="tab = option"
        >
          {{ t(`json.${option}`) }}
        </button>
      </div>
      <UiIconButton
        :icon="fullscreen ? 'lucide:minimize-2' : 'lucide:maximize-2'"
        :label="fullscreen ? t('json.exitFullscreen') : t('json.fullscreen')"
        size="sm"
        data-json-fullscreen
        @click="fullscreen = !fullscreen"
      />
      <UiDropdownMenu :items="moreItems">
        <UiIconButton icon="lucide:ellipsis" :label="t('json.more')" size="sm" data-json-more-menu />
      </UiDropdownMenu>
      <HelpHint id="grid.json" />
    </template>

    <div v-if="isJson" class="flex min-h-0 flex-1 flex-col">
      <ClientOnly>
        <JsonCodeEditor
          v-if="open"
          v-show="tab === 'text'"
          ref="editor"
          v-model="text"
          class="min-h-0 flex-1"
          :read-only="readonly"
          :label="column?.name"
          @submit="apply"
        />
      </ClientOnly>
      <div v-if="tab === 'tree'" class="min-h-0 flex-1 overflow-auto rounded-md border border-border bg-bg-subtle p-2" data-json-tree>
        <JsonTreeNode v-if="treeValue" :value="treeValue.value" @copy="(value, what) => copy(value, what === 'path' ? t('json.pathCopied') : t('json.copied'))" />
        <p v-else class="text-xs text-danger" role="alert">{{ t('json.invalidTree') }}</p>
      </div>
    </div>
    <template v-else>
      <pre
        v-if="readonly"
        class="font-data max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-bg-subtle p-2 text-xs text-fg"
        data-value-text
      >{{ text || t('grid.null') }}</pre>
      <textarea
        v-else
        v-model="text"
        spellcheck="false"
        rows="12"
        :aria-label="column?.name"
        :aria-invalid="error ? 'true' : undefined"
        class="font-data w-full resize-y rounded-md border bg-bg-subtle p-2 text-xs text-fg outline-none focus:border-accent"
        :class="error ? 'border-danger' : 'border-border'"
        data-value-editor
      />
    </template>
    <p v-if="error && !readonly" class="mt-1 shrink-0 text-xs text-danger" role="alert" data-value-error>
      {{ error }}
      <button v-if="errorAt" type="button" class="ml-1 underline" @click="tab = 'text'; editor?.reveal(errorAt.line, errorAt.column)">
        {{ t('json.errorAt', errorAt) }}
      </button>
    </p>
    <p v-else-if="needsValue" class="mt-1 shrink-0 text-xs text-danger" role="alert">{{ t('edit.errors.required') }}</p>
    <template #footer>
      <slot name="extra" />
      <template v-if="readonly">
        <UiButton v-if="!isJson" size="sm" variant="secondary" @click="copy(text)">{{ t('grid.copy') }}</UiButton>
        <UiButton size="sm" variant="secondary" @click="open = false">{{ t('common.close') }}</UiButton>
      </template>
      <template v-else>
        <UiButton size="sm" variant="secondary" @click="open = false">{{ t('common.cancel') }}</UiButton>
        <UiButton size="sm" :disabled="!!error || !!needsValue" data-value-apply @click="apply">{{ t('edit.apply') }}</UiButton>
      </template>
    </template>
  </UiDialog>
</template>
