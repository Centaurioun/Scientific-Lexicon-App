import { describe, expect, it, vi } from 'vitest';
import { routeMatchesHub } from '@/components/AppHeader';
import { ALLOWED_WORKSPACE_ROUTES } from '@/features/global-search/global-search-types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/library',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

describe('UXP-01 independent workspace navigation', () => {
  it('uses an exact active destination for every allowlisted route', () => {
    for (const active of ALLOWED_WORKSPACE_ROUTES) {
      const selected = ALLOWED_WORKSPACE_ROUTES.filter(route =>
        routeMatchesHub(route, active));
      expect(selected, 'active destination: ' + active).toEqual([active]);
    }
  });
  it('does not mark a parent workspace selected on its former nested route', () => {
    expect(routeMatchesHub('/library', '/enrichment')).toBe(false);
    expect(routeMatchesHub('/extraction', '/turkish')).toBe(false);
    expect(routeMatchesHub('/writing-qa', '/phrasebank')).toBe(false);
  });
});
