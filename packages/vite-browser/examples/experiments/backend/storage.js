// The visitor's copy of the workspace, in this browser only.
const open = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open('antidraw-experiments', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('state')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

async function run(mode, action) {
  const db = await open()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('state', mode)
      const request = action(transaction.objectStore('state'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = transaction.onabort = () =>
        reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export const load = (key) => run('readonly', (store) => store.get(key))
export const save = (key, value) =>
  run('readwrite', (store) => store.put(value, key))
export const clear = () => run('readwrite', (store) => store.clear())
