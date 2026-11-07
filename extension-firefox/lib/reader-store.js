/* CTPReaderStore — hands a file from the popup to the reader page (a File cannot go through chrome.storage).
     put(file) → Promise<void>        take() → Promise<File | null>   (the file is removed when taken) */
(() => {
  const open = () => new Promise((resolve, reject) => {
    const request = indexedDB.open('ctp-reader', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const run = async (mode, work) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', mode), store = tx.objectStore('files'), result = work(store);
      tx.oncomplete = () => { db.close(); resolve(result && result.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  };
  self.CTPReaderStore = {
    put: file => run('readwrite', store => store.put({ blob: file, name: file.name || 'picture', type: file.type || '' }, 'pending')),
    async take() {
      const record = await run('readonly', store => store.get('pending'));
      if (!record) return null;
      await run('readwrite', store => store.delete('pending'));
      return new File([record.blob], record.name, { type: record.type || record.blob.type });
    },
  };
})();
