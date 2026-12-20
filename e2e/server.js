// The app against the offline stubs, for Playwright.
import { startStubs } from './stubs.js';

await startStubs();
const { server } = await import('../server.js');
server.listen(3199);
