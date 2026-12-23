// Routes the Wallet SDK's proof workers to copies that your bundler can build. Import it before anything from the SDK.
// Workaround for https://github.com/midnightntwrk/servicedesk/issues/393. It reads and signs nothing.
const NativeWorker = globalThis.Worker;

// Servers have no Worker.
if (NativeWorker) globalThis.Worker = class extends NativeWorker {
  constructor(url, options) {
    const file = new URL(url, location.href).pathname.split('/').pop();
    if (file === 'proof-worker.js') return new Worker(new URL('./wallet-proof-worker.js', import.meta.url), { type: 'module' });
    if (file === 'proof-worker-zkir-v3.js') return new Worker(new URL('./contract-proof-worker.js', import.meta.url), { type: 'module' });
    super(url, options);
  }
};
