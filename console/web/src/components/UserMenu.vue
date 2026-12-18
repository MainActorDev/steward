<script setup lang="ts">
/** The user menu (sketch variant-a.js:45, :55): avatar initial, name and role; Change password (logins on), Dark /
 *  Light theme, Sign out (logins on); with logins off a note instead of the account items. */
import { computed, ref } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Ellipsis, LogOut } from '@lucide/vue';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { api } from '@/api/client';
import type { Me } from '@/api/types';
import { setTheme, theme } from '@/theme';
import ChangePasswordDialog from './ChangePasswordDialog.vue';

const props = defineProps<{ me: Me }>();
const router = useRouter();
const qc = useQueryClient();
const local = computed(() => !props.me.logins);
const who = computed(() => (local.value ? 'local (logins off)' : props.me.user?.name ?? props.me.actor.label));
const role = computed(() => (props.me.actor.role === 'member' ? 'Member' : 'Admin'));
const pw = ref(false);

async function signOut(): Promise<void> {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* the session may be gone already */ }
  qc.clear();
  await router.push('/login');
  toast('Signed out');
}
</script>

<template>
  <div class="a-foot">
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <button type="button" class="a-user" data-user-menu>
          <span class="avatar" aria-hidden="true">{{ who.charAt(0).toUpperCase() }}</span>
          <span class="a-user-txt"><span class="trunc">{{ who }}</span><span class="muted small">{{ role }}</span></span>
          <Ellipsis class="ic" :size="16" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent class="a-user-pop" side="top" align="start">
        <DropdownMenuItem v-if="!local" data-item="change-password" @select="pw = true">Change password</DropdownMenuItem>
        <p v-else class="muted small menu-note">Logins are off: local mode, admin rights.</p>
        <DropdownMenuItem data-item="theme" @select="setTheme(theme === 'dark' ? 'light' : 'dark')">{{ theme === 'dark' ? 'Light theme' : 'Dark theme' }}</DropdownMenuItem>
        <DropdownMenuItem v-if="!local" data-item="sign-out" @select="signOut"><LogOut class="ic" :size="14" aria-hidden="true" /> Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <ChangePasswordDialog v-model:open="pw" />
  </div>
</template>
