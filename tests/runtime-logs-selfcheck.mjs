import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { loadInCurrentRealm, transpileSource } from './test-module.mjs';
import { findElement } from './react-tree.mjs';
import { queryAttendanceCodeTest } from '../src/attendance-code.ts';
import * as runtimeLogger from '../src/runtime-logger.ts';

const { configureRuntimeLogger, createRuntimeLogger, trackRuntime } = runtimeLogger;

test('only approved diagnostic values reach the store', () => {
  const records = [];
  const log = createRuntimeLogger((...fields) => records.push(fields));
  log('refresh', 'failed', { code: 'HTTP_ERROR', httpStatus: 503, account: 'private', cookie: 'private', message: 'private' }, 123);
  log('login', 'failed', { code: 'private', httpStatus: 123456, message: 'private' });
  log('cache-clear', 'failed', { code: 'CLEANUP_FAILED', message: 'private-cookie' });
  log('refresh', 'failed', Error('private-response'));
  log('private', 'success');
  log('login', 'private');
  assert.deepEqual(records, [
    ['refresh', 'failed', 123, 503, 'HTTP_ERROR'],
    ['login', 'failed', null, null, null],
    ['cache-clear', 'failed', null, null, 'CLEANUP_FAILED'],
    ['refresh', 'failed', null, null, null],
  ]);
  assert.ok(!JSON.stringify(records).includes('private'));
});

test('logging failures never interrupt callers', async () => {
  const sync = createRuntimeLogger(() => { throw Error('disk failure'); });
  const async = createRuntimeLogger(() => Promise.reject(Error('disk failure')));
  assert.doesNotThrow(() => sync('cache-read', 'success'));
  await async('cache-write', 'failed');
});

test('fixed validation and storage codes survive both error forms', () => {
  const records = [];
  const log = createRuntimeLogger((...fields) => records.push(fields));
  const codes = ['INVALID_SCHEDULE', 'INVALID_SCHEDULE_WEEKS', 'INVALID_TERMS', 'INVALID_WEEKS', 'NO_CURRENT_TERM',
    'LEARNING_RESTORE', 'REMINDER_STORAGE', 'INVALID_SEMESTER', 'INVALID_TERM', 'INVALID_HISTORY_QUERY', 'INVALID_QR', 'QR_ACTIVITY_MISMATCH'];
  for (const code of codes) {
    log('refresh', 'failed', Error(code));
    log('refresh', 'failed', { code, message: 'private-details' });
  }
  log('refresh', 'failed', Error('INVALID_PRIVATE_DATA'));
  assert.deepEqual(records.map(record => record[4]), [...codes.flatMap(code => [code, code]), null]);
});

test('a tracked operation returns the original result or failure without leaking its contents', async () => {
  const records = [];
  configureRuntimeLogger((...fields) => records.push(fields));
  try {
    assert.deepEqual(await trackRuntime('cache-read', async () => ({ studentNumber: 'private-student' })), { studentNumber: 'private-student' });
    const failure = Object.assign(Error('private-cookie'), { code: 'NETWORK', httpStatus: 503 });
    await assert.rejects(trackRuntime('renewal', async () => { throw failure; }), error => error === failure);
    assert.deepEqual(records.map(([operation, result, , status, code]) => [operation, result, status, code]), [
      ['cache-read', 'success', null, null], ['renewal', 'failed', 503, 'NETWORK'],
    ]);
    assert.doesNotMatch(JSON.stringify(records), /private-/);
  } finally { configureRuntimeLogger(() => {}); }
});

test('attendance code query outcomes sent through the Android bridge are accepted by the native log', async () => {
  const records = [];
  const originalFetch = globalThis.fetch;
  const native = { appendRuntimeLog: (...fields) => records.push(fields) };
  try {
    loadInCurrentRealm('../src/runtime-logs.ts', name => {
      if (name === 'expo') return { requireOptionalNativeModule(moduleName) {
        assert.equal(moduleName, 'SchoolReminderJob');
        return native;
      } };
      if (name === 'react-native') return { Platform: { OS: 'android' } };
      if (name === './runtime-logger') return runtimeLogger;
      throw new Error('Unexpected module: ' + name);
    });

    globalThis.fetch = async () => Response.json({ code: '0421', account: 'private-account', cookie: 'private-cookie' });
    assert.equal(await queryAttendanceCodeTest('private-record'), '0421');

    globalThis.fetch = async () => new Response('private-response-body', { status: 503 });
    await assert.rejects(queryAttendanceCodeTest('private-record'), { code: 'HTTP_ERROR', httpStatus: 503 });

    globalThis.fetch = async () => { throw new Error('private-network-details'); };
    await assert.rejects(queryAttendanceCodeTest('private-record'), { code: 'NETWORK', httpStatus: null });
  } finally {
    globalThis.fetch = originalFetch;
    configureRuntimeLogger(() => {});
  }

  assert.deepEqual(records.map(([operation, result, duration, ...details]) => {
    assert.ok(Number.isSafeInteger(duration) && duration >= 0);
    return [operation, result, ...details];
  }), [
    ['attendance-code', 'success', 200, null],
    ['attendance-code', 'failed', 503, null],
    ['attendance-code', 'failed', null, null],
  ]);
  assert.doesNotMatch(JSON.stringify(records), /0421|private-/);

  const source = readFileSync(new URL('../modules/school-reminder-job/android/src/main/java/expo/modules/schoolreminderjob/RuntimeLog.kt', import.meta.url), 'utf8');
  const operations = source.match(/private val operations = setOf\(([^)]+)\)/)[1];
  for (const operation of new Set(records.map(([operation]) => operation))) {
    assert.ok(operations.includes('"' + operation + '"'), 'Android drops runtime log operation: ' + operation);
  }
});

test('the runtime logs page reads on focus, refreshes, shares and clears via the native module', async () => {
  const require = createRequire(import.meta.url);
  const source = transpileSource('../app/runtime-logs.tsx');
  const exports = {}, calls = [], hooks = [];
  let cursor = 0, focus, saved = 'old\nnew\n', tree;
  const native = {
    async readRuntimeLogs() { calls.push('read'); return saved; },
    async clearRuntimeLogs() { calls.push('clear'); saved = ''; },
    async shareRuntimeLogs() { calls.push('share'); },
  };
  runInNewContext(source, { exports, require(name) {
    if (name === 'react') return { ...React, useCallback: callback => callback, useState(value) {
      const slot = hooks[cursor++] ??= { value }; return [slot.value, next => { slot.value = next; }];
    } };
    if (name === 'expo-router') return { useFocusEffect: callback => { focus = callback; } };
    if (name === 'react-native') return { FlatList: 'FlatList', View: 'View', Text: 'Text' };
    if (name === '@/runtime-logs') return { runtimeLogs: native };
    if (name === '@/system-toast') return { showSystemToast() {} };
    if (name === '@/ui') return { Button: 'Button', Note: 'Note', Screen: 'Screen', s: {} };
    return require(name);
  } });
  const find = (predicate, node = tree) => findElement(node, predicate);
  function render() { cursor = 0; tree = exports.default(); }
  async function flush() { await new Promise(resolve => setImmediate(resolve)); render(); }
  render(); focus(); await flush();
  assert.deepEqual(Array.from(find(node => node.type === 'FlatList').props.data), ['new', 'old']);
  for (const label of ['刷新', '分享 TXT', '清空']) {
    find(node => node.props?.label === label).props.onPress(); await flush();
  }
  assert.deepEqual(Array.from(find(node => node.type === 'FlatList').props.data), []);
  assert.deepEqual(calls, ['read', 'read', 'share', 'clear']);
});

test('native Job terminal logging has a single ownership-release path', () => {
  const source = readFileSync(new URL('../modules/school-reminder-job/android/src/main/java/expo/modules/schoolreminderjob/SchoolReminderJobService.kt', import.meta.url), 'utf8');
  assert.equal((source.match(/RuntimeLog\.append\([^\n]+"background-job"/g) ?? []).length, 2);
  assert.match(source, /private fun releaseJob\(result: String\) \{\s*current = null\s*RuntimeLog\.append\(service\.filesDir, "background-job", result\)/);
  assert.match(source, /fun revoke\(result: String = if \(finished\) "success" else "stop"\) \{\s*if \(current !== this\) return\s*releaseJob\(result\)\s*startup\?\.cancel\(\)/);
  assert.match(source, /if \(ownsJob\) \{\s*val result = if \(finished\) "success" else "failed"\s*if \(abandon\) revoke\(result\) else releaseJob\(result\)/);
});
