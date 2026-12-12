<script setup lang="ts">
import type * as Monaco from 'monaco-editor'
import { followTheme, loadMonaco, monacoTheme } from '~/components/query/monaco'

/** Monaco on a JSON document: folding, bracket matching, validation squiggles, format. */
const model = defineModel<string>({ required: true })
const props = defineProps<{ readOnly?: boolean; label?: string }>()
const emit = defineEmits<{ submit: [] }>()

const host = ref<HTMLElement | null>(null)
const ready = ref(false)
let monaco: typeof Monaco | null = null
let editor: Monaco.editor.IStandaloneCodeEditor | null = null
let stopTheme: (() => void) | null = null
let applying = false

async function setup(): Promise<void> {
  const api = await loadMonaco()
  if (!host.value) return
  monaco = api
  editor = monaco.editor.create(host.value, {
    value: model.value,
    language: 'json',
    theme: monacoTheme(monaco),
    fontFamily: "'JetBrains Mono', ui-monospace, monospace",
    fontSize: 13,
    minimap: { enabled: false },
    automaticLayout: true,
    scrollBeyondLastLine: false,
    lineNumbersMinChars: 3,
    tabSize: 2,
    padding: { top: 8 },
    folding: true,
    showFoldingControls: 'always',
    wordWrap: 'off',
    readOnly: props.readOnly,
    domReadOnly: props.readOnly,
    ariaLabel: props.label,
  })
  const { KeyMod, KeyCode } = monaco
  editor.addCommand(KeyMod.Shift | KeyMod.Alt | KeyCode.KeyF, () => format())
  editor.addCommand(KeyMod.CtrlCmd | KeyCode.Enter, () => emit('submit'))
  editor.onDidChangeModelContent(() => {
    if (applying) return
    model.value = editor!.getValue()
  })
  stopTheme = followTheme(monaco)
  ready.value = true
  if (!props.readOnly) editor.focus()
}

/** Pretty-prints the document with two spaces; invalid JSON stays as typed. */
function format(): void {
  if (!editor) return
  try {
    const out = JSON.stringify(JSON.parse(editor.getValue()), null, 2)
    if (props.readOnly) {
      applying = true
      editor.setValue(out)
      applying = false
      model.value = out
    } else {
      editor.executeEdits('format', [{ range: editor.getModel()!.getFullModelRange(), text: out }])
    }
  } catch {
    // unparsable text stays as typed
  }
}

/** Puts the cursor at a 1-based line / column (an error position) and shows it. */
function reveal(line: number, column: number): void {
  if (!editor) return
  editor.setPosition({ lineNumber: line, column })
  editor.revealPositionInCenter({ lineNumber: line, column })
  editor.focus()
}

watch(model, (value) => {
  if (!editor || editor.getValue() === value) return
  applying = true
  editor.setValue(value)
  applying = false
})
watch(
  () => props.readOnly,
  (value) => editor?.updateOptions({ readOnly: value, domReadOnly: value }),
)

defineExpose({ format, reveal, focus: () => editor?.focus() })

onMounted(() => void setup())
onBeforeUnmount(() => {
  stopTheme?.()
  editor?.getModel()?.dispose()
  editor?.dispose()
})
</script>

<template>
  <div class="relative h-full min-h-40 w-full overflow-hidden rounded-md border border-border">
    <div ref="host" class="absolute inset-0" data-json-editor />
    <div v-if="!ready" class="absolute inset-0 flex items-center justify-center bg-bg">
      <UiSpinner class="size-4" />
    </div>
  </div>
</template>
