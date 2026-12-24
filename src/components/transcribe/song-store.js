// The whole songs a visitor has had transcribed, kept in their own browser: each song as the page shows it,
// with the recording it was made from, so that it is still there after a reload. A run that is still being
// waited for is kept under 'pending', with its recording, so that a reload can pick the wait up again.
const DB = 'note-for-note', STORE = 'songs';
export const PENDING = 'pending';

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function within(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode), request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
export const saveSong = record => within('readwrite', store => store.put(record));
export const loadSong = key => within('readonly', store => store.get(key));
export const dropSong = key => within('readwrite', store => store.delete(key));
// What the list shows, newest first.
export async function listSongs() {
  const all = await within('readonly', store => store.getAll());
  return (all || []).filter(record => record.key !== PENDING && record.data)
    .map(({ key, title, saved, data }) => ({ key, title, saved, kind: data.kind, seconds: data.seconds, notes: data.notes.length }))
    .sort((a, b) => b.saved - a.saved);
}
