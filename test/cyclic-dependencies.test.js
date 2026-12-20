const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { config, scanConfigFiles } = require('../cjs/config.js')

test('third-party cycles do not prevent dependency and application configuration loading', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'config-cycle-'))
	try {
		for (const [name, required] of Object.entries({
			state: ['view'],
			view: ['state'],
			feature: ['state', 'base'],
			base: []
		})) {
			const packageDir = join(directory, 'node_modules', name)
			await mkdir(packageDir, { recursive: true })
			await writeFile(join(packageDir, 'package.json'), JSON.stringify({
				name,
				version: '1.0.0',
				dependencies: Object.fromEntries(required.map(dependency => [dependency, '1.0.0']))
			}))
			if (name === 'base' || name === 'feature') {
				await writeFile(join(packageDir, 'config.yaml'), 'cycleFixture:\n  order: [' + name + ']\n')
			}
		}
		await writeFile(join(directory, 'config.yaml'), 'cycleFixture:\n  order: [application]\n')
		await scanConfigFiles(directory)
		assert.deepEqual(config.cycleFixture.order, ['base', 'feature', 'application'])
	}
	finally {
		delete config.cycleFixture
		await rm(directory, { force: true, recursive: true })
	}
})
