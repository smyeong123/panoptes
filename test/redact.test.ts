import { describe, expect, it } from 'vitest';
import { redact } from '../server/redact.ts';

describe('redact', () => {
  const cases: [string, string, string][] = [
    ['private key', '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----', '[REDACTED:private-key]'],
    ['aws', 'id AKIAABCDEFGHIJKLMNOP', 'id [REDACTED:aws-key]'],
    ['github', `ghp_${'a'.repeat(36)}`, '[REDACTED:github-token]'],
    ['slack', 'xoxb-1234567890-abcdef', '[REDACTED:slack-token]'],
    ['api key', 'sk-ant-abcdefghijklmnopqrstuv', '[REDACTED:api-key]'],
    ['google', `AIza${'b'.repeat(35)}`, '[REDACTED:google-key]'],
    ['jwt', 'eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJlMTIz', '[REDACTED:jwt]'],
    ['bearer', 'Authorization: Bearer abcdefghijklmnop1234', 'Authorization: Bearer [REDACTED]'],
    ['url', 'postgres://admin:hunter2@db:5432/x', 'postgres://[REDACTED]@db:5432/x'],
    ['assignment', 'DB_PASSWORD="hunter2" next', 'DB_PASSWORD=[REDACTED] next'],
    // 가짜 값은 repeat로 만든다. 소스에 진짜처럼 보이는 키를 남기지 않는다.
    ['stripe secret', `key sk_live_${'a'.repeat(24)}`, 'key [REDACTED:stripe-key]'],
    ['stripe restricted', `rk_test_${'a'.repeat(24)}`, '[REDACTED:stripe-key]'],
    ['stripe webhook', `whsec_${'a'.repeat(32)}`, '[REDACTED:stripe-key]'],
    ['npm', `npm_${'a'.repeat(36)}`, '[REDACTED:npm-token]'],
    ['gitlab', `glpat-${'a'.repeat(20)}`, '[REDACTED:gitlab-token]'],
    ['hugging face', `hf_${'a'.repeat(34)}`, '[REDACTED:huggingface-token]'],
    ['google oauth', `ya29.${'a'.repeat(30)}`, '[REDACTED:google-oauth]'],
    ['sendgrid', `SG.${'a'.repeat(22)}.${'b'.repeat(43)}`, '[REDACTED:sendgrid-key]'],
    ['slack webhook', `post https://hooks.slack.com/services/T0/B0/${'x'.repeat(24)}`, 'post [REDACTED:slack-webhook]'],
    ['json password', `curl -d '{"password":"hunter2"}'`, `curl -d '{"password":[REDACTED]}'`],
    ['json api key', '{"api_key": "abc123"}', '{"api_key": [REDACTED]}'],
    ['api key header', 'curl -H "x-api-key: abc123def"', 'curl -H "x-api-key: [REDACTED]"'],
    ['authorization token', '-H "Authorization: token abcdef123456"', '-H "Authorization: token [REDACTED]"'],
    ['mysql -p', 'mysql -uroot -phunter2 db', 'mysql -uroot -p[REDACTED] db'],
    ['mysql -p quoted', `mysqldump -u root -p'S3cret!' db`, 'mysqldump -u root -p[REDACTED] db'],
    ['google key ending in -', `AIza${'b'.repeat(34)}- x`, '[REDACTED:google-key] x'],
  ];
  for (const [name, input, want] of cases) {
    it(name, () => expect(redact(input)).toBe(want));
  }

  it('평범한 문장은 그대로 둔다', () => {
    for (const text of [
      'git status && npm test',
      'mkdir -p src/a && ssh -p 2222 host',
      'mysql -uroot -p mydb',
      'from sk_learn import x; hf_hub_download(); npm_config_cache',
      'Authorization: Bearer [REDACTED]',
      'Authorization: required for all routes',
      '{"max_tokens": 4096, "input_tokens": 1234}',
    ]) {
      expect(redact(text)).toBe(text);
    }
  });

  // 툴 출력은 자르기 전에 통째로 가린다. 패턴이 되짚기로 제곱이 되면 서버가 몇 초씩 멈춘다.
  it('긴 입력에서도 바로 끝난다', () => {
    const base64url = Buffer.from(Array.from({ length: 192 * 1024 }, (_, i) => (i * 7919) % 256)).toString('base64url');
    for (const text of [base64url, 'mysql '.repeat(40_000), 'Authorization: '.repeat(16_000)]) {
      const start = performance.now();
      redact(text);
      expect(performance.now() - start).toBeLessThan(500);
    }
  });
});
