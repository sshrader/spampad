// Loads the built browser bundle in a bare browser-like context, so a bundle that cannot start never ships unnoticed.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, TextEncoder, TextDecoder, URL, URLSearchParams, AbortController, fetch, Headers, Request, Response, WebSocket: globalThis.WebSocket, crypto: globalThis.crypto, atob, btoa };
ctx.window = ctx.self = ctx.globalThis = ctx;
ctx.location = { origin: 'http://localhost', protocol: 'http:', host: 'localhost' };
ctx.navigator = { userAgent: 'test' };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../dist/launch.js', 'utf8') + '\nthis.__api = SpamPadLaunch;', ctx);
for (const name of ['launchBatch', 'creatorFees', 'claimCreatorFees', 'pumpCoinFees', 'payOutPumpFees', 'pumpCreatorFees', 'claimPumpCreatorFees', 'addPumpSplit', 'createPlatform']) assert.strictEqual(typeof ctx.__api[name], 'function', name + ' is missing');
console.log('Bundle loads');
process.exit(0);
