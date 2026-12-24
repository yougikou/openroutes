import yaml from 'js-yaml';
import type { FeatureCollection } from 'geojson';
import { deleteData, storeData } from './StorageAPI';

interface IssueAttachment {
  type?: string;
  uri?: string;
}

interface IssueLabel {
  id: number;
  name: string;
  description: string | null;
}

interface IssueUser {
  login: string;
  id: number;
  avatar_url: string;
}

interface IssueReactions {
  total_count: number;
  '+1': number;
  '-1': number;
  laugh: number;
  hooray: number;
  confused: number;
  heart: number;
  rocket: number;
  eyes: number;
}

interface GitHubIssue {
  html_url: string;
  comments: number;
  comments_url: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  id: number;
  number: number;
  state: string;
  title: string;
  body: string;
  user: IssueUser;
  labels: IssueLabel[];
  reactions: IssueReactions;
}

interface RouteMetadata {
  distance_km?: number | string;
  duration_hour?: number | string;
  description?: string;
  coverimg?: string;
  geojson?: string;
}

export interface RouteIssue {
  distance?: number | string;
  duration?: number | string;
  description?: string;
  coverimg: IssueAttachment;
  geojson: IssueAttachment;
  comments_url: string;
  html_url: string;
  id: number;
  number: number;
  title: string;
  user: IssueUser;
  labels: IssueLabel[];
  state: string;
  comments: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  body: string;
  reactions: IssueReactions;
}

export interface RouteDraft {
  name: string;
  type: string;
  difficulty: string;
  date: Date;
  distance_km: number | string | null;
  duration_hour: number | string | null;
  description: string | null;
  coverimg: string | null;
  geojson: string;
  start_point?: number[] | null;
  end_point?: number[] | null;
}

export interface RouteFilters {
  [key: string]: string | number | undefined;
  type?: string;
}

const fallbackRepoInfo = {
  owner: 'yougikou',
  repo: 'openroutes',
};

const getWorkerUrl = (): string => {
  const workerUrl = process.env.EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL?.trim().replace(/\/+$/, '');
  if (!workerUrl) {
    throw new Error('GitHub Auth Worker URL is missing. Set EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL.');
  }
  return workerUrl;
};

const resolveRepoInfo = () => {
  const owner = process.env.EXPO_PUBLIC_GITHUB_OWNER || fallbackRepoInfo.owner;
  const repo = process.env.EXPO_PUBLIC_GITHUB_REPO || fallbackRepoInfo.repo;
  return { owner, repo };
};

const parseAttachFile = (text?: string | null): IssueAttachment => {
  if (!text) {
    return {};
  }

  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/;
  const matches = pattern.exec(text);
  if (matches) {
    return {
      type: matches[1],
      uri: matches[2],
    };
  }
  return {};
};

const parseYaml = <T extends object>(yamlString?: string | null): T => {
  try {
    const parsed = yaml.load(yamlString ?? '');
    return (parsed as T) ?? ({} as T);
  } catch (error) {
    console.error(error);
    return {} as T;
  }
};

export const fetchIssues = async (
  page = 1,
  perPage = 10,
  filters: RouteFilters = {},
  token?: string | null,
  searchQuery?: string,
): Promise<RouteIssue[]> => {
  const { owner, repo } = resolveRepoInfo();

  if (!owner || !repo) {
    console.warn('GitHub repository information is missing in environment variables.');
    return [];
  }

  let url = '';
  const searchParams = new URLSearchParams({
    page: page.toString(),
    per_page: perPage.toString(),
  });

  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && key !== 'labels' && key !== 'type') {
      searchParams.append(key, String(value));
    }
  });

  if (searchQuery && searchQuery.trim().length > 0) {
    const typeLabel = filters.type ? ` label:${filters.type}` : '';
    let q = `repo:${owner}/${repo} is:issue label:route${typeLabel} ${searchQuery}`;
    const stateFilter = filters.state;
    if (stateFilter === 'open') {
      q += ' is:open';
    } else if (stateFilter === 'closed') {
      q += ' is:closed';
    } else if (stateFilter === 'all') {
      // do nothing
    } else {
      // undefined or unknown -> default to open
      q += ' is:open';
    }
    searchParams.append('q', q);
    url = 'https://api.github.com/search/issues?' + searchParams.toString();
  } else {
    searchParams.append('labels', filters.type ? `route,${filters.type}` : 'route');
    url = 'https://api.github.com/repos/' + owner + '/' + repo + '/issues?' + searchParams.toString();
  }

  try {
    const requestIssues = (authToken?: string | null) => {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers.Authorization = 'token ' + authToken;
        headers.Accept = 'application/vnd.github.v3+json';
      }
      return fetch(url, { headers });
    };

    let response = await requestIssues(token);
    // Public route lists should still load when a saved OAuth token is stale or revoked.
    if (response.status === 401 && token) {
      await deleteData('github_access_token');
      response = await requestIssues(null);
    }
    if (!response.ok) {
      throw new Error('GitHub API responded with status ' + response.status);
    }

    let rawData: GitHubIssue[] = [];
    if (searchQuery && searchQuery.trim().length > 0) {
      const searchResult = (await response.json()) as { items: GitHubIssue[] };
      rawData = searchResult.items;
    } else {
      rawData = (await response.json()) as GitHubIssue[];
    }

    return rawData.map((issue) => {
      const bodyObj = parseYaml<RouteMetadata>(issue.body);
      return {
        distance: bodyObj.distance_km,
        duration: bodyObj.duration_hour,
        description: bodyObj.description,
        coverimg: parseAttachFile(bodyObj.coverimg),
        geojson: parseAttachFile(bodyObj.geojson),
        comments_url: issue.comments_url,
        html_url: issue.html_url,
        id: issue.id,
        number: issue.number,
        title: issue.title,
        user: issue.user,
        labels: issue.labels
          .filter((label) => label.name !== 'route')
          .map((label) => ({
            id: label.id,
            name: label.name,
            description: label.description,
          })),
        state: issue.state,
        comments: issue.comments,
        created_at: issue.created_at,
        updated_at: issue.updated_at,
        closed_at: issue.closed_at,
        body: issue.body,
        reactions: issue.reactions,
      };
    });
  } catch (error) {
    console.error('Failed to fetch issues from GitHub:', error);
    throw error;
  }
};

export const fetchIssueById = async (issueNumber: number, token?: string | null): Promise<RouteIssue> => {
  const { owner, repo } = resolveRepoInfo();

  if (!owner || !repo) {
    throw new Error('GitHub repository information is missing in environment variables.');
  }

  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}`;

  try {
    const requestIssue = (authToken?: string | null) => {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers.Authorization = 'token ' + authToken;
        headers.Accept = 'application/vnd.github.v3+json';
      }
      return fetch(url, { headers });
    };

    let response = await requestIssue(token);
    if (response.status === 401 && token) {
      await deleteData('github_access_token');
      response = await requestIssue(null);
    }
    if (!response.ok) {
      throw new Error('GitHub API responded with status ' + response.status);
    }

    const issue = (await response.json()) as GitHubIssue;
    const bodyObj = parseYaml<RouteMetadata>(issue.body);

    return {
      distance: bodyObj.distance_km,
      duration: bodyObj.duration_hour,
      description: bodyObj.description,
      coverimg: parseAttachFile(bodyObj.coverimg),
      geojson: parseAttachFile(bodyObj.geojson),
      comments_url: issue.comments_url,
      html_url: issue.html_url,
      id: issue.id,
      number: issue.number,
      title: issue.title,
      user: issue.user,
      labels: issue.labels
        .filter((label) => label.name !== 'route')
        .map((label) => ({
          id: label.id,
          name: label.name,
          description: label.description,
        })),
      state: issue.state,
      comments: issue.comments,
      created_at: issue.created_at,
      updated_at: issue.updated_at,
      closed_at: issue.closed_at,
      body: issue.body,
      reactions: issue.reactions,
    };
  } catch (error) {
    console.error(`Failed to fetch issue #${issueNumber} from GitHub:`, error);
    throw error;
  }
};

export const createIssue = async (routeData: RouteDraft, token: string): Promise<unknown> => {
  const { owner, repo } = resolveRepoInfo();

  if (!owner || !repo) {
    throw new Error('GitHub repository information is missing in environment variables.');
  }

  if (!token) {
    throw new Error('GitHub token is required to create an issue.');
  }

  const coverImageMarkdown = routeData.coverimg ? '![img](' + routeData.coverimg + ')' : '';
  const geojsonMarkdown = '[file](' + routeData.geojson + ')';

  const year = routeData.date.getFullYear();
  const month = String(routeData.date.getMonth() + 1).padStart(2, '0');
  const day = String(routeData.date.getDate()).padStart(2, '0');

  const issueData = {
    title: year + '-' + month + '-' + day + ' ' + routeData.name,
    body: yaml.dump({
      name: routeData.name,
      date: routeData.date,
      distance_km: routeData.distance_km,
      duration_hour: routeData.duration_hour,
      description: routeData.description ?? '',
      coverimg: coverImageMarkdown,
      geojson: geojsonMarkdown,
      start_point: routeData.start_point,
      end_point: routeData.end_point,
    }, { lineWidth: -1, forceQuotes: true }),
    labels: [routeData.type, routeData.difficulty, 'route'],
  };

  const url = 'https://api.github.com/repos/' + owner + '/' + repo + '/issues';
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'token ' + token,
      Accept: 'application/vnd.github.v3+json',
    },
    body: JSON.stringify(issueData),
  });

  const responseText = await response.text();
  let resJson: unknown;
  try {
    resJson = responseText ? JSON.parse(responseText) : null;
  } catch {
    throw new Error(`GitHub returned an unreadable response while creating the issue (${response.status}).`);
  }

  if (!response.ok) {
    const message = typeof resJson === 'object' && resJson !== null && 'message' in resJson
      ? String((resJson as { message: unknown }).message)
      : response.statusText;
    const error = new Error(`Failed to create issue: ${response.status} ${message}`) as Error & {
      cleanupUploadedAssets?: boolean;
    };
    error.cleanupUploadedAssets = response.status >= 400 && response.status < 500;
    throw error;
  }

  return resJson;
};

export const addRouteIssueLabels = async (
  issueNumber: number,
  type: RouteDraft['type'],
  difficulty: RouteDraft['difficulty'],
  token: string,
): Promise<void> => {
  const response = await fetch(`${getWorkerUrl()}/labels`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ issueNumber, type, difficulty }),
  });

  const responseText = await response.text();
  let data: { error?: string };
  try {
    data = responseText ? JSON.parse(responseText) as { error?: string } : {};
  } catch {
    throw new Error(`Label service returned an unreadable response (${response.status}).`);
  }

  if (!response.ok) {
    throw new Error(data.error || `Could not apply route labels (${response.status}).`);
  }
};

export const fetchUser = async (token: string): Promise<IssueUser> => {
  const response = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: 'token ' + token,
      Accept: 'application/vnd.github.v3+json',
    },
  });

  if (!response.ok) {
    throw new Error('Failed to fetch user profile: ' + response.status);
  }

  return (await response.json()) as IssueUser;
};

export const exchangeToken = async (
  code: string,
  options?: { client?: 'web' | 'native'; redirectUri?: string },
): Promise<void> => {
  try {
    await deleteData('github_access_token');
    const payload: { code: string; client?: 'web' | 'native'; redirect_uri?: string } = { code };
    if (options?.client === 'native') {
      payload.client = 'native';
      if (options.redirectUri) {
        payload.redirect_uri = options.redirectUri;
      }
    }

    const response = await fetch(`${getWorkerUrl()}/exchange-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const responseText = await response.text();
    let data: { access_token?: string; error?: string };
    try {
      data = responseText ? JSON.parse(responseText) as { access_token?: string; error?: string } : {};
    } catch {
      throw new Error(`Worker responded with unreadable data (${response.status}).`);
    }

    if (!response.ok) {
      throw new Error(data.error || 'Worker responded with status ' + response.status);
    }

    if (data.error) {
      throw new Error(data.error);
    }

    if (data.access_token) {
      await storeData('github_access_token', data.access_token);
    } else {
      console.error('No access token found in response:', data);
      throw new Error('No access token received');
    }
  } catch (error) {
    console.error('Token exchange error:', error);
    throw error;
  }
};

export interface InboxUpload {
  url: string;
  cleanupToken: string;
}

const uploadToInbox = async (
  token: string,
  type: 'geojson' | 'image',
  fileName: string,
  contentType: string,
  body: BodyInit,
): Promise<InboxUpload> => {
  const url = `${getWorkerUrl()}/upload?type=${type}&name=${encodeURIComponent(fileName)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
      Accept: 'application/json',
    },
    body,
  });

  const responseText = await response.text();
  let data: { url?: string; cleanupToken?: string; error?: string };
  try {
    data = responseText ? JSON.parse(responseText) as { url?: string; cleanupToken?: string; error?: string } : {};
  } catch {
    throw new Error(`Upload service returned an unreadable response (${response.status}).`);
  }

  if (!response.ok) {
    throw new Error(data.error || `Upload failed (${response.status}).`);
  }
  if (!data.url || !data.cleanupToken) throw new Error('Upload service did not return cleanup details.');
  return { url: data.url, cleanupToken: data.cleanupToken };
};

export const uploadGeoJsonFile = async (
  geoJsonData: FeatureCollection,
  token: string,
  fileName: string,
): Promise<InboxUpload> => {
  return uploadToInbox(token, 'geojson', fileName, 'application/json', JSON.stringify(geoJsonData));
};

const decodeBase64 = (value: string): ArrayBuffer => {
  const base64 = value.replace(/^data:[^;,]+;base64,/i, '').replace(/\s/g, '');
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
};

const imageExtension = (contentType: string): string => {
  switch (contentType.toLowerCase()) {
    case 'image/png': return 'png';
    case 'image/webp': return 'webp';
    case 'image/gif': return 'gif';
    default: return 'jpg';
  }
};

export const uploadImgFile = async (
  base64Data: string,
  token: string,
  fileName: string,
  contentType = 'image/jpeg',
): Promise<InboxUpload> => {
  const normalizedType = contentType.toLowerCase();
  const nameWithExtension = `${fileName.replace(/\.[^.]*$/, '')}.${imageExtension(normalizedType)}`;
  return uploadToInbox(token, 'image', nameWithExtension, normalizedType, decodeBase64(base64Data));
};

export const deleteUploadedFiles = async (token: string, receipts: string[]): Promise<void> => {
  if (receipts.length === 0) return;
  const response = await fetch(`${getWorkerUrl()}/cleanup`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ receipts }),
  });

  const responseText = await response.text();
  let data: { error?: string };
  try {
    data = responseText ? JSON.parse(responseText) as { error?: string } : {};
  } catch {
    throw new Error(`Cleanup service returned an unreadable response (${response.status}).`);
  }
  if (!response.ok) throw new Error(data.error || `Temporary upload cleanup failed (${response.status}).`);
};
