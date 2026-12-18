<script setup lang="ts">
// Probe page: every overlay/primitive the picked sketch A uses, from stock shadcn-vue 2.9.0 components over reka-ui.
import { h, ref } from 'vue';
import { useTable, FlexRender, tableFeatures, rowExpandingFeature, createExpandedRowModel, type ColumnDef } from '@tanstack/vue-table';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Toaster } from '@/components/ui/sonner';

interface Span { id: string; name: string; subRows?: Span[] }
const data = ref<Span[]>([{ id: 'r1', name: 'agent.run', subRows: [{ id: 'm1', name: 'model.call' }, { id: 't1', name: 'tool.call' }] }]);
const features = tableFeatures({ rowExpandingFeature, expandedRowModel: createExpandedRowModel() });
const columns: ColumnDef<typeof features, Span>[] = [
  { accessorKey: 'name', header: 'Span', cell: ({ row }) => h('span', { style: { paddingLeft: `${row.depth * 16}px` } }, row.original.name) },
  { accessorKey: 'id', header: 'Id' },
];
const table = useTable({ features, columns, data, getSubRows: (r: Span) => r.subRows, initialState: { expanded: true } });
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
        <Table>
          <TableHeader><TableRow v-for="hg in table.getHeaderGroups()" :key="hg.id"><TableHead v-for="hd in hg.headers" :key="hd.id"><FlexRender :render="hd.column.columnDef.header" :props="hd.getContext()" /></TableHead></TableRow></TableHeader>
          <TableBody><TableRow v-for="row in table.getRowModel().rows" :key="row.id"><TableCell v-for="cell in row.getAllCells()" :key="cell.id"><FlexRender :render="cell.column.columnDef.cell" :props="cell.getContext()" /></TableCell></TableRow></TableBody>
        </Table>
      </main>
    </SidebarProvider>
    <Toaster />
  </TooltipProvider>
</template>
