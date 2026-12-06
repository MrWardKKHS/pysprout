import { spawn, spawnSync } from 'node:child_process';
const python = process.platform === 'win32' ? 'python.exe' : 'python';
const web =
  process.platform === 'win32'
    ? spawn(
        process.env.ComSpec || 'cmd.exe',
        ['/d', '/s', '/c', 'npm run dev'],
        { stdio: 'inherit', env: { ...process.env, PYSPROUT_LAN: '1' } },
      )
    : spawn('npm', ['run', 'dev'], {
        stdio: 'inherit',
        env: { ...process.env, PYSPROUT_LAN: '1' },
      });
const children = [
  web,
  spawn(python, ['judge/server.py', '--host', '0.0.0.0'], { stdio: 'inherit' }),
  spawn(python, ['workshop/server.py'], { stdio: 'inherit' }),
];
const stop = () => {
  for (const child of children) {
    if (process.platform === 'win32')
      spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
        stdio: 'ignore',
      });
    else child.kill('SIGTERM');
  }
  process.exit();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children)
  child.on('exit', (code) => {
    if (code && code !== 0) stop();
  });
