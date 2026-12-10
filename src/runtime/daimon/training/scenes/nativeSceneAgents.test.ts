import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { capturedTurn, ledgerMemories, NativeSceneAgents, readTurnArtifacts } from './nativeSceneAgents.js';

const message = (usage: Record<string, number>, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ event: { type: 'message_end', message: { role: 'assistant', usage, ...extra } } });

/** A stand-in for `daimon-runtime native-agent`: same line protocol, same trace files. */
const FAKE_HOST = `
const fs = require('node:fs'); const path = require('node:path'); const readline = require('node:readline');
const config = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--config') + 1], 'utf8'));
if (config.agent.id === 'crash') process.exit(3);
if (config.agent.id === 'garbage') { console.log('hello'); process.exit(0); }
const home = config.runtimeHomePath;
console.log(JSON.stringify({ op: 'ready', agentId: config.agent.id }));
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (request.op === 'stop') { console.log(JSON.stringify({ id: request.id, ok: true, text: '', durationMs: 0 })); process.exit(0); }
  const wake = request.event.id;
  if (request.event.text === 'die') process.exit(4);
  if (request.event.text === 'hang') return;
  if (request.event.text === 'refuse') { console.log(JSON.stringify({ id: request.id, ok: false, error: 'refused' })); return; }
  fs.mkdirSync(path.join(home, 'telemetry', 'turns'), { recursive: true });
  fs.writeFileSync(path.join(home, 'telemetry', 'turns', wake + '.json'), JSON.stringify({ schema: 'daimon.turn_trace.v1', turn_id: 'turn-' + wake }));
  const raw = path.join(home, 'private-training', 'pi', 'raw', 'turns', '1-' + wake);
  fs.mkdirSync(raw, { recursive: true });
  fs.writeFileSync(path.join(raw, 'manifest.json'), JSON.stringify({ schema: 'daimon.pi.raw_training_capture.v2' }));
  fs.writeFileSync(path.join(raw, 'events.ndjson'), JSON.stringify({ event: { type: 'message_end', message: { role: 'assistant', usage: { input: 3, output: 4, cacheRead: 5, cacheWrite: 6 },
    ...(request.event.text === 'fail' ? { stopReason: 'error', errorMessage: 'quota' } : {}) } } }) + '\\n');
  fs.mkdirSync(path.join(home, 'memory'), { recursive: true });
  fs.appendFileSync(path.join(home, 'memory', 'events.jsonl'), JSON.stringify({ type: 'memory.claimed', content: { text: 'remembered ' + wake } }) + '\\n');
  console.log('not json');
  console.log(JSON.stringify({ id: request.id, ok: true, text: 'reply to ' + request.event.text + (config.world ? ' with ' + process.env.SCENE_WORLD_TOKEN : ''), durationMs: 7 }));
});`;

let folder: string | undefined;
afterEach(async () => { if (folder) await rm(folder, { recursive: true, force: true }); folder = undefined; });

const agents = async (wakeTimeoutMs = 5_000): Promise<NativeSceneAgents> => {
  folder = await mkdtemp(path.join(tmpdir(), 'native-scene-'));
  const host = path.join(folder, 'host.cjs');
  await writeFile(host, FAKE_HOST);
  return new NativeSceneAgents({ command: [process.execPath, host], root: path.join(folder, 'agents'), runId: 'run-1',
    endpoint: { baseUrl: 'https://proxy/v1', compatibility: 'openai' }, keyEnv: 'SCENE_MODEL_KEY', environment: { PATH: process.env.PATH }, wakeTimeoutMs });
};

describe('Daimon native scene agents', () => {
  it('sums usage over assistant messages and keeps only the last provider error', () => {
    const events = ['', 'junk', message({ input: 1, output: 2, cacheRead: 3 }, { stopReason: 'error', errorMessage: 'boom' }), JSON.stringify({ event: { type: 'message_end', message: { role: 'user' } } }), message({ output: 1 })].join('\n');
    expect(capturedTurn(events)).toEqual({ tokens: { input: 1, output: 3, cached: 3 } });
    expect(capturedTurn(message({}, { stopReason: 'error' }))).toEqual({ tokens: { input: 0, output: 0, cached: 0 }, error: 'provider error' });
  });

  it('reads remembered texts from the ledger, skipping audits and junk', () => {
    const ledger = ['', 'junk', JSON.stringify({ type: 'memory.claimed', content: { text: 'a' } }), JSON.stringify({ type: 'memory.claimed', tags: ['turn-audit'], content: { text: 'audit' } }),
      JSON.stringify({ type: 'other', content: { text: 'x' } }), JSON.stringify({ type: 'memory.claimed', content: {} })].join('\n');
    expect(ledgerMemories(ledger)).toEqual(['a']);
  });

  it('finds the trace files a wake wrote, and none when there are none', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'native-scene-'));
    expect(await readTurnArtifacts(folder, 'w1')).toEqual({ formats: [], tokens: { input: 0, output: 0, cached: 0 } });
    await mkdir(path.join(folder, 'telemetry', 'turns'), { recursive: true });
    await mkdir(path.join(folder, 'telemetry', 'world-trajectories'), { recursive: true });
    await writeFile(path.join(folder, 'telemetry', 'turns', 'w1.json'), JSON.stringify({ schema: 'daimon.turn_trace.v1', turn_id: 't1' }));
    await writeFile(path.join(folder, 'telemetry', 'world-trajectories', 't1.json'), JSON.stringify({ schema: 'daimon.world_trajectory.v1' }));
    await mkdir(path.join(folder, 'private-training', 'pi', 'raw', 'turns', '9-w1'), { recursive: true });
    await writeFile(path.join(folder, 'private-training', 'pi', 'raw', 'turns', '9-w1', 'manifest.json'), '{}');
    expect(await readTurnArtifacts(folder, 'w1')).toEqual({ turnId: 't1', formats: ['daimon.turn_trace.v1', 'daimon.world_trajectory.v1'], tokens: { input: 0, output: 0, cached: 0 } });
  });

  it('runs one host process per agent and joins each wake to its traces', async () => {
    const port = await agents();
    const agent = await port.start({ id: 'mara', name: 'Mara', instructions: 'Be Mara.', model: 'opus', role: 'character', world: { url: 'http://127.0.0.1:1/v1/world', token: 'world-secret' } });
    const config = JSON.parse(await readFile(path.join(folder!, 'agents', 'mara', 'native-agent-world.json'), 'utf8')) as Record<string, unknown>;
    expect(config).toMatchObject({ version: 'daimon.native-agent-host.v1', model: { name: 'claude-opus-5-5', auth: { method: 'api_key', keyEnv: 'SCENE_MODEL_KEY' } }, world: { url: 'http://127.0.0.1:1/v1/world', tokenEnv: 'SCENE_WORLD_TOKEN' }, worldTools: 'verbs' });
    expect(JSON.stringify(config)).not.toContain('world-secret');
    expect(JSON.parse(await readFile(path.join(folder!, 'agents', 'mara', 'native-agent.json'), 'utf8'))).not.toHaveProperty('world');
    expect((await agent.wake({ id: 'w0', kind: 'message', text: 'scene', transportText: '{}' })).text).toBe('reply to scene with world-secret');
    expect(await agent.wake({ id: 'w1', kind: 'message', text: 'hola' })).toEqual({ ok: true, text: 'reply to hola', turnId: 'turn-w1',
      formats: ['daimon.turn_trace.v1', 'daimon.pi.raw_training_capture.v2'], tokens: { input: 3, output: 4, cached: 11 }, durationMs: 7 });
    expect(await agent.wake({ id: 'w2', kind: 'message', text: 'fail' })).toMatchObject({ ok: false, text: '', error: 'quota' });
    expect(await agent.wake({ id: 'w3', kind: 'message', text: 'refuse' })).toMatchObject({ ok: false, error: 'refused', tokens: { input: 0, output: 0, cached: 0 } });
    expect(await port.memories('mara')).toEqual(['remembered w0', 'remembered w1', 'remembered w2']);
    expect(await port.memories('nobody')).toEqual([]);
    await agent.fresh!();
    await agent.fresh!();
    expect((await agent.wake({ id: 'w5', kind: 'message', text: 'again' })).text).toBe('reply to again');
    await agent.stop();
    expect(await agent.wake({ id: 'w4', kind: 'message', text: 'late' })).toMatchObject({ ok: false, error: expect.stringContaining('native agent exited') });
    await agent.stop();
  });

  it('fails a wake that times out or whose host dies', async () => {
    const port = await agents(300);
    const agent = await port.start({ id: 'judge', name: 'Judge', instructions: 'Grade.', model: 'custom-model', role: 'judge' });
    expect(await agent.wake({ id: 'w1', kind: 'manual', text: 'hang' })).toMatchObject({ ok: false, error: 'wake timed out' });
    expect(await agent.wake({ id: 'w2', kind: 'manual', text: 'die' })).toMatchObject({ ok: false, error: 'native agent exited with 4' });
  });

  it('refuses a host that does not start', async () => {
    const port = await agents();
    await expect(port.start({ id: 'crash', name: 'c', instructions: 'x', model: 'sonnet', role: 'director' })).rejects.toThrow('native agent crash exited with 3');
    await expect(port.start({ id: 'garbage', name: 'g', instructions: 'x', model: 'sonnet', role: 'director' })).rejects.toThrow('native agent garbage did not start: hello');
  });
});
