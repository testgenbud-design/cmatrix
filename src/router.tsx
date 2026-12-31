import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Route } from './components/Nav';

export interface RouterState {
  route: Route;
  params: URLSearchParams;
  navigate: (route: Route, params?: Record<string, string | number | null | undefined>, replace?: boolean) => void;
  setParam: (key: string, value: string | number | null | undefined, replace?: boolean) => void;
  href: (route: Route, params?: Record<string, string | number | null | undefined>) => string;
}

const ROUTE_PATHS: Record<string, Route> = {
  '/overview': 'overview',
  '/': 'overview',
  '/bank': 'bank',
  '/blueprints': 'blueprints',
  '/gaps': 'gaps',
  '/approvals': 'approvals',
  '/chapters': 'chapters',
  '/chapter': 'chapter',
  '/gapreport': 'gapreport',
  '/eligibility': 'eligibility',
  '/reports': 'reports',
  '/targets': 'targets',
  '/settings': 'settings',
  '/chapter-explorer': 'chapter-explorer',
  '/quality': 'quality',
  '/intersections': 'intersections',
  '/diagnostics': 'diagnostics',
  '/question-explorer': 'question-explorer',
  '/subtopics': 'subtopics',
  '/subtopic': 'subtopic',
  '/gap-workbench': 'gap-workbench',
  '/gaps-database': 'gaps-database',
  '/coverage-policy': 'coverage-policy',
  '/gaps-inventory': 'gaps-inventory',
};

function parse(): { route: Route; params: URLSearchParams } {
  const raw = window.location.hash.replace(/^#/, '') || '/overview';
  const [path, query] = raw.split('?');
  const route = ROUTE_PATHS[path] ?? 'overview';
  return { route, params: new URLSearchParams(query ?? '') };
}

export function buildHash(route: Route, params?: Record<string, string | number | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v == null || v === '') continue;
    qs.set(k, String(v));
  }
  const q = qs.toString();
  return `#/${route}${q ? `?${q}` : ''}`;
}

/**
 * Hash routing: keeps deep links sharable without a server rewrite, and every
 * filter that matters lives in the URL so a dataset manager can send a
 * colleague the exact gap list they are looking at.
 */
export function useRouter(): RouterState {
  const [state, setState] = useState(parse);

  useEffect(() => {
    const onHash = () => setState(parse());
    window.addEventListener('hashchange', onHash);
    if (!window.location.hash) window.location.replace('#/overview');
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((route: Route, params?: Record<string, string | number | null | undefined>, replace = false) => {
    const hash = buildHash(route, params);
    if (replace) window.location.replace(hash);
    else window.location.hash = hash;
  }, []);

  const setParam = useCallback(
    (key: string, value: string | number | null | undefined, replace = false) => {
      const { route, params } = parse();
      if (value == null || value === '') params.delete(key);
      else params.set(key, String(value));
      const hash = buildHash(route, Object.fromEntries(params.entries()));
      if (replace) window.location.replace(hash);
      else window.location.hash = hash;
    },
    [],
  );

  const href = useCallback(
    (route: Route, params?: Record<string, string | number | null | undefined>) => buildHash(route, params),
    [],
  );

  return useMemo(() => ({ route: state.route, params: state.params, navigate, setParam, href }), [state, navigate, setParam, href]);
}
