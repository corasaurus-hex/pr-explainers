// Each worker owns one compiled revision. SQL never leaves the worker and its tab.
let engine;

async function loadEngine(name, build) {
  const url = file => new URL('./engine/' + name + '/' + file + '?v=' + build.sha256.slice(0, 16), import.meta.url);
  const [bindings, response] = await Promise.all([
    import(url('reader.js').href),
    fetch(url('reader.wasm.gz'), {cache: 'force-cache'}),
  ]);
  if (!response.ok) throw new Error('Download failed (HTTP ' + response.status + ').');
  postMessage({phase: 'Starting DataFusion…'});
  let bytes = new Uint8Array(await response.arrayBuffer());
  // Some servers decode .gz on the way out. Pages normally serves it as a file.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  if (crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (hash !== build.sha256) throw new Error('Build changed during download. Reload the guide.');
  }
  await bindings.default({module_or_path: bytes});
  return bindings;
}

self.onmessage = async ({data: {name, build, topDown, sql, dialect = 'Generic'}}) => {
  try {
    engine ??= await loadEngine(name, build);
    postMessage({phase: 'Planning and running…', running: true});
    const result = JSON.parse(engine.run(sql, topDown, dialect));
    if (result.revision !== build.revision || result.topDown !== topDown || result.dialect !== dialect) {
      throw new Error('The loaded build or setting does not match the selection. Reload the guide.');
    }
    postMessage({result});
  } catch (error) {
    postMessage({failed: error.message || String(error)});
  }
};
