<script setup lang="ts">
import {
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from 'reka-ui'
import { MENU_CONTENT, MENU_ITEM, type MenuItem } from './menu'

defineProps<{ items: MenuItem[] }>()
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger as-child><slot /></ContextMenuTrigger>
    <ContextMenuPortal v-if="items.length">
      <ContextMenuContent
        :class="MENU_CONTENT"
        class="max-h-[min(24rem,var(--reka-context-menu-content-available-height))] max-w-[min(20rem,var(--reka-context-menu-content-available-width))]"
      >
        <template v-for="(item, i) in items" :key="i">
          <ContextMenuSeparator v-if="item.separator" class="my-1 h-px bg-border" />
          <ContextMenuSub v-else-if="item.children">
            <ContextMenuSubTrigger :class="MENU_ITEM" class="text-fg" :disabled="item.disabled" :data-menu-item="item.testId">
              <UiMenuItemBody :item="item" sub />
            </ContextMenuSubTrigger>
            <ContextMenuPortal>
              <ContextMenuSubContent :side-offset="4" :class="MENU_CONTENT" class="max-w-80">
                <template v-for="(child, j) in item.children" :key="j">
                  <ContextMenuSeparator v-if="child.separator" class="my-1 h-px bg-border" />
                  <ContextMenuItem
                    v-else
                    :class="[MENU_ITEM, child.danger ? 'text-danger' : 'text-fg']"
                    :disabled="child.disabled"
                    :data-menu-item="child.testId"
                    @select="child.onSelect?.()"
                  >
                    <UiMenuItemBody :item="child" />
                  </ContextMenuItem>
                </template>
              </ContextMenuSubContent>
            </ContextMenuPortal>
          </ContextMenuSub>
          <ContextMenuCheckboxItem
            v-else-if="item.checked !== undefined"
            :model-value="item.checked"
            :class="MENU_ITEM"
            class="text-fg"
            :disabled="item.disabled"
            :data-menu-item="item.testId"
            @select="item.onSelect?.()"
          >
            <UiMenuItemBody :item="item" />
          </ContextMenuCheckboxItem>
          <ContextMenuItem
            v-else
            :class="[MENU_ITEM, item.danger ? 'text-danger' : 'text-fg']"
            :disabled="item.disabled"
            :data-menu-item="item.testId"
            @select="item.onSelect?.()"
          >
            <UiMenuItemBody :item="item" />
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
