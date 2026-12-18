<script setup lang="ts">
// Probe page: every overlay/primitive the picked sketch A uses, from stock shadcn-vue 2.9.0 components over reka-ui.
import { computed, ref } from 'vue';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';

interface Span { id: string; name: string; subRows?: Span[] }
const data = ref<Span[]>([{ id: 'r1', name: 'agent.run', subRows: [{ id: 'm1', name: 'model.call' }, { id: 't1', name: 'tool.call' }] }]);
// r3: no table library; the trace tree is a flatten of the expanded rows (sketch blocks.js:121-134)
const expanded = ref(new Set<string>(['r1']));
const rows = computed(() => { const out: { span: Span; depth: number }[] = [];
  const walk = (s: Span, d: number) => { out.push({ span: s, depth: d }); if (s.subRows && expanded.value.has(s.id)) for (const c of s.subRows) walk(c, d + 1); };
  for (const s of data.value) walk(s, 0); return out; });
const toggle = (id: string) => { const n = new Set(expanded.value); if (n.has(id)) n.delete(id); else n.add(id); expanded.value = n; };
const agent = ref<string>('');
</script>

<template>
  <TooltipProvider>
    <SidebarProvider>
      <Sidebar collapsible="offcanvas">
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Monitor</SidebarGroupLabel>
            <SidebarMenu>
              <SidebarMenuItem><SidebarMenuButton as-child><a href="#runs">Runs</a></SidebarMenuButton></SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <main class="p-4 flex flex-col gap-4">
        <SidebarTrigger data-testid="sidebar-trigger" />
        <RouterView />
        <Dialog>
          <DialogTrigger as-child><Button data-testid="dialog-open">Create key</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Create key</DialogTitle><DialogDescription>Label it.</DialogDescription></DialogHeader>
            <DialogFooter><Button>Create key</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><Button variant="ghost" data-testid="menu-open">Actions</Button></DropdownMenuTrigger>
          <DropdownMenuContent><DropdownMenuItem>Change role</DropdownMenuItem><DropdownMenuItem>Disable user</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
        <Popover>
          <PopoverTrigger as-child><Button variant="outline" data-testid="switcher-open">Project</Button></PopoverTrigger>
          <PopoverContent>
            <Command>
              <CommandInput placeholder="Find a project" />
              <CommandList><CommandEmpty>None</CommandEmpty><CommandGroup><CommandItem value="support-bot">support-bot</CommandItem></CommandGroup></CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        <Tooltip>
          <TooltipTrigger as-child><Button variant="ghost" data-testid="tooltip-open">Copy</Button></TooltipTrigger>
          <TooltipContent>Copy run id</TooltipContent>
        </Tooltip>
        <Sheet>
          <SheetTrigger as-child><Button data-testid="sheet-open">Peek</Button></SheetTrigger>
          <SheetContent side="right"><SheetHeader><SheetTitle>Run</SheetTitle><SheetDescription>Summary</SheetDescription></SheetHeader></SheetContent>
        </Sheet>
        <NativeSelect v-model="agent" data-testid="select-open" aria-label="Agent"><NativeSelectOption value="">All agents</NativeSelectOption><NativeSelectOption value="triage">triage</NativeSelectOption></NativeSelect>
        <Button data-testid="toast" @click="toast('Copied')">Toast</Button>
        <div role="treegrid" aria-label="Spans" data-testid="tree">
          <div role="row"><span role="columnheader">Span</span><span role="columnheader">Id</span></div>
          <div v-for="r in rows" :key="r.span.id" role="row" :aria-level="r.depth + 1" :aria-expanded="r.span.subRows ? expanded.has(r.span.id) : undefined" data-testid="tree-row">
            <span role="gridcell"><span :style="{ paddingLeft: `${r.depth * 16}px` }"><button v-if="r.span.subRows" type="button" :aria-label="expanded.has(r.span.id) ? 'Collapse' : 'Expand'" :data-testid="`twisty-${r.span.id}`" @click="toggle(r.span.id)">{{ expanded.has(r.span.id) ? '▾' : '▸' }}</button>{{ r.span.name }}</span></span>
            <span role="gridcell">{{ r.span.id }}</span>
          </div>
        </div>
      </main>
    </SidebarProvider>
    <Toaster />
  </TooltipProvider>
</template>
