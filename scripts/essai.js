// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createServer } = require('../server');
function demo(suite = false, simplicite = false) {
  return createServer({
    filename: ':memory:',
    demo: true,
    extensions: true,
    suite: suite || simplicite,
    simplicite,
    hostingEnv: {},
    mapEnv: {},
    mapFetch: null,
  });
}
if (require.main === module) {
  const app = demo(process.argv.includes('--suite'), process.argv.includes('--simplicite'));
  app.listen(0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + app.address().port + '/';
    console.log(
      'ElectroniSafe Terrain · Démonstration locale en mémoire\n' +
        url +
        '\nPour terminer et oublier les saisies, utilisez Ctrl+C.',
    );
    if (process.platform === 'win32' && process.argv.includes('--open'))
      require('node:child_process').execFile('explorer.exe', [url], { windowsHide: true }, () => {});
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => app.close());
}
module.exports = { demo };
