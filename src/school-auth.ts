import { decodeHTMLStrict } from 'entities';
import aesjs from 'aes-js';
import { fromByteArray } from 'base64-js';

function attribute(tag: string, name: string) {
  const quoted = new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag);
  if (quoted) return decodeHTMLStrict(quoted[2]);
  return new RegExp(`\\s${name}\\s*=\\s*([^\\s>]+)`, 'i').exec(tag)?.[1];
}

export function schoolLoginError(html: string): string | undefined {
  // Ignore comments, raw text and lookalikes printed inside tag attributes.
  const tags = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>|<([a-z][\w-]*)(\s(?:[^<>"']|"[^"]*"|'[^']*')*)?>/gi;
  for (const match of html.matchAll(tags)) {
    const [tag, , name, attributes] = match;
    if (!attributes) continue;
    const id = Array.from(attributes.matchAll(/\s+([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+))?/g))
      .find(([, name]) => name.toLowerCase() === 'id');
    if (!/^(?:"showErrorTip"|'showErrorTip'|showErrorTip)$/.test(id?.[2] ?? '')) continue;
    const rest = html.slice(match.index + tag.length);
    const end = rest.search(new RegExp(`</${name}\\s*>`, 'i'));
    if (end !== -1) return decodeHTMLStrict(rest.slice(0, end).replace(tags, '').replace(/<\/[^>]*>/g, '')).trim() || undefined;
  }
}

export function extractSchoolLoginForm(html: string) {
  for (const [form] of html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)) {
    const fields: Record<string, string> = {};
    let salt: string | undefined;
    for (const [input] of form.matchAll(/<input\b[^>]*>/gi)) {
      const value = attribute(input, 'value') ?? '';
      if (attribute(input, 'id') === 'pwdEncryptSalt') salt = value;
      const name = attribute(input, 'name');
      if (name && ['lt', 'execution', 'captcha', 'dllt'].includes(name)) fields[name] = value;
    }
    if (salt && new TextEncoder().encode(salt).length === 16 && fields.execution) return { fields, salt };
  }
  throw Object.assign(Error('INVALID_RESPONSE'), { code: 'INVALID_RESPONSE' });
}

export function encryptSchoolPassword(password: string, salt: string, random: Uint8Array): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678';
  const chars = Array.from(random, byte => alphabet[byte % alphabet.length]).join('');
  const encoder = new TextEncoder();
  const cipher = new aesjs.ModeOfOperation.cbc(encoder.encode(salt), encoder.encode(chars.slice(0, 16)));
  return fromByteArray(cipher.encrypt(aesjs.padding.pkcs7.pad(encoder.encode(chars.slice(16) + password))));
}
