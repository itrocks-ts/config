const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { join, relative } = require('node:path')
const { test } = require('node:test')
const { appDir, resolveFilePath } = require('@itrocks/app-dir')
const { config, scanConfigFiles } = require('../cjs/config.js')

test('package entries inside the application use application-root paths on every platform', async () => {
	const temporary = join(appDir, 'tmp')
	await mkdir(temporary, { recursive: true })
	const directory = await mkdtemp(join(temporary, 'config-entry-'))
	const packageDir = join(directory, 'node_modules', 'fixture-entry')
	try {
		await mkdir(join(packageDir, 'cjs'), { recursive: true })
		await writeFile(join(directory, 'package.json'), '{"dependencies":{"fixture-entry":"1.0.0"}}')
		await writeFile(join(packageDir, 'package.json'), JSON.stringify({
			exports: './cjs/entry.js',
			name: 'fixture-entry',
			version: '1.0.0'
		}))
		await writeFile(join(packageDir, 'cjs', 'entry.js'), 'module.exports = {}')
		await writeFile(join(packageDir, 'config.yaml'), [
			'compose:',
			"  '@itrocks/storage:DataSource': .",
			'routes:',
			"  /fixture: ':Action'",
			''
		].join('\n'))

		await scanConfigFiles(directory)
		const entry = '/' + relative(appDir, join(packageDir, 'cjs', 'entry.js')).replaceAll('\\', '/')
		assert.equal(config.compose['@itrocks/storage:DataSource'], entry)
		assert.equal(config.routes['/fixture'], entry + ':Action')
		assert.equal(require.resolve(resolveFilePath(appDir, entry)), join(packageDir, 'cjs', 'entry.js'))
	}
	finally {
		delete config.compose
		delete config.routes
		await rm(directory, { force: true, recursive: true })
	}
})
