const SETTINGS_KEY = 'zetagrind-settings-v1';
let database;

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('zetagrind', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('rounds', { keyPath: 'id' });
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          database = undefined;
        };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('The round database is blocked by another tab.'));
    }).catch(error => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

async function roundRequest(mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('rounds', mode);
    const request = operation(transaction.objectStore('rounds'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || new Error('Round database transaction failed.'));
  });
}

export function loadRounds() {
  return roundRequest('readonly', store => store.getAll());
}

export function saveRound(round) {
  return roundRequest('readwrite', store => store.put(round));
}

export function loadSettings() {
  return JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
}

export function saveSettings(state) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state));
}
