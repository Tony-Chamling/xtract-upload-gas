// Builds preview/index_preview.html = real Index.html + injected GAS mock.
// The app's own code is untouched — the mock only replaces google.script.run.
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Index.html'), 'utf8');
const mock = fs.readFileSync(path.join(__dirname, 'gas_mock_browser.js'), 'utf8');
const out = html.replace('<script>', '<script>\n' + mock + '\n</script>\n<script>');
if (out === html) { console.error('inject point not found'); process.exit(1); }
fs.mkdirSync(path.join(root, 'preview'), { recursive: true });
fs.writeFileSync(path.join(root, 'preview', 'index_preview.html'), out);
console.log('preview/index_preview.html written');
