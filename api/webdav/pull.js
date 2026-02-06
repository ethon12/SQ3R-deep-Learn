import { handleWebDavPull, readJsonBody, sendJson } from './_shared.js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const payload = await readJsonBody(req);
    const result = await handleWebDavPull(payload);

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
}
