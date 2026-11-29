import { serve } from '.';
import { sendNotification } from './helpers';
import * as Logger from './logger';

process.on('uncaughtException', function (err) {
  sendNotification('Неперехваченное исключение, завершение работы');
  Logger.log('Неперехваченное исключение, завершение работы:');
  Logger.error(err.stack);
  process.exit(1);
});

try {
  Logger.log('Сервер Голос запущен');

  const server = serve();

  process.on('SIGINT', function () {
    sendNotification('Получен SIGINT, завершение работы');
    Logger.log('Получен SIGINT, завершение работы');
    if (server) {
      server.close(function (err: any) {
        if (err) {
          Logger.error(err.stack || err.toString());
        }
        process.exit();
      });
    }
  });
} catch (err: any) {
  sendNotification('Исключение в main, завершение работы');
  Logger.log('Исключение в main, завершение работы:');
  Logger.error(err.stack);
  process.exit(128);
}
