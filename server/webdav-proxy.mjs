import http from 'node:http';

const PORT = Number(process.env.WEBDAV_PROXY_PORT || 8787);
const HOST = process.env.WEBDAV_PROXY_HOST || '127.0.0.1';
const MAX_BODY_SIZE = 10 * 1024 * 1024;

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  setCorsHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function normalizeEndpoint(endpoint) {
  return endpoint.trim().replace(/\/+$/, '');
}

function buildAuthHeader(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

async function readJsonBody(req) {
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

async function handlePush(payload) {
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

  return { ok: true };
}

async function handlePull(payload) {
  const { endpoint, username, password, syncFileName } = getPayloadBase(payload);

  const response = await fetch(buildSyncUrl(endpoint, syncFileName), {
    method: 'GET',
    headers: {
      Authorization: buildAuthHeader(username, password),
    },
  });

  if (response.status === 404) {
    return { notFound: true };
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
    workspace,
    notFound: false,
  };
}

async function routeRequest(req, res) {
  if (!req.url) {
    sendJson(res, 400, { ok: false, error: '无效请求' });
    return;
  }

  const requestUrl = new URL(req.url, 'http://localhost');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    setCorsHeaders(res);
    res.end();
    return;
  }

  if (req.method === 'GET' && requestUrl.pathname === '/health') {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && requestUrl.pathname === '/api/webdav/push') {
    try {
      const payload = await readJsonBody(req);
      await handlePush(payload);
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : '推送失败',
      });
    }
    return;
  }

  if (req.method === 'POST' && requestUrl.pathname === '/api/webdav/pull') {
    try {
      const payload = await readJsonBody(req);
      const result = await handlePull(payload);
      if (result.notFound) {
        sendJson(res, 404, { ok: false, error: '云端同步文件不存在' });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        workspace: result.workspace,
      });
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : '拉取失败',
      });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: '接口不存在' });
}

const server = http.createServer((req, res) => {
  routeRequest(req, res).catch((error) => {
    sendJson(res, 500, {
      ok: false,
      error: error instanceof Error ? error.message : '服务器内部错误',
    });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[webdav-proxy] listening on http://${HOST}:${PORT}`);
});
