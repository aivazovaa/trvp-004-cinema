import path from 'node:path';
import { createApp } from './app.js';
import { config, DEFAULT_DB_PATH } from './config.js';
import { openDatabase } from './db.js';

const file = path.resolve(process.env.DB_PATH || DEFAULT_DB_PATH);
const port = Number(process.env.PORT || 3004);

const db = openDatabase(file);
const server = createApp(db).listen(port, '127.0.0.1', (error) => {
  if (error) {
    console.error(error.code === 'EADDRINUSE'
      ? `Порт ${port} занят. Запустите с другим: PORT=3005 npm start`
      : error);
    db.close();
    process.exit(1);
  }
  console.log(`Касса: http://localhost:${port}`);
  console.log(`База:  ${file}`);
  console.log(`Время кинотеатра: ${config.timeZone}`);
});

function stop() {
  server.close(() => { db.close(); process.exit(0); });
  server.closeAllConnections();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
