// Antidraw's SQLite database, in WebAssembly, saved in the browser.
import { drizzle } from 'drizzle-orm/sqlite-proxy'
import initSqlJs from 'sql.js/dist/sql-wasm-browser.js'
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url'
import migrations from 'virtual:migrations'
import * as schema from '@/main/api/schema'
import { load, save } from './storage.js'

const SQL = await initSqlJs({ locateFile: () => wasmUrl })
const saved = await load('db')
const sqlite = new SQL.Database(saved?.data)

if ((saved?.version ?? 0) < migrations.length) {
  sqlite.run('PRAGMA foreign_keys = OFF')
  for (const sql of migrations.slice(saved?.version ?? 0)) sqlite.exec(sql)
}
sqlite.run('PRAGMA foreign_keys = ON')

let inTransaction = false
let timer
function saveSoon() {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    if (inTransaction) return saveSoon()
    const data = sqlite.export()
    // `export` opens the database anew, with the defaults
    sqlite.run('PRAGMA foreign_keys = ON')
    await save('db', { data, version: migrations.length })
  }, 300)
}

export const db = drizzle(
  async (sql, params, method) => {
    const statement = sqlite.prepare(sql)
    try {
      statement.bind(params)
      const rows = []
      while (statement.step()) rows.push(statement.get())
      if (!/^\s*select/i.test(sql)) saveSoon()
      return { rows: method === 'get' ? rows[0] : rows }
    } finally {
      statement.free()
    }
  },
  { schema },
)

// there is one connection, so transactions have to take turns
const transaction = db.transaction.bind(db)
let last = Promise.resolve()
db.transaction = (...args) => {
  const result = last.then(async () => {
    inTransaction = true
    try {
      return await transaction(...args)
    } finally {
      inTransaction = false
    }
  })
  last = result.catch(() => {})
  return result
}
