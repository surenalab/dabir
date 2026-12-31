// A slow stand-in for Tectonic shows whether an edit made during a compile still reaches the PDF.
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

test('an edit made while a compile runs is compiled too', { skip: process.platform === 'win32' && 'a shell script stands in' }, async (t) => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'dabir-compile-'))
  const paper = path.join(tmp, 'paper')
  const tectonic = path.join(tmp, 'tectonic')
  mkdirSync(paper)
  writeFileSync(path.join(paper, 'main.tex'), '\\documentclass{article}\nfirst\n')
  writeFileSync(tectonic, '#!/bin/sh\ncp main.tex seen\nsleep 3\ncp seen main.pdf\n')
  chmodSync(tectonic, 0o755)
  const client = new Client({ name: 'test', version: '1' })
  t.after(() => client.close())
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), '../dist/server.mjs')
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server], env: { PATH: process.env.PATH ?? '', HOME: tmp, XDG_CACHE_HOME: path.join(tmp, 'cache'), SHELL: '/bin/sh', DABIR_TECTONIC: tectonic, DABIR_CHECK: '/usr/bin/true' } }))
  const call = (name: string, args = {}) => client.callTool({ name, arguments: { folder: paper, ...args } })
  const read = (file: string) => (existsSync(path.join(paper, file)) ? readFileSync(path.join(paper, file), 'utf8') : '')
  const until = async (isDone: () => boolean) => {
    for (let i = 0; i < 150 && !isDone(); i++) await new Promise((r) => setTimeout(r, 100))
    assert.ok(isDone(), 'gave up after 15 s')
  }
  const first = call('compile_paper')
  await until(() => read('seen').includes('first')) // the compile has read the paper
  await call('edit_paper', { file: 'main.tex', old_text: 'first', new_text: 'second' })
  await first
  assert.match(read('main.pdf'), /first/)
  await until(() => read('main.pdf').includes('second'))
})
