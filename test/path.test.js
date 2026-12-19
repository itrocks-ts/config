const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, normalize, resolve } = require('node:path')
const { test } = require('node:test')
const { appDir } = require('@itrocks/app-dir')
const { config, configPath, scanConfigFiles } = require('../cjs/config.js')

const modulePath = (...parts) => join(...parts).replaceAll('\\', '/')

test('resolves dot to the declaring package entry in module settings', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'config-entry-'))
	const packageDir = join(directory, 'node_modules', 'fixture-entry')
	try {
		await mkdir(packageDir, { recursive: true })
		await writeFile(join(directory, 'package.json'), JSON.stringify({
			dependencies: { 'fixture-entry': '1.0.0' },
			main:         'legacy.js'
		}))
		await writeFile(join(directory, 'legacy.js'), 'throw new Error("Entry loaded during configuration")')
		await writeFile(join(directory, 'config.yaml'), [
			'dataPath: .',
			'routes:',
			"  /legacy: '@'",
			''
		].join('\n'))
		await writeFile(join(packageDir, 'package.json'), JSON.stringify({
			exports: { '.': { require: './entry.cjs', default: './entry.mjs' } },
			main:    './unused.js',
			name:    'fixture-entry',
			version: '1.0.0'
		}))
		await writeFile(join(packageDir, 'entry.cjs'), 'throw new Error("Entry loaded during configuration")')
		await writeFile(join(packageDir, 'config.yaml'), [
			'compose:',
			"  ':Base': ['.:Replacement', './another']",
			'container:',
			'  data:',
			"    example: ':Example'",
			'routes:',
			'  /exported: .',
			"  /named: ':Action'",
			''
		].join('\n'))

		await scanConfigFiles(directory)
		const entry = modulePath(packageDir, 'entry.cjs')
		assert.equal(config.routes['/exported'], entry)
		assert.equal(config.routes['/legacy'], modulePath(directory, 'legacy.js'))
		assert.equal(config.routes['/named'], entry + ':Action')
		assert.deepEqual(config.compose[entry + ':Base'], [entry + ':Replacement', modulePath(packageDir, 'another')])
		assert.equal(config.container.data.example, entry + ':Example')
		assert.equal(config.dataPath, '.')
		assert.equal(configPath('dataPath', './data'), directory)
	}
	finally {
		delete config.compose
		delete config.container
		delete config.dataPath
		delete config.routes
		await rm(directory, { force: true, recursive: true })
	}
})

test('normalises relative module paths in the first configuration layer and in overrides', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'config-modules-'))
	try {
		await mkdir(join(directory, 'node_modules'))
		await writeFile(join(directory, 'package.json'), '{"dependencies":{}}')
		await writeFile(join(directory, 'config.yaml'), [
			'compose:',
			"  './base:Base': ['./replacement', '@itrocks/example']",
			'routes:',
			'  /example: ./route:Action',
			''
		].join('\n'))
		await writeFile(join(directory, 'local.yaml'), [
			'compose:',
			"  './base:Base': ./extra",
			''
		].join('\n'))

		await scanConfigFiles(directory)
		assert.deepEqual(config.compose[modulePath(directory, 'base:Base')], [
			modulePath(directory, 'replacement'),
			'@itrocks/example',
			modulePath(directory, 'extra')
		])
		assert.equal(config.routes['/example'], modulePath(directory, 'route:Action'))
	}
	finally {
		delete config.compose
		delete config.routes
		await rm(directory, { force: true, recursive: true })
	}
})

test('configuration paths retain their declaring directory through overrides', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'config-path-'))
	try {
		await mkdir(join(directory, 'node_modules'))
		await writeFile(join(directory, 'package.json'), '{"dependencies":{}}')
		for (const [value, expected] of [
			['./storage', join(directory, 'storage')],
			['../data', resolve(directory, '../data')],
			['/app-data', join(appDir, 'app-data')],
			['//tmp/absolute-data', normalize('/tmp/absolute-data')]
		]) {
			await writeFile(join(directory, 'config.yaml'), `dataPath: ${value}\n`)
			await scanConfigFiles(directory)
			assert.equal(configPath('dataPath', '../data'), expected)
		}
		await writeFile(join(directory, 'local.yaml'), 'dataPath: ./local-storage\n')
		await scanConfigFiles(directory)
		assert.equal(configPath('dataPath', '../data'), join(directory, 'local-storage'))
		delete config.dataPath
		assert.equal(configPath('dataPath', '../data'), resolve(appDir, '../data'))
		config.dataPath = './programmatic'
		assert.equal(configPath('dataPath', '../data'), resolve(appDir, 'programmatic'))
	}
	finally { delete config.dataPath; await rm(directory, { force: true, recursive: true }) }
})

test('resolves YAML data source engines as filesystem paths or package names', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'config-engine-'))
	try {
		await mkdir(join(directory, 'node_modules'))
		await writeFile(join(directory, 'package.json'), '{"dependencies":{}}')
		for (const [engine, expected] of [
			['./engine', join(directory, 'engine')],
			['/app/engine', join(appDir, 'app/engine')],
			['//tmp/engine', normalize('/tmp/engine')],
			['@itrocks/mysql', '@itrocks/mysql']
		]) {
			await writeFile(join(directory, 'config.yaml'), `dataSource:\n  engine: ${JSON.stringify(engine)}\n`)
			await scanConfigFiles(directory)
			assert.equal(config.dataSource.engine, expected)
		}
	}
	finally {
		delete config.dataSource
		await rm(directory, { force: true, recursive: true })
	}
})
