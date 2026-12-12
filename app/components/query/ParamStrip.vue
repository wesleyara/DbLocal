<script setup lang="ts">
import { inferParamType, type ParamField, type ParamType } from '#shared/sql-params'

/**
 * The compact strip of `:name` fields under a SQL editor: one inline field per parameter and a
 * small type selector. Shown by the parent only when the SQL has parameters.
 */
const props = defineProps<{ names: string[] }>()
const fields = defineModel<Record<string, ParamField>>({ required: true })
const emit = defineEmits<{ run: [] }>()
const { t } = useI18n()

const TYPES: ParamType[] = ['text', 'number', 'date', 'boolean', 'null']

/** The field of a name; a name never edited gets its type guessed from the name. */
function field(name: string): ParamField {
  return fields.value[name] ?? { type: inferParamType(name), raw: '' }
}
function update(name: string, patch: Partial<ParamField>): void {
  fields.value = { ...fields.value, [name]: { ...field(name), ...patch } }
}

const inputs = new Map<string, HTMLElement>()
function bind(name: string, el: unknown): void {
  if (el instanceof HTMLElement) inputs.set(name, el)
  else inputs.delete(name)
}

/** Puts the cursor in a parameter's field and marks it as missing. */
function focus(name: string): void {
  const el = inputs.get(name)
  el?.focus()
  el?.setAttribute('aria-invalid', 'true')
}
defineExpose({ focus })

const typeLabel = (type: ParamType) => t(`query.params.types.${type}`)
/** Switching between free-text types keeps what was typed; to or from boolean it starts over. */
function setType(name: string, type: ParamType): void {
  const before = field(name)
  const keep = before.type !== 'boolean' && type !== 'boolean'
  update(name, { type, raw: keep ? before.raw : '' })
}
const placeholder = (type: ParamType) => (type === 'date' ? 'YYYY-MM-DD' : type === 'number' ? '0' : '')
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-bg-subtle px-3 py-1" data-param-strip>
    <span class="flex items-center gap-1 text-xs text-fg-muted">
      {{ t('query.params.title') }}<HelpHint id="sql.params" />
    </span>
    <div v-for="name in props.names" :key="name" class="flex items-center gap-1" :data-param="name">
      <label :for="`param-${name}`" class="font-data text-xs text-fg">:{{ name }}</label>
      <select
        v-if="field(name).type === 'boolean'"
        :id="`param-${name}`"
        :ref="(el) => bind(name, el)"
        :value="field(name).raw"
        class="ui-field font-data h-6 rounded-sm border border-border bg-bg px-1 text-xs text-fg aria-invalid:border-danger"
        data-param-value
        @change="(e) => { (e.target as HTMLElement).removeAttribute('aria-invalid'); update(name, { raw: (e.target as HTMLSelectElement).value }) }"
      >
        <option value="" disabled>—</option>
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
      <span v-else-if="field(name).type === 'null'" class="font-data inline-flex h-6 items-center px-1 text-xs text-fg-subtle" data-param-value>NULL</span>
      <input
        v-else
        :id="`param-${name}`"
        :ref="(el) => bind(name, el)"
        :value="field(name).raw"
        type="text"
        :placeholder="placeholder(field(name).type)"
        :inputmode="field(name).type === 'number' ? 'decimal' : undefined"
        class="ui-field font-data h-6 w-32 rounded-sm border border-border bg-bg px-1.5 text-xs text-fg placeholder:text-fg-subtle aria-invalid:border-danger"
        autocomplete="off"
        spellcheck="false"
        data-param-value
        @input="(e) => { (e.target as HTMLElement).removeAttribute('aria-invalid'); update(name, { raw: (e.target as HTMLInputElement).value }) }"
        @keydown.enter.exact.prevent="emit('run')"
        @keydown.meta.enter.prevent="emit('run')"
        @keydown.ctrl.enter.prevent="emit('run')"
      >
      <select
        :value="field(name).type"
        :aria-label="t('query.params.type', { name })"
        class="h-6 rounded-sm bg-transparent px-0.5 text-[11px] text-fg-muted hover:text-fg focus:text-fg"
        data-param-type
        @change="(e) => setType(name, (e.target as HTMLSelectElement).value as ParamType)"
      >
        <option v-for="ty in TYPES" :key="ty" :value="ty">{{ typeLabel(ty) }}</option>
      </select>
    </div>
  </div>
</template>
