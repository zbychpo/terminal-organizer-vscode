// Injected into the web-extension bundle (esbuild.js --web) so code that references
// the Node globals `process`/`Buffer` still works under the webworker platform target.
import processPolyfill from 'process/browser';
export { processPolyfill as process };
import { Buffer as BufferPolyfill } from 'buffer';
export { BufferPolyfill as Buffer };
