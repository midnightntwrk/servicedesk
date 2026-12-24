// Proves contract circuits from Compact 0.36 or later. Holds messages that arrive while the WebAssembly loads, then replays them.
// Workaround for https://github.com/midnightntwrk/servicedesk/issues/393. It signs and submits nothing.
const early = [];
const hold = (event) => early.push(event.data);
addEventListener('message', hold);
const { check, prove } = await import('@midnightntwrk/zkir-v3');
const { serveProofs } = await import('../node_modules/@midnightntwrk/wallet-sdk-prover-client/dist/proof-worker-loop.js');
removeEventListener('message', hold);
serveProofs({ check, prove });
for (const data of early) dispatchEvent(new MessageEvent('message', { data }));
