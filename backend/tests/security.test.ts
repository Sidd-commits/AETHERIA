import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server.js';
import { resetRateLimitMap } from '../src/middleware/security.js';
import { CommandPayloadSchema } from '../src/services/aiService.js';

describe('Backend Security & Hardening Tests', () => {
  const app = createApp();

  it('enforces Cloudflare / OWASP security headers', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-xss-protection']).toBe('1; mode=block');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toBeDefined();
  });

  it('rejects oversized JSON request payloads (>100kb) with 413', async () => {
    // Generate a payload slightly over 100kb
    const largeString = 'a'.repeat(1024 * 105);
    const res = await request(app)
      .post('/api/ai/command')
      .send({ text: largeString });

    expect(res.status).toBe(413);
  });

  it('allows trusted frontend origins with CORS headers', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'http://localhost:3000');

    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('does not send Access-Control-Allow-Origin for unauthorized origins in production', async () => {
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const prodApp = createApp();
      const res = await request(prodApp)
        .get('/health')
        .set('Origin', 'http://malicious-site.example.com');

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      process.env.NODE_ENV = origEnv;
      resetRateLimitMap();
    }
  });

  it('omits Access-Control-Allow-Credentials and sanitizes malformed JSON syntax errors in production', async () => {
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const prodApp = createApp();
      const res = await request(prodApp)
        .post('/api/ai/command')
        .set('Content-Type', 'application/json')
        .set('Origin', 'http://localhost:3003')
        .send('{bad json');

      expect(res.status).toBe(400);
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      expect(res.body.message).toBe('Malformed JSON request payload.');
    } finally {
      process.env.NODE_ENV = origEnv;
      resetRateLimitMap();
    }
  });

  it('rejects nested objects or prototype keys in CommandPayloadSchema payloads', () => {
    const nested = CommandPayloadSchema.safeParse({
      type: 'SET_GRAVITY',
      payload: { nested: { eval: 'bad' } }
    });
    expect(nested.success).toBe(false);

    const proto = CommandPayloadSchema.safeParse(
      JSON.parse('{"type":"SET_GRAVITY","payload":{"__proto__":1}}')
    );
    expect(proto.success).toBe(false);
  });

  it('allows Vercel deployment URLs in production CORS without manual FRONTEND_ORIGIN overrides', async () => {
    const origEnv = process.env.NODE_ENV;
    const origVercelUrl = process.env.VERCEL_URL;
    const origBranchUrl = process.env.VERCEL_BRANCH_URL;
    process.env.NODE_ENV = 'production';
    process.env.VERCEL_URL = 'aetheria-preview-123.vercel.app';
    process.env.VERCEL_BRANCH_URL = 'aetheria-git-main.vercel.app';
    try {
      const prodApp = createApp();
      const previewRes = await request(prodApp)
        .get('/api/health')
        .set('Origin', 'https://aetheria-preview-123.vercel.app');
      expect(previewRes.headers['access-control-allow-origin']).toBe(
        'https://aetheria-preview-123.vercel.app'
      );

      const branchRes = await request(prodApp)
        .get('/api/health')
        .set('Origin', 'https://aetheria-git-main.vercel.app');
      expect(branchRes.headers['access-control-allow-origin']).toBe(
        'https://aetheria-git-main.vercel.app'
      );
    } finally {
      process.env.NODE_ENV = origEnv;
      process.env.VERCEL_URL = origVercelUrl;
      process.env.VERCEL_BRANCH_URL = origBranchUrl;
      resetRateLimitMap();
    }
  });
});
