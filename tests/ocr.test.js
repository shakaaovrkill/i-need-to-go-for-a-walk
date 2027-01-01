import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyConfidence,
  enhanceImageDataForOcr,
  extractTextEntities,
  validateExtractedUrl,
} from '../src/ocr.js';

test('validateExtractedUrl allows safe public URLs and blocks unsafe schemes, creds, and private hosts', () => {
  assert.equal(validateExtractedUrl('https://www.bou.or.ug/').valid, true);
  assert.equal(validateExtractedUrl('serenahotels.com/kampala').domain, 'serenahotels.com');

  assert.equal(validateExtractedUrl('javascript:alert(1)').reason, 'unsafe-scheme');
  assert.equal(validateExtractedUrl('data:text/html,<script>alert(1)</script>').reason, 'unsafe-scheme');
  assert.equal(validateExtractedUrl('vbscript:msgbox(1)').reason, 'unsafe-scheme');
  assert.equal(validateExtractedUrl('file:///etc/passwd').reason, 'unsafe-scheme');
  assert.equal(validateExtractedUrl('https://user:pass@example.com').reason, 'embedded-credentials');
  assert.equal(validateExtractedUrl('http://localhost:3000').reason, 'private-host');
  assert.equal(validateExtractedUrl('http://127.0.0.1/admin').reason, 'private-host');
  assert.equal(validateExtractedUrl('http://192.168.1.5/login').reason, 'private-host');
  assert.equal(validateExtractedUrl('http://169.254.169.254/latest/meta-data').reason, 'private-host');
  assert.equal(validateExtractedUrl('http://10.0.0.1').reason, 'private-host');
});

test('classifyConfidence reports confirmed, probable, and unverified tiers honestly', () => {
  assert.equal(classifyConfidence(85), 'confirmed');
  assert.equal(classifyConfidence(62), 'probable');
  assert.equal(classifyConfidence(40), 'unverified');
});

test('extractTextEntities captures billboard URLs, emails, phones, socials, handles, and promo lines', () => {
  const sample = [
    'SUNRISE GRILL',
    'Grand Opening — 25% OFF Menu',
    'Call +256 700 123 456',
    'hello@sunrisegrill.ug',
    'www.sunrisegrill.ug',
    'instagram.com/sunrisegrill_ug',
    'Follow @sunriseug',
    'Ignore bad javascript:alert(1)',
  ].join('\n');

  const entities = extractTextEntities(sample);
  assert.ok(entities.urls.some((u) => u.domain === 'sunrisegrill.ug'));
  assert.equal(entities.urls.some((u) => u.url.startsWith('javascript:')), false);
  assert.deepEqual(entities.emails, ['hello@sunrisegrill.ug']);
  assert.ok(entities.phones.some((p) => p.includes('256 700 123 456')));
  assert.ok(entities.socials.some((s) => s.platform === 'Instagram' && s.url === 'https://www.instagram.com/sunrisegrill_ug'));
  assert.ok(entities.handles.includes('@sunriseug'));
  assert.ok(entities.promoKeywords.includes('grand opening'));
  assert.ok(entities.promoLines.some((l) => l.includes('25% OFF')));
  assert.ok(entities.brandCandidates.includes('SUNRISE GRILL'));
});

test('enhanceImageDataForOcr stretches grayscale contrast cleanly', () => {
  const imageData = {
    data: new Uint8ClampedArray([
      100, 100, 100, 255,
      150, 150, 150, 255,
      200, 200, 200, 255,
    ]),
  };
  enhanceImageDataForOcr(imageData);
  assert.equal(imageData.data[0], 0);
  assert.equal(imageData.data[4], 128);
  assert.equal(imageData.data[8], 255);
  assert.equal(imageData.data[3], 255);
});
