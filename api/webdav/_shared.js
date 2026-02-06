const MAX_BODY_SIZE = 10 * 1024 * 1024;

export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }

  if (typeof req.body === 'string') {
    return req.body ? JSON.parse(req.body) : {};
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }

      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const parsed = text ? JSON.parse(text) : {};
        resolve(parsed);
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });

    req.on('error', () => {
      reject(new Error('读取请求体失败'));
    });
  });
}

function normalizeEndpoint(endpoint) {
  return endpoint.trim().replace(/\/+$/, '');
}

function buildAuthHeader(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

function getPayloadBase(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('请求参数无效');
  }

  const candidate = payload;
  const endpoint = typeof candidate.endpoint === 'string' ? candidate.endpoint.trim() : '';
  const username = typeof candidate.username === 'string' ? candidate.username.trim() : '';
  const password = typeof candidate.password === 'string' ? candidate.password : '';
  const syncFileName =
    typeof candidate.syncFileName === 'string' && candidate.syncFileName.trim()
      ? candidate.syncFileName.trim()
      : 'sq3r-workspace.json';

  if (!endpoint || !username || !password) {
    throw new Error('缺少 endpoint/username/password');
  }

  return {
    endpoint: normalizeEndpoint(endpoint),
    username,
    password,
    syncFileName,
  };
}

function buildSyncUrl(endpoint, syncFileName) {
  return `${endpoint}/${encodeURIComponent(syncFileName)}`;
}

export async function handleWebDavPush(payload) {
  const { endpoint, username, password, syncFileName } = getPayloadBase(payload);

  if (!Object.prototype.hasOwnProperty.call(payload, 'workspace')) {
    throw new Error('缺少 workspace 数据');
  }

  const requestBody = JSON.stringify(
    {
      version: 1,
      workspace: payload.workspace,
    },
    null,
    2,
  );

  const response = await fetch(buildSyncUrl(endpoint, syncFileName), {
    method: 'PUT',
    headers: {
      Authorization: buildAuthHeader(username, password),
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: requestBody,
  });

  if (!response.ok) {
    throw new Error(`WebDAV PUT 失败（${response.status}）`);
  }
}

export async function handleWebDavPull(payload) {
  const { endpoint, username, password, syncFileName } = getPayloadBase(payload);

  const response = await fetch(buildSyncUrl(endpoint, syncFileName), {
    method: 'GET',
    headers: {
      Authorization: buildAuthHeader(username, password),
    },
  });

  if (response.status === 404) {
    return { notFound: true, workspace: null };
  }

  if (!response.ok) {
    throw new Error(`WebDAV GET 失败（${response.status}）`);
  }

  const text = await response.text();
  let parsed;

  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('云端同步文件不是合法 JSON');
  }

  const workspace =
    parsed && typeof parsed === 'object' && Object.prototype.hasOwnProperty.call(parsed, 'workspace')
      ? parsed.workspace
      : parsed;

  return {
    notFound: false,
    workspace,
  };
}
