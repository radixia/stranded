import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
test('the shop has a start page', () => assert.ok(existsSync('app/page.jsx')))
