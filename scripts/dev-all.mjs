import { spawn } from 'node:child_process';
import process from 'node:process';

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const tasks = [
  { name: 'proxy', args: ['run', 'proxy'] },
  { name: 'dev', args: ['run', 'dev'] },
];

const children = tasks.map((task) => {
  const child = spawn(npmCommand, task.args, {
    stdio: 'inherit',
    env: process.env,
  });

  child.on('error', (error) => {
    console.error(`[dev:all] ${task.name} 启动失败:`, error.message);
    shutdown(1);
  });

  return child;
});

let hasShutdown = false;

function shutdown(exitCode = 0) {
  if (hasShutdown) {
    return;
  }

  hasShutdown = true;

  children.forEach((child) => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
    }
  });

  setTimeout(() => {
    process.exit(exitCode);
  }, 300);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

children.forEach((child, index) => {
  child.on('exit', (code) => {
    if (hasShutdown) {
      return;
    }

    const taskName = tasks[index].name;
    if (typeof code === 'number' && code !== 0) {
      console.error(`[dev:all] ${taskName} 异常退出，code=${code}`);
      shutdown(code);
      return;
    }

    shutdown(0);
  });
});
