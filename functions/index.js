const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { onRequest } = require('firebase-functions/v2/https');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { app, configureCloudBackend } = require('./app/index');

if (!getApps().length) {
  initializeApp();
}

configureCloudBackend(getFirestore());

exports.api = onRequest(
  {
    region: 'us-central1',
    memory: '256MiB',
    timeoutSeconds: 60,
  },
  app
);
