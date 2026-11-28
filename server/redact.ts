// 세션 기록에는 비밀값이 섞여 있기 쉽다(env 출력, 토큰 붙은 curl, 붙여넣은 .env).
// 브라우저로 보내기 전에 흔한 모양을 가린다. 안전망일 뿐 완전하지 않다.
// agent-tail(src/shared/redact.ts)의 패턴에서 시작해 흔한 형식을 더했다.

const PATTERNS: [string, RegExp][] = [
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ['aws-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_.-]{20,}/g],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ['slack-webhook', /\bhttps:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g],
  // Stripe는 하이픈이 아니라 밑줄을 쓴다: sk_live_…, rk_test_…, whsec_…
  ['stripe-key', /\b(?:(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{24,})\b/g],
  ['api-key', /\b(?:sk|pk|rk)-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['huggingface-token', /\bhf_[A-Za-z0-9]{30,}\b/g],
  // 끝 글자가 '-'일 수 있어 \b 대신 뒤에 키 글자가 더 없는지만 본다
  ['google-key', /\bAIza[0-9A-Za-z_-]{35}(?![\w-])/g],
  ['google-oauth', /\bya29\.[0-9A-Za-z_-]{20,}/g],
  ['sendgrid-key', /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g],
  ['bearer', /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi],
  // Authorization: token …(GitHub), 스킴 없이 키만 넣는 API도 있다. 이미 가린 값과 숫자 없는 낱말(산문)은 건너뛴다.
  ['auth-header', /\b(Authorization["']?\s*:\s*["']?(?:[A-Za-z]+\s+)?)(?!\[REDACTED)(?=[^\s'"]*\d)[^\s'"]{8,}/gi],
  ['url-credentials', /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s:@/]+:[^\s@/]+@/gi],
  // mysql -p<비밀번호>. -p 뒤에 띄어 쓰면 비밀번호를 묻는 옵션이라 남긴다.
  // 옵션 길이를 묶어 둔다. 안 묶으면 mysql이 여러 번 나오는 긴 글에서 제곱으로 느려진다.
  ['mysql-password', /(\bmysql(?:dump|admin|sh)?\b[^\n|;&]{0,200}?\s-p)("[^"\n]*"|'[^'\n]*'|[^\s'"]+)/g],
  // KEY=값, KEY: 값, "key": "값"(JSON), x-api-key: 값(헤더). TOKENS(max_tokens 같은 토큰 수)는 뺀다.
  // 이름 앞뒤 길이를 묶어 둔다. 안 묶으면 하이픈이 섞인 긴 base64url에서 되짚기가 제곱으로 늘어난다.
  [
    'assignment',
    /\b([A-Z0-9_-]{0,40}(?:PASSWORD|PASSWD|SECRET|TOKEN(?!S)|API[_-]?KEY|ACCESS[_-]?KEY|PRIVATE[_-]?KEY)[A-Z0-9_-]{0,40})(["']?\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s'"]+)/gi,
  ],
];

export function redact(text: string): string {
  let out = text;
  for (const [name, re] of PATTERNS) {
    out = out.replace(re, (...m: string[]) => {
      if (name === 'bearer') return `${m[1]} [REDACTED]`;
      if (name === 'url-credentials') return `${m[1]}[REDACTED]@`;
      if (name === 'auth-header' || name === 'mysql-password') return `${m[1]}[REDACTED]`;
      if (name === 'assignment') return `${m[1]}${m[2]}[REDACTED]`;
      return `[REDACTED:${name}]`;
    });
  }
  return out;
}
