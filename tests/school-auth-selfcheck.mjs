import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encryptSchoolPassword, extractSchoolLoginForm } from '../src/school-auth.ts';

test('account-password form keeps its own hidden fields and salt', () => {
  const html = `
    <form id="loginForm">
      <input type="hidden" name="lt" value="" />
      <input type="hidden" name="execution" value="e1s1" />
      <input id="pwdEncryptSalt" value="1234567890abcdef" />
      <input name="cllt" value="qrLogin" />
      <input name="passwordText" value="" />
      <input name="fidoToken" value="" />
    </form>`;

  assert.deepEqual(extractSchoolLoginForm(html), {
    fields: { lt: '', execution: 'e1s1' },
    salt: '1234567890abcdef',
  });
});

test('school password encryption follows the AES-CBC wire format', () => {
  assert.equal(
    encryptSchoolPassword('test-pass', '1234567890abcdef', new Uint8Array(80).fill(1, 0, 16)),
    'rLWpLbjD6IHU7DouYbaeNS7XFqkxiDHXf1uTS+1cJuN/qgVgxO7us41tCMmACkEeEVsW/6rNCBI1NI0c0J0N0tYumLkv9yjk7xVtyX5BbqU=',
  );
});
