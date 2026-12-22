import {spawn} from 'node:child_process';
const loopback = /^http:\/\/127\.0\.0\.1:\d+$/;
if (!loopback.test(process.env.VAPI_BASE_URL) || !process.env.VAPI_TOKEN) throw Error('Fixture required');
if (!loopback.test(process.env.KNOWLEDGE_MIRROR_URL)) process.env.KNOWLEDGE_MIRROR_URL = 'http://127.0.0.1:1';
const child = spawn('../../../../v3/target/debug/vapi-mcp', [], {stdio:'inherit'});
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => child.kill(signal));
child.on('exit', code => process.exit(code ?? 1));
