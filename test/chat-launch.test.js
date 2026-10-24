'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/main/code-host.js'), 'utf8');
const body = source.slice(source.indexOf('async function launchFromChat('), source.indexOf('function saveAttachments('));
let token = 'fixture', cancelled = false;
const created = [], commands = [], modes = [];
const launch = vm.runInNewContext(body + '\nlaunchFromChat', {
  auth: { getToken: () => token }, T: v => v, path,
  dialog: { showOpenDialog: async () => ({ canceled: cancelled, filePaths: ['/project'] }) },
  ctx: { getWindow: () => null, setMode: m => modes.push(m), send: (...v) => commands.push(v) },
  createSession: folder => { const doc = { id: 'new-' + created.length, folder }; created.push(doc); return doc; },
});
(async () => {
  assert.equal((await launch('Abre Code y corrige el formulario')).ok, true);
  assert.equal(created.length, 1);
  assert.equal(commands[0][0], 'code:command');
  assert.equal(commands[0][1].open, 'new-0');
  assert.equal(commands[0][1].draft, 'Abre Code y corrige el formulario');
  assert.deepEqual(modes, ['code']);
  cancelled = true;
  assert.equal((await launch('otra')).error, 'cancelled');
  assert.equal(created.length, 1);
  token = '';
  assert.equal((await launch('otra')).error, 'auth');
  assert.equal(created.length, 1);
  console.log('PASS: explicit chat launch creates a separate Code session, keeps its draft, and preserves cancellation/auth.');
})().catch(e => { console.error(e); process.exitCode = 1; });
