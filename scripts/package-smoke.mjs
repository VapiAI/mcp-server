#!/usr/bin/env node

import { spawn } from 'node:child_process';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const expectedExecutableName = 'mcp-server';
const expectedToolNames = [
  'ask_vapi_docs',
  'create_assistant',
  'create_call',
  'create_phone_number',
  'create_simulation',
  'create_simulation_personality',
  'create_simulation_scenario',
  'create_simulation_suite',
  'create_tool',
  'get_api_schema',
  'get_assistant',
  'get_call',
  'get_phone_number',
  'get_simulation_run',
  'get_simulation_run_item',
  'get_tool',
  'list_assistants',
  'list_calls',
  'list_phone_numbers',
  'list_simulation_personalities',
  'list_simulation_runs',
  'list_simulation_scenarios',
  'list_simulation_suites',
  'list_simulations',
  'list_tools',
  'load_skill',
  'read_vapi',
  'run_simulations',
  'search_skills',
  'update_assistant',
  'update_phone_number',
  'update_tool',
];

function run(command, args, options) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', rejectRun);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolveRun({ stdout, stderr });
        return;
      }

      rejectRun(
        new Error(
          `${command} ${args.join(' ')} failed (code=${code}, signal=${signal})` +
            `${stderr.trim() ? `\n${stderr.trim()}` : ''}`
        )
      );
    });
  });
}

function startServer(binPath, workingDirectory) {
  const child = spawn(binPath, [], {
    cwd: workingDirectory,
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      VAPI_TOKEN: 'package-smoke-test-token',
      VAPI_MCP_LEGACY_KNOWLEDGE_TOOLS: 'true',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let nextId = 1;
  let stdoutBuffer = '';
  let stderrBuffer = '';

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrBuffer += chunk;
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk;
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop() ?? '';

    for (const line of lines) {
      if (!line.trim()) continue;

      let response;
      try {
        response = JSON.parse(line);
      } catch (error) {
        for (const request of pending.values()) request.reject(error);
        pending.clear();
        continue;
      }

      if (response.id === undefined) continue;
      const request = pending.get(response.id);
      if (!request) continue;

      pending.delete(response.id);
      clearTimeout(request.timeout);
      request.resolve(response);
    }
  });
  child.once('exit', (code, signal) => {
    const diagnostic = stderrBuffer.trim();
    const error = new Error(
      `Installed MCP server exited before responding (code=${code}, signal=${signal})` +
        `${diagnostic ? `: ${diagnostic}` : ''}`
    );
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    pending.clear();
  });

  const request = (method, params) => {
    const id = nextId++;
    return new Promise((resolveRequest, rejectRequest) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        rejectRequest(
          new Error(`Timed out waiting for MCP response to ${method}`)
        );
      }, 10_000);

      pending.set(id, {
        resolve: resolveRequest,
        reject: rejectRequest,
        timeout,
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`
      );
    });
  };

  const notify = (method, params) => {
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`
    );
  };

  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;

    const exited = new Promise((resolveExit) => {
      child.once('exit', resolveExit);
    });
    child.kill();
    await Promise.race([
      exited,
      new Promise((resolveTimeout) => setTimeout(resolveTimeout, 2_000)),
    ]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  };

  return { request, notify, close };
}

const temporaryRoot = await mkdtemp(join(tmpdir(), 'vapi-mcp-package-smoke-'));
const npmCacheDirectory = join(temporaryRoot, 'npm-cache');
let server;

try {
  const packageMetadata = JSON.parse(
    await readFile(join(repositoryRoot, 'package.json'), 'utf8')
  );
  const packResult = await run(
    npmCommand,
    [
      'pack',
      '--ignore-scripts',
      '--json',
      '--pack-destination',
      temporaryRoot,
      '--cache',
      npmCacheDirectory,
    ],
    { cwd: repositoryRoot }
  );
  const packed = JSON.parse(packResult.stdout);
  if (!Array.isArray(packed) || packed.length !== 1 || !packed[0].filename) {
    throw new Error(`Unexpected npm pack output: ${packResult.stdout}`);
  }
  if (packed[0].files.some(({ path }) => path.startsWith('v3/'))) {
    throw new Error('The TypeScript npm package must exclude the Rust preview');
  }

  const tarballPath = join(temporaryRoot, packed[0].filename);
  const consumerDirectory = join(temporaryRoot, 'consumer');
  await mkdir(consumerDirectory);
  await writeFile(
    join(consumerDirectory, 'package.json'),
    JSON.stringify({ name: 'vapi-mcp-package-smoke-consumer', private: true })
  );
  await run(
    npmCommand,
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      tarballPath,
      '--cache',
      npmCacheDirectory,
    ],
    { cwd: consumerDirectory }
  );

  const installedPackageRoot = join(
    consumerDirectory,
    'node_modules',
    '@vapi-ai',
    'mcp-server'
  );
  const installedMetadata = JSON.parse(
    await readFile(join(installedPackageRoot, 'package.json'), 'utf8')
  );

  // Hosted v2 resolves these modules directly from the installed package.
  await run(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import metadata from '@vapi-ai/mcp-server/package.json' with { type: 'json' };
    import { createVapiClient } from '@vapi-ai/mcp-server/dist/client.js';
    import { CallInputSchema } from '@vapi-ai/mcp-server/dist/schemas/index.js';
    import { registerAllTools } from '@vapi-ai/mcp-server/dist/tools/index.js';
    import { createErrorResponse, createSuccessResponse, omitValidationDetails } from '@vapi-ai/mcp-server/dist/tools/utils.js';
    import { registerValidatedTool } from '@vapi-ai/mcp-server/dist/tools/validation.js';
    import { transformCallInput, transformCallOutput } from '@vapi-ai/mcp-server/dist/transformers/index.js';

    assert.equal(metadata.version, ${JSON.stringify(packageMetadata.version)});
    assert.equal(typeof CallInputSchema.parse, 'function');
    for (const fn of [createVapiClient, registerAllTools, createErrorResponse, createSuccessResponse,
      omitValidationDetails, registerValidatedTool, transformCallInput, transformCallOutput]) {
      assert.equal(typeof fn, 'function');
    }
  `], { cwd: consumerDirectory });

  const declaredBins = Object.keys(installedMetadata.bin ?? {});
  if (declaredBins.length !== 1) {
    throw new Error(
      `Expected exactly one declared package bin, found ${declaredBins.length}`
    );
  }
  if (declaredBins[0] !== expectedExecutableName) {
    throw new Error(
      `Expected package bin "${expectedExecutableName}" so npx can resolve it, ` +
        `found "${declaredBins[0]}"`
    );
  }

  const binPath = join(
    consumerDirectory,
    'node_modules',
    '.bin',
    `${expectedExecutableName}${process.platform === 'win32' ? '.cmd' : ''}`
  );
  await access(binPath);

  server = startServer(binPath, consumerDirectory);
  const initialization = await server.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {
      name: 'packed-package-smoke-client',
      version: '1.0.0',
    },
  });
  if (initialization.error) {
    throw new Error(
      `MCP initialization failed: ${JSON.stringify(initialization.error)}`
    );
  }
  if (initialization.result?.serverInfo?.version !== packageMetadata.version) {
    throw new Error(
      `Installed server version ${initialization.result?.serverInfo?.version} ` +
        `did not match package version ${packageMetadata.version}`
    );
  }

  server.notify('notifications/initialized');
  const catalog = await server.request('tools/list', {});
  if (catalog.error) {
    throw new Error(`tools/list failed: ${JSON.stringify(catalog.error)}`);
  }
  const actualToolNames = (catalog.result?.tools ?? [])
    .map((tool) => tool.name)
    .sort();
  if (JSON.stringify(actualToolNames) !== JSON.stringify(expectedToolNames)) {
    throw new Error(
      `Installed tool catalog did not match: ${JSON.stringify(actualToolNames)}`
    );
  }

  const invalidInput = await server.request('tools/call', {
    name: 'get_tool', arguments: { toolId: 'not-a-uuid' },
  });
  const validation = invalidInput.result?.structuredContent?.validationError;
  if (invalidInput.error || invalidInput.result?.isError !== true ||
      validation?.code !== 'INVALID_ARGUMENTS' || validation.issues?.[0]?.path !== 'toolId') {
    throw new Error('Packed consumer did not return the expected field-level validation error');
  }

  const invalidSimulation = await server.request('tools/call', {
    name: 'create_simulation_personality',
    arguments: { name: 'Test', assistant: { maxDurationSeconds: 1 } },
  });
  const simulationValidation = invalidSimulation.result?.structuredContent?.validationError;
  if (invalidSimulation.error || invalidSimulation.result?.isError !== true ||
      simulationValidation?.code !== 'INVALID_ARGUMENTS' ||
      simulationValidation.issues?.[0]?.path !== 'assistant.maxDurationSeconds') {
    throw new Error('Packed consumer did not validate the bundled nested simulation contract');
  }

  console.log(
    `Packed consumer smoke passed for ${packageMetadata.name}@${packageMetadata.version} ` +
      `with ${actualToolNames.length} tools`
  );
} finally {
  await server?.close();
  await rm(temporaryRoot, { recursive: true, force: true });
}
