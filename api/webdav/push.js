import { handleWebDavPush, readJsonBody, sendJson } from './_shared.js';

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
    await handleWebDavPush(payload);
    sendJson(res, 200, { ok: true });
  } catch (error) {
    sendJson(res, 400, {
      ok: false,
      error: error instanceof Error ? error.message : '推送失败',
    });
  }
}
