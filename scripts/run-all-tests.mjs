import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = path.join(root, 'backend');
const frontendDir = path.join(root, 'frontend');
const apiUrl = 'http://127.0.0.1:5000';
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function runNpm(cwd, args, extraEnv = {}) {
  const command = `${npmCommand} ${args.join(' ')}`;
  console.log(`\n> ${command} (${path.relative(root, cwd) || '.'})`);

  return new Promise((resolve, reject) => {
    const npmCli = process.env.npm_execpath;
    const child = spawn(
      npmCli ? process.execPath : npmCommand,
      npmCli ? [npmCli, ...args] : args,
      {
        cwd,
        env: { ...process.env, ...extraEnv },
        shell: !npmCli && process.platform === 'win32',
        stdio: 'inherit',
      },
    );

    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `${command} failed${signal ? ` with signal ${signal}` : ` with exit code ${code}`}`,
          ),
        );
      }
    });
  });
}

function canConnect(host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port: 5000 });
    const finish = (connected) => {
      socket.destroy();
      resolve(connected);
    };
    socket.setTimeout(1000, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function backendIsListening() {
  return (await canConnect('localhost')) || (await canConnect('127.0.0.1'));
}

async function checkBackendHealth() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);

  try {
    const response = await fetch(`${apiUrl}/health`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ready: false, reason: `/health returned HTTP ${response.status}` };
    }

    const health = await response.json();
    if (
      health?.success !== true ||
      health?.status !== 'ok' ||
      health?.service !== 'bidmob-api'
    ) {
      return { ready: false, reason: 'health response is stale or incompatible' };
    }

    return { ready: true };
  } catch (error) {
    return {
      ready: false,
      reason: error instanceof Error ? error.message : 'health request failed',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function startBackend() {
  console.log('\nBackend is not listening on localhost:5000; starting it for integration checks.');
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: backendDir,
    env: { ...process.env, PORT: '5000' },
    stdio: 'inherit',
  });

  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });

  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const result = await exited;
      throw new Error(
        `Backend exited before becoming ready${result.signal ? ` (${result.signal})` : ` with code ${result.code}`}`,
      );
    }
    if ((await checkBackendHealth()).ready) return child;
    await delay(500);
  }

  await stopBackend(child);
  throw new Error('Backend did not start listening on localhost:5000 within 30 seconds.');
}

async function stopBackend(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;

  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
  });
  child.kill('SIGTERM');

  const stopped = await Promise.race([
    exited.then(() => true),
    delay(10_000).then(() => false),
  ]);
  if (stopped) return;

  child.kill('SIGKILL');
  await exited;
}

async function main() {
  let ownedBackend = null;

  try {
    console.log('\n=== Backend unit and Supertest integration ===');
    await runNpm(backendDir, ['test']);
    if (await backendIsListening()) {
      const health = await checkBackendHealth();
      if (!health.ready) {
        throw new Error(
          `Port 5000 is occupied by a stale or unhealthy backend (${health.reason}). Stop that process and rerun test:all.`,
        );
      }
      console.log('Existing backend passed the /health compatibility check.');
    } else {
      ownedBackend = await startBackend();
    }
    await runNpm(backendDir, ['run', 'test:integration'], { API_URL: apiUrl });

    console.log('\n=== Seed live auction ===');
    await runNpm(backendDir, ['run', 'seed:live']);

    console.log('\n=== Authenticated Socket.IO bid verification ===');
    await runNpm(backendDir, ['run', 'test:socket'], { API_URL: apiUrl });

    console.log('\n=== Desktop and mobile Playwright suites ===');
    await runNpm(frontendDir, ['run', 'test:e2e']);
    await runNpm(frontendDir, ['run', 'test:e2e:live'], { API_URL: apiUrl });

    console.log('\nAll test stages passed.');
  } finally {
    if (ownedBackend) {
      console.log('\nStopping the backend server started by the test runner.');
      await stopBackend(ownedBackend);
    }
  }
}

main().catch((error) => {
  console.error(`\nTest pipeline failed: ${error.message}`);
  process.exitCode = 1;
});
