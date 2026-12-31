#!/usr/bin/env node
/**
 * Cầu nối MCP Stdio <-> Streamable HTTP (0 thư viện ngoài, dùng Node.js 18+ tích hợp fetch).
 * Dùng để gắn Aoi Minato (/mcp) vào Antigravity (~/.gemini/config/mcp_config.json) hoặc Claude Desktop.
 *
 * Biến môi trường:
 *   AM_URL - Mặc định: https://aoi-minato.flugel.workers.dev/mcp
 *   AM_PIN - Mã PIN đồng bộ (APP_SECRET trên Cloudflare Workers)
 */

import readline from 'node:readline';

const AM_URL = (process.env.AM_URL || 'https://aoi-minato.flugel.workers.dev/mcp').trim();
const AM_PIN = (process.env.AM_PIN || '').trim();
const TIMEOUT_MS = 20_000;

function writeStdout(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function makeRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

async function forwardMessage(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    writeStdout(makeRpcError(null, -32700, 'Invalid JSON on stdin.'));
    return;
  }

  const hasId = msg && typeof msg === 'object' && !Array.isArray(msg) && msg.id !== undefined;

  if (!AM_PIN) {
    if (hasId) {
      writeStdout(
        makeRpcError(
          msg.id,
          -32001,
          'Thiếu biến môi trường AM_PIN trong cấu hình mcp_config.json.',
        ),
      );
    }
    return;
  }

  try {
    const res = await fetch(AM_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${AM_PIN}`,
      },
      body: trimmed,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    // Notification (202 Accepted) -> không có nội dung trả về
    if (res.status === 202 || res.status === 204) return;

    const text = await res.text();
    if (!res.ok) {
      let errMsg = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text);
        if (parsed?.error?.message) errMsg = parsed.error.message;
        else if (typeof parsed?.error === 'string') errMsg = parsed.error;
      } catch {
        if (text) errMsg = `${errMsg}: ${text.slice(0, 140)}`;
      }
      if (hasId) writeStdout(makeRpcError(msg.id, -32002, errMsg));
      return;
    }

    if (text.trim()) {
      const parsed = JSON.parse(text);
      writeStdout(parsed);
    }
  } catch (err) {
    if (hasId) {
      writeStdout(makeRpcError(msg.id, -32003, `Không kết nối được Aoi Minato: ${err.message}`));
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

// Xử lý tuần tự để giữ đúng thứ tự các thông điệp JSON-RPC trên stdio
let queue = Promise.resolve();
rl.on('line', (line) => {
  queue = queue.then(() => forwardMessage(line)).catch((err) => {
    process.stderr.write(`[aoi-minato-mcp] ${err.message}\n`);
  });
});
