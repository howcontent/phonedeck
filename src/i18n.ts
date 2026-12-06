import { execFileSync } from 'node:child_process';

export type Lang = 'ko' | 'en';

function detect(): Lang {
  const env = process.env;
  const forced = env.PHONEDECK_LANG;
  if (forced) return /^ko/i.test(forced) ? 'ko' : 'en';

  for (const v of [env.LC_ALL, env.LC_MESSAGES, env.LANG]) {
    if (!v) continue;
    if (/^ko/i.test(v)) return 'ko';
  }

  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('defaults', ['read', '-g', 'AppleLanguages'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 1500,
      });
      const first = out.match(/"?([a-zA-Z-]+)"?/g)?.find((s) => /[a-z]{2}/i.test(s)) ?? '';
      if (/ko/i.test(first)) return 'ko';
    } catch {
      /* ignore */
    }
  }

  try {
    if (/^ko/i.test(Intl.DateTimeFormat().resolvedOptions().locale)) return 'ko';
  } catch {
    /* ignore */
  }
  return 'en';
}

export const lang: Lang = detect();

/** Pick the Korean or English string based on the detected language. */
export const L = (ko: string, en: string): string => (lang === 'ko' ? ko : en);
