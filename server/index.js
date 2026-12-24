import http from 'node:http';
import { loadConfig } from './config/env.js';
import { initPool } from './config/db.js';
import { createApp } from './app.js';
import { attachYjsWebSocket } from './services/yjsService.js';
import { attachChatWebSocket } from './services/chatWsService.js';

const config = loadConfig();
initPool(config.databaseUrl);

const app = createApp(config);
const httpServer = http.createServer(app);
attachYjsWebSocket(httpServer, config);
attachChatWebSocket(httpServer, config);

httpServer.listen(config.port, () => {
  console.log(`CodeSangam server listening on http://localhost:${config.port}`);
});
