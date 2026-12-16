import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'

// Use only a disposable, migrated LOCAL database and an owner connection.
const databaseUrl = process.env.LOCAL_TEST_DATABASE_URL
if (databaseUrl && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(databaseUrl).hostname)) {
  throw new Error('Database regression tests require a disposable local database')
}
const options = { skip: !databaseUrl, timeout: 20000 }

async function connect() {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000, query_timeout: 10000 })
  await client.connect()
  const { rows } = await client.query('select inet_server_addr()::text as address')
  if (rows[0].address && !['127.0.0.1/32', '127.0.0.1', '::1/128', '::1'].includes(rows[0].address)) {
    await client.end()
    throw new Error('The database server must also be local')
  }
  return client
}

for (const filename of ['roles.sql', 'shared-save.sql', 'assessment-roles.sql']) {
  test(`database permissions: ${filename}`, options, async () => {
    const client = await connect()
    try { await client.query(await readFile(new URL(filename, import.meta.url), 'utf8')) }
    finally { await client.query('rollback').catch(() => {}); await client.end() }
  })
}

async function actAs(client, id, isolation = 'read committed') {
  await client.query(`begin isolation level ${isolation}`)
  await client.query("set local statement_timeout = '8s'")
  await client.query('set local role authenticated')
  await client.query("select set_config('request.jwt.claim.sub', $1, true)", [id])
}

async function race({ isolation = 'read committed', rollbackFirst = false }) {
  const observer = await connect(), first = await connect(), second = await connect()
  const firstId = randomUUID(), secondId = randomUUID()
  try {
    await observer.query('insert into auth.users (id,email) values ($1,$2),($3,$4)', [firstId, `${firstId}@example.test`, secondId, `${secondId}@example.test`])
    await observer.query("update public.profiles set role = 'admin' where id = any($1::uuid[])", [[firstId, secondId]])
    await actAs(first, firstId)
    await actAs(second, secondId, isolation)
    // Establish the second caller's snapshot while both accounts are admins.
    assert.equal((await second.query('select public.is_admin() as allowed')).rows[0].allowed, true)
    const secondPid = (await second.query('select pg_backend_pid() as pid')).rows[0].pid

    await first.query("select public.set_user_role($1, 'researcher')", [secondId])
    let finished = false
    const pending = second.query("select public.set_user_role($1, 'researcher')", [firstId])
      .then(value => ({ value }), error => ({ error }))
      .finally(() => { finished = true })

    // Observe the actual lock wait instead of relying on a sleep to order calls.
    let waiting = false
    const deadline = Date.now() + 4000
    while (!finished && Date.now() < deadline) {
      const { rows } = await observer.query('select wait_event_type, wait_event from pg_stat_activity where pid = $1', [secondPid])
      waiting = rows[0]?.wait_event_type === 'Lock' && rows[0]?.wait_event === 'advisory'
      if (waiting) break
      await delay(20)
    }
    await first.query(rollbackFirst ? 'rollback' : 'commit')
    const outcome = await pending
    await second.query(outcome.error ? 'rollback' : 'commit')
    const { rows } = await observer.query('select id,role from public.profiles where id = any($1::uuid[]) order by id', [[firstId, secondId]])

    assert.equal(rows.filter(row => row.role === 'admin').length, 1, 'Mutual demotions removed every admin')
    assert.equal(waiting, true, 'Concurrent role changes were not serialized')
    if (rollbackFirst) {
      assert.equal(outcome.error, undefined, 'A rolled-back demotion must not revoke the waiting admin')
      assert.equal(rows.find(row => row.id === secondId).role, 'admin')
    } else {
      assert.equal(outcome.error?.code, isolation === 'repeatable read' ? '40001' : '42501')
      assert.equal(rows.find(row => row.id === firstId).role, 'admin')
    }
  } finally {
    await first.query('rollback').catch(() => {})
    await second.query('rollback').catch(() => {})
    await observer.query('delete from auth.users where id = any($1::uuid[])', [[firstId, secondId]])
    await Promise.all([first.end(), second.end(), observer.end()])
  }
}

test('concurrent mutual demotions leave one admin and reject the demoted caller', options, () => race({}))
test('a stale repeatable-read snapshot cannot authorize a demoted admin', options, () => race({ isolation: 'repeatable read' }))
test('rolling back the first demotion releases the lock and lets the other admin proceed', options, () => race({ rollbackFirst: true }))
