/** The current-project rule (sketch variant-a.js:39-53): the page's project, else the remembered one, else the first. */
import { describe, expect, it } from 'vitest';
import { pickCurrent, routeProjectId } from './currentProject';

const list = [{ id: 'code-review' }, { id: 'docs-search' }, { id: 'support-bot' }];

describe('pickCurrent', () => {
  it("the route's project wins over the remembered one", () => {
    expect(pickCurrent(list, 'support-bot', 'code-review')?.id).toBe('support-bot');
  });
  it('no project in the route: the remembered one, else the first', () => {
    expect(pickCurrent(list, null, 'docs-search')?.id).toBe('docs-search');
    expect(pickCurrent(list, null, null)?.id).toBe('code-review');
    expect(pickCurrent(list, null, 'gone')?.id).toBe('code-review');
  });
  it("a route project that does not exist (404 page) falls back", () => {
    expect(pickCurrent(list, 'nope', 'docs-search')?.id).toBe('docs-search');
  });
  it('no projects: null', () => {
    expect(pickCurrent([], 'support-bot', 'support-bot')).toBeNull();
  });
});

describe('routeProjectId', () => {
  it('the admin project page and the /p/:projectId pages name a project; other pages do not', () => {
    expect(routeProjectId({ name: 'project', params: { id: 'support-bot' } })).toBe('support-bot');
    expect(routeProjectId({ name: 'runs', params: { projectId: 'docs-search' } })).toBe('docs-search');
    expect(routeProjectId({ name: 'users', params: {} })).toBeNull();
    expect(routeProjectId({ name: 'not-found', params: { id: 'x' } })).toBeNull();
  });
});
