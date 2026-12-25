// Só para teste em Linux sem chaveiro do sistema. O aplicativo nunca carrega este arquivo.
const { app, safeStorage } = require('electron');
app.whenReady().then(() => { if (!safeStorage.isEncryptionAvailable()) safeStorage.setUsePlainTextEncryption(true); });
