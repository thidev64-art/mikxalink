import { app } from './app';
import { env } from './config/env';

const server = app.listen(env.PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`
==================================================
🚀 TikWiFi Backend démarré avec succès !
📡 Port           : ${env.PORT}
🌍 Environnement  : ${env.NODE_ENV}
🩺 Santé          : http://localhost:${env.PORT}${env.API_PREFIX}/health
==================================================
  `);
});

// Gestion de l'arrêt gracieux (graceful shutdown)
const handleShutdown = (signal: string) => {
  // eslint-disable-next-line no-console
  console.log(`\nSignal ${signal} reçu. Fermeture gracieuse du serveur HTTP...`);
  server.close(() => {
    // eslint-disable-next-line no-console
    console.log('Serveur HTTP fermé proprement. Arrêt du processus.');
    process.exit(0);
  });

  // Forcer l'arrêt après 10 secondes si des requêtes bloquent
  setTimeout(() => {
    // eslint-disable-next-line no-console
    console.error('Délai dépassé pour l\'arrêt gracieux. Arrêt forcé.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

export default server;
