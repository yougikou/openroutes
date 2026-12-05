import { RouteIssue } from '../components/apis/GitHubAPI';

export interface RouteCacheState {
  issues: RouteIssue[];
  page: number;
  scrollOffset: number;
  searchQuery: string;
  typeFilter: 'all' | 'hiking' | 'walking' | 'cycling';
}

let cache: RouteCacheState = {
  issues: [],
  page: 1,
  scrollOffset: 0,
  searchQuery: '',
  typeFilter: 'all',
};

const routeDetails = new Map<number, RouteIssue>();

export const getRouteCache = () => cache;

export const cacheRouteDetail = (route: RouteIssue) => {
  routeDetails.set(route.number, route);
};

export const getCachedRouteDetail = (issueNumber: number) => routeDetails.get(issueNumber) ?? null;

export const updateRouteCache = (newState: Partial<RouteCacheState>) => {
  cache = { ...cache, ...newState };
};

export const resetRouteCache = () => {
  cache = {
    issues: [],
    page: 1,
    scrollOffset: 0,
    searchQuery: '',
    typeFilter: 'all',
  };
};
