/** G3 (phase-3 plan §10.8, D3): each composite mounted in each of its states with @vue/test-utils. */
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { ApiProblem } from '@/api/client';
import CostCell from './CostCell.vue';
import EmptyState from './EmptyState.vue';
import FormAlert from './FormAlert.vue';
import IdCell from './IdCell.vue';
import MemberNote from './MemberNote.vue';
import PageHeader from './PageHeader.vue';
import ProblemBlock from './ProblemBlock.vue';
import RelTime from './RelTime.vue';
import SkeletonRows from './SkeletonRows.vue';
import StatusPill from './StatusPill.vue';
import { STATUS } from './status';

describe('StatusPill: icon + word + tone for every status', () => {
  for (const [status, [tone, , word]] of Object.entries(STATUS)) {
    it(status, () => {
      const w = mount(StatusPill, { props: { status } });
      expect(w.classes()).toContain('pill');
      expect(w.classes()).toContain(`pill-${tone}`);
      expect(w.find('svg').exists()).toBe(true);
      expect(w.text()).toBe(word);
    });
  }
  it('an unknown status shows raw, neutral; a label overrides the word', () => {
    expect(mount(StatusPill, { props: { status: 'weird' } }).classes()).toContain('pill-neutral');
    expect(mount(StatusPill, { props: { status: 'weird' } }).text()).toBe('weird');
    expect(mount(StatusPill, { props: { status: 'invited', label: 'Invited, not joined' } }).text()).toBe('Invited, not joined');
  });
});

describe('CostCell', () => {
  it('priced', () => expect(mount(CostCell, { props: { cost: 0.0412 } }).text()).toBe('$0.0412'));
  it('unpriced (never $0.00)', () => {
    const w = mount(CostCell, { props: { cost: null, unpricedCalls: 3 } });
    expect(w.text()).toBe('unpriced');
    expect(w.find('.unpriced').exists()).toBe(true);
  });
  it('partly unpriced', () => {
    const w = mount(CostCell, { props: { cost: 1.5, unpricedCalls: 2 } });
    expect(w.text()).toBe('$1.50 + 2 unpriced');
    expect(w.find('.unpriced-plus').attributes('title')).toBe('2 model call(s) without a price are not included');
  });
  it('compact (runs table, D33; trace): a muted "+N", the full count in its title and for screen readers', () => {
    const w = mount(CostCell, { props: { cost: 1.5, unpricedCalls: 2, compact: true } });
    const plus = w.find('.unpriced-plus');
    expect(plus.find('[aria-hidden="true"]').text()).toBe('+2');
    expect(plus.find('.sr-only').text()).toBe('+ 2 unpriced calls');
    expect(plus.attributes('title')).toBe('2 unpriced calls: model calls without a price, not included in the cost');
    expect(w.text()).toBe('$1.50+2+ 2 unpriced calls'); // the gap before "+2" is a margin, the words are sr-only
  });
});

describe('ProblemBlock', () => {
  it('with Retry-After: title, detail, fix, status code, request id, seconds, Retry', async () => {
    let n = 0;
    const w = mount(ProblemBlock, { props: { error: new ApiProblem({ status: 503, code: 'DB_BUSY', detail: 'the database is busy; retry shortly', requestId: 'req-8c1d07', retryAfter: 2 }), retry: () => { n++; } } });
    expect(w.attributes('role')).toBe('alert');
    const t = w.text();
    for (const s of ["Couldn't load this page", 'the database is busy; retry shortly', 'The Console retries by itself.', '503 DB_BUSY', 'request req-8c1d07', 'Retry after 2 s']) expect(t).toContain(s);
    await w.find('button').trigger('click');
    expect(n).toBe(1);
  });
  it('without Retry-After and without retry', () => {
    const w = mount(ProblemBlock, { props: { error: new ApiProblem({ status: 403, code: 'FORBIDDEN', detail: 'admins only', requestId: 'r1' }) } });
    expect(w.text()).toContain("Your role can't do this");
    expect(w.text()).not.toContain('Retry after');
    expect(w.find('button').exists()).toBe(false);
  });
  it('a network failure', () => expect(mount(ProblemBlock, { props: { error: new TypeError('fetch failed') } }).text()).toContain("Couldn't reach the Console"));
});

describe('the other composites', () => {
  it('EmptyState: title, body, actions; left variant', () => {
    const w = mount(EmptyState, { props: { title: 'No projects yet', left: true }, slots: { default: 'An admin creates projects.', actions: '<button>Go</button>' } });
    expect(w.classes()).toEqual(expect.arrayContaining(['empty', 'empty-left']));
    expect(w.text()).toContain('An admin creates projects.');
    expect(w.find('button').exists()).toBe(true);
  });
  it('MemberNote: the sketch line with the lock icon', () => {
    const w = mount(MemberNote);
    expect(w.text()).toBe('Members can view this page. An admin makes changes.');
    expect(w.find('svg').exists()).toBe(true);
  });
  it('FormAlert: message, fix, code', () => {
    const w = mount(FormAlert, { props: { message: 'Wrong email or password.', code: '401 UNAUTHENTICATED' } });
    expect(w.attributes('role')).toBe('alert');
    expect(w.text()).toBe('Wrong email or password.401 UNAUTHENTICATED');
    expect(mount(FormAlert, { props: { message: 'm', fix: 'f', code: 'c' } }).findAll('p').length).toBe(2);
  });
  it('IdCell: middle truncation with the full id in the title; copy button on request', () => {
    const w = mount(IdCell, { props: { id: '7c1e5b2a90d4a9f2', copy: true, copyLabel: 'Copy run id' } });
    expect(w.find('.mono').text()).toBe('7c1e…a9f2');
    expect(w.find('.mono').attributes('title')).toBe('7c1e5b2a90d4a9f2');
    expect(w.find('button').attributes('aria-label')).toBe('Copy run id');
    expect(mount(IdCell, { props: { id: 'abc' } }).find('button').exists()).toBe(false);
  });
  it('RelTime: relative text, absolute title; empty word', () => {
    const iso = new Date(Date.now() - 3 * 60_000).toISOString();
    const w = mount(RelTime, { props: { iso } });
    expect(w.text()).toBe('3 min ago');
    expect(w.attributes('datetime')).toBe(iso);
    expect(mount(RelTime, { props: { iso: null, empty: 'never' } }).text()).toBe('never');
  });
  it('PageHeader: crumbs, title, sub, actions', () => {
    const w = mount(PageHeader, { slots: { default: 'Users', sub: 'sub', actions: '<button>Add user</button>', crumbs: '<a>Projects</a>' } });
    expect(w.find('h1').text()).toBe('Users');
    expect(w.find('nav[aria-label="Breadcrumb"]').exists()).toBe(true);
    expect(w.find('.a-head-act button').text()).toBe('Add user');
  });
  it('SkeletonRows: rows × cols, busy', () => {
    const w = mount(SkeletonRows, { props: { rows: 6, cols: 6 } });
    expect(w.findAll('tr').length).toBe(6);
    expect(w.findAll('td').length).toBe(36);
    expect(w.find('table').attributes('aria-busy')).toBe('true');
  });
});
