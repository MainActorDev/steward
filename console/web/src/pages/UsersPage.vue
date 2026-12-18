<script setup lang="ts">
/** Users (sketch variant-a.js:143, admin.js:44-50, :116-134; contract §13): Name ("(you)"), Email, Role, State, Added;
 *  the admin's row menu (a DropdownMenu on "…", plan §10.7 row 36), Add user → invite link, Sign everyone out. Logins
 *  off: no accounts exist. */
import { computed, ref } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Ellipsis, Plus } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ApiProblem, api } from '@/api/client';
import { fetchUsers, keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { Invite, Me, User } from '@/api/types';
import AddUserDialog from '@/components/AddUserDialog.vue';
import ChangeRoleDialog from '@/components/ChangeRoleDialog.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import InviteLinkDialog from '@/components/InviteLinkDialog.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RelTime from '@/components/RelTime.vue';
import ResetHintDialog from '@/components/ResetHintDialog.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import StatusPill from '@/components/StatusPill.vue';

const props = defineProps<{ me: Me }>();
const router = useRouter();
const qc = useQueryClient();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const local = computed(() => !props.me.logins);
const q = useQuery({ queryKey: keys.users, queryFn: fetchUsers, enabled: computed(() => !local.value) });
const users = computed(() => q.data.value?.users ?? []);

type Err = { message: string; fix?: string | null; code: string } | null;
const adding = ref(false);
const invite = ref<{ name: string; inv: Invite; renewed: boolean } | null>(null);
const inviteOpen = ref(false);
const roleFor = ref<User | null>(null); const roleOpen = ref(false);
const resetFor = ref<User | null>(null); const resetOpen = ref(false);
const disableFor = ref<User | null>(null); const disableOpen = ref(false); const disableErr = ref<Err>(null); const busy = ref(false);
const revokeAllOpen = ref(false); const revokeAllErr = ref<Err>(null);
// the row's "…" button: the dialogs its menu opens give focus back to it
const menuButton = ref<HTMLElement | null>(null);
const fromMenu = (u: User): void => { menuButton.value = document.querySelector<HTMLElement>(`[data-action="user-menu"][data-user-id="${CSS.escape(u.id)}"]`); };
const toErr = (e: unknown): Err => (e instanceof ApiProblem ? (e.code === 'LAST_ADMIN' ? { message: 'You are the last enabled admin.', fix: 'Make someone else an admin first.', code: '409 LAST_ADMIN' } : { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` }) : null);

function showInvite(name: string, inv: Invite, renewed: boolean): void { invite.value = { name, inv, renewed }; inviteOpen.value = true; }
async function reinvite(u: User): Promise<void> {
  try {
    const r = await api<{ invite: Invite }>(`/api/users/${encodeURIComponent(u.id)}/invite`, { method: 'POST' });
    showInvite(u.name, r.invite, true);
  } catch (e) { toast(toErr(e)?.message ?? "Couldn't issue a new link"); }
}
async function setDisabled(u: User, disabled: boolean): Promise<void> {
  busy.value = true; disableErr.value = null;
  try {
    await api(`/api/users/${encodeURIComponent(u.id)}`, { method: 'PATCH', body: { disabled } });
    await qc.invalidateQueries({ queryKey: keys.users });
    disableOpen.value = false;
    toast(disabled ? 'User disabled' : 'User enabled');
  } catch (e) {
    if (disabled) disableErr.value = toErr(e); else toast(toErr(e)?.message ?? "Couldn't enable the user");
  } finally { busy.value = false; }
}
async function revokeAll(): Promise<void> {
  busy.value = true; revokeAllErr.value = null;
  try {
    const r = await api<{ deleted: number }>('/api/sessions/revoke-all', { method: 'POST' });
    revokeAllOpen.value = false;
    qc.clear();
    await router.push('/login');
    toast(`Signed out ${r.deleted} ${r.deleted === 1 ? 'session' : 'sessions'}`);
  } catch (e) { revokeAllErr.value = toErr(e); } finally { busy.value = false; }
}
</script>

<template>
  <PageHeader>
    Users
    <template #sub><MemberNote v-if="!isAdmin" /><span v-else class="muted">Admins manage projects, keys and users. Members view everything.</span></template>
    <template v-if="isAdmin && !local" #actions>
      <Button variant="secondary" data-action="revoke-all" @click="revokeAllOpen = true">Sign everyone out</Button>
      <Button data-action="new-user" @click="adding = true"><Plus class="ic" :size="14" aria-hidden="true" />Add user</Button>
    </template>
  </PageHeader>
  <EmptyState v-if="local" title="Logins are off">This Console runs in local mode, so there are no user accounts. Turn logins on (<span class="mono">STEWARD_CONSOLE_LOGINS=on</span>) to invite people.</EmptyState>
  <SkeletonRows v-else-if="q.isPending.value" :rows="6" :cols="6" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <template v-else>
    <Table data-table="users">
      <TableHeader><TableRow>
        <TableHead scope="col">Name</TableHead><TableHead scope="col">Email</TableHead><TableHead scope="col">Role</TableHead><TableHead scope="col">State</TableHead><TableHead scope="col">Added</TableHead>
        <TableHead v-if="isAdmin" scope="col"><span class="sr">Actions</span></TableHead>
      </TableRow></TableHeader>
      <TableBody>
        <TableRow v-for="u in users" :key="u.id" :data-user="u.email">
          <TableCell class="c-name"><span class="trunc" :title="u.name">{{ u.name }}</span><template v-if="u.id === me.user?.id"> <span class="muted small">(you)</span></template></TableCell>
          <TableCell><span class="trunc" :title="u.email">{{ u.email }}</span></TableCell>
          <TableCell>{{ u.role === 'admin' ? 'Admin' : 'Member' }}</TableCell>
          <TableCell><StatusPill v-if="u.disabled" status="disabled" /><StatusPill v-else-if="!u.active" status="invited" label="Invited, not joined" /><StatusPill v-else status="active" /></TableCell>
          <TableCell><RelTime :iso="u.createdAt" /></TableCell>
          <TableCell v-if="isAdmin" class="c-act">
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" :aria-label="`Actions for ${u.name}`" data-action="user-menu" :data-user-id="u.id"><Ellipsis class="ic" :size="16" aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem data-item="role" @select="fromMenu(u); roleFor = u; roleOpen = true">Change role</DropdownMenuItem>
                <DropdownMenuItem v-if="!u.active" data-item="reinvite" @select="reinvite(u)">New invite link</DropdownMenuItem>
                <DropdownMenuItem data-item="reset" @select="fromMenu(u); resetFor = u; resetOpen = true">Reset password</DropdownMenuItem>
                <DropdownMenuItem v-if="u.disabled" data-item="enable" @select="setDisabled(u, false)">Enable user</DropdownMenuItem>
                <DropdownMenuItem v-else class="t-danger" data-item="disable" @select="fromMenu(u); disableFor = u; disableErr = null; disableOpen = true">Disable user</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
    <p v-if="users.length === 1" class="muted small foot-note">You are the only user. Add people with “Add user”; each gets an invite link to pass on.</p>
  </template>
  <template v-if="isAdmin && !local">
    <AddUserDialog v-model:open="adding" @created="(name, inv) => showInvite(name, inv, false)" />
    <InviteLinkDialog v-if="invite" v-model:open="inviteOpen" :name="invite.name" :url="invite.inv.url" :expires-at="invite.inv.expiresAt" :renewed="invite.renewed" />
    <ChangeRoleDialog v-if="roleFor" v-model:open="roleOpen" :user="roleFor" :return-focus="menuButton" />
    <ResetHintDialog v-if="resetFor" v-model:open="resetOpen" :email="resetFor.email" :return-focus="menuButton" />
    <ConfirmDialog v-if="disableFor" v-model:open="disableOpen" :return-focus="menuButton" title="Disable user?" confirm-label="Disable user" :busy="busy" :error="disableErr" @confirm="setDisabled(disableFor!, true)">
      <p><strong>{{ disableFor.name }}</strong> is signed out everywhere and can't sign in until enabled again. Their name stays in the audit log.</p>
    </ConfirmDialog>
    <ConfirmDialog v-model:open="revokeAllOpen" title="Sign everyone out?" confirm-label="Sign everyone out" :busy="busy" :error="revokeAllErr" @confirm="revokeAll">
      <p>Every session ends, yours included. People sign in again with their passwords.</p>
    </ConfirmDialog>
  </template>
</template>
