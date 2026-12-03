import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { plugin } from '../src/plugin.mjs';
import { scanBaseWalletTokens } from '../src/wallet-token-scanner.mjs';

test('production artifacts contain no smart-wallet or transaction execution symbols', async () => {
  const artifactPaths = [
    'dist/index.mjs',
    'dist/index.js',
    'dist/index.cjs',
    'dist/plugin.mjs',
    'dist/plugin.js',
    'dist/plugin.cjs'
  ];
  for (const path of artifactPaths) {
    const contents = await readFile(path, 'utf8');
    assert.doesNotMatch(contents, /smart-wallet|createBaseSmartWalletClient|eth_sendTransaction/,
      `${path} must remain read-only`);
  }
});

test('default plugin registry exposes no transaction execution tool', () => {
  const names = plugin.tools.map(tool => tool.name);
  assert.ok(!names.some(name => /sendTransaction|sendRawTransaction|sign/i.test(name)));
  assert.throws(() => plugin.invokeTool('createBaseSmartWalletClient', {}), /Unknown tool/);
});

test('wallet scanner remains independently importable', () => {
  assert.equal(typeof scanBaseWalletTokens, 'function');
});
