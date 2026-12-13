<script setup lang="ts">
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from 'reka-ui'
import { MENU_CONTENT, MENU_ITEM, type MenuItem } from './menu'

export type { MenuItem } from './menu'

withDefaults(defineProps<{ items: MenuItem[]; align?: 'start' | 'center' | 'end' }>(), { align: 'end' })
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child><slot /></DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        :side-offset="4"
        :align="align"
        :class="MENU_CONTENT"
        class="max-h-[min(24rem,var(--reka-dropdown-menu-content-available-height))] max-w-[min(20rem,var(--reka-dropdown-menu-content-available-width))]"
      >
        <template v-for="(item, i) in items" :key="i">
          <DropdownMenuSeparator v-if="item.separator" class="my-1 h-px bg-border" />
          <DropdownMenuSub v-else-if="item.children">
            <DropdownMenuSubTrigger :class="MENU_ITEM" class="text-fg" :disabled="item.disabled" :data-menu-item="item.testId">
              <UiMenuItemBody :item="item" sub />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent :side-offset="4" :class="MENU_CONTENT" class="max-w-80">
                <template v-for="(child, j) in item.children" :key="j">
                  <DropdownMenuSeparator v-if="child.separator" class="my-1 h-px bg-border" />
                  <DropdownMenuItem
                    v-else
                    :class="[MENU_ITEM, child.danger ? 'text-danger' : 'text-fg']"
                    :disabled="child.disabled"
                    :data-menu-item="child.testId"
                    @select="child.onSelect?.()"
                  >
                    <UiMenuItemBody :item="child" />
                  </DropdownMenuItem>
                </template>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuCheckboxItem
            v-else-if="item.checked !== undefined"
            :model-value="item.checked"
            :class="MENU_ITEM"
            class="text-fg"
            :disabled="item.disabled"
            :data-menu-item="item.testId"
            @select="(e: Event) => { e.preventDefault(); item.onSelect?.() }"
          >
            <UiMenuItemBody :item="item" />
          </DropdownMenuCheckboxItem>
          <DropdownMenuItem
            v-else
            :class="[MENU_ITEM, item.danger ? 'text-danger' : 'text-fg']"
            :disabled="item.disabled"
            :data-menu-item="item.testId"
            @select="item.onSelect?.()"
          >
            <UiMenuItemBody :item="item" />
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
