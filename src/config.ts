import { appDir }          from '@itrocks/app-dir'
import { resolveFilePath } from '@itrocks/app-dir'
import { dependencies }   from '@itrocks/dependency'
import { readFile }        from 'node:fs/promises'
import { createRequire }   from 'node:module'
import { dirname }         from 'node:path'
import { join }            from 'node:path'
import { relative }        from 'node:path'
import { resolve }         from 'node:path'
import { parse }           from 'yaml'

export type Config = Record<string, any>

export const config: Config = {}

const pathSources = new Map<string, { path: string; value: unknown }>()

export function configPath(name: string, fallback: string): string
{
	const value = config[name] ?? fallback
	if (typeof value !== 'string') {
		throw new TypeError(`Configuration ${name} must be a path`)
	}
	const source = pathSources.get(name)
	return ((config[name] !== undefined) && (source?.value === value))
		? source.path
		: resolve(appDir, value)
}

async function loadDir(path: string, relativePathSlice = 0)
{
	await loadFile(join(path, 'config.yaml'), relativePathSlice)
	await loadFile(join(path, 'local.yaml'), relativePathSlice)
}

async function loadFile(file: string, relativePathSlice = 0)
{
	let yaml: string
	try {
		yaml = await readFile(file, 'utf-8')
	}
	catch {
		return
	}
	loadYaml(yaml, relativePathSlice ? dirname(file).slice(relativePathSlice) : dirname(file), dirname(file))
}

function loadYaml(buffer: string, path: string, sourceDirectory: string)
{
	const values = parse(buffer)
	const filePath = (value: string) => {
		const baseDir = value.startsWith('/')
			? appDir
			: resolve(sourceDirectory)
		return resolveFilePath(baseDir, value)
	}
	let entryPath: string | undefined
	const moduleReference = (value: unknown) => {
		if (typeof value !== 'string') return value
		if ((value !== '.') && (value !== '@') && !value.startsWith(':') && !value.startsWith('.:')) return value
		entryPath ??= moduleEntry(sourceDirectory)
		const suffix = value.startsWith(':')
			? value
			: value.slice(1)
		return entryPath + suffix
	}

	if (values.compose && (typeof values.compose === 'object') && !Array.isArray(values.compose)) {
		values.compose = Object.fromEntries(Object.entries(values.compose).map(([key, value]) => [
			pathValue(moduleReference(key), path),
			Array.isArray(value)
				? value.map(moduleReference)
				: moduleReference(value)
		]))
	}
	const moduleMap = (settings: Config) => Object.fromEntries(
		Object.entries(settings).map(([key, value]) => [key, moduleReference(value)])
	)
	if (values.routes) {
		values.routes = moduleMap(values.routes)
	}
	if (values.container?.data) {
		values.container = { ...values.container, data: moduleMap(values.container.data) }
	}
	const engine = values.dataSource?.engine
	if ((typeof engine === 'string') && (engine.startsWith('/') || engine.startsWith('./'))) {
		values.dataSource = { ...values.dataSource, engine: filePath(engine) }
	}

	mergeConfig(config, values, path)
	for (const [key, value] of Object.entries(values)) {
		if (typeof value === 'string') {
			pathSources.set(key, { path: filePath(value), value: config[key] })
		}
		else pathSources.delete(key)
	}
}

function mergeConfig(config: Config, merge: Config, path: string, prepend = false, depth = 0)
{
	const entries = prepend
		? Object.entries(config)
		: undefined
	if (entries) {
		for (const key in config) {
			delete config[key]
		}
	}
	Object.entries(merge).forEach(([key, value]) => {
		if (key === '') {
			if (value === null) {
				for (const key in config) {
					delete config[key]
				}
			}
			return
		}
		if (value === null) {
			delete config[key]
			return
		}
		if (!(key in config)) {
			config[key] = pathValue(value, path)
			return
		}
		if (Array.isArray(value)) {
			if (!Array.isArray(config[key])) {
				config[key] = [config[key]]
			}
			config[key].push(...value.map(item => pathValue(item, path)))
			return
		}
		if (Array.isArray(config[key])) {
			config[key].push(pathValue(value, path))
			return
		}
		if (typeof config[key] === 'object') {
			mergeConfig(config[key], value, path, depth ? false : (key === 'menu'), depth + 1)
			return
		}
		config[key] = pathValue(value, path)
	})
	if (entries) {
		for (const [key, value] of entries) {
			config[key] = ((typeof config[key] === 'object') && (typeof value === 'object'))
				? {...config[key], ...value }
				: value
		}
	}
}

function moduleEntry(directory: string): string
{
	const localRequire      = createRequire(resolve(directory, 'package.json'))
	const { exports, name } = localRequire('./package.json')
	const entry             = (name && (exports != null))
		? localRequire.resolve(name)
		: localRequire.resolve('.')
	return './' + relative(directory, entry).replaceAll('\\', '/')
}

function pathValue(value: unknown, path: string): unknown
{
	if ((typeof value === 'string') && value.startsWith('./')) {
		return (path + value.slice(1)).replaceAll('\\', '/')
	}
	if (Array.isArray(value)) {
		return value.map(item => pathValue(item, path))
	}
	if (value && (typeof value === 'object')) {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pathValue(item, path)]))
	}
	return value
}

async function scanModules(path: string, relativePathSlice = 0)
{
	for (const module of await dependencies(path, { allowCycles: true })) {
		await loadDir(join(path, 'node_modules', module), relativePathSlice)
	}
}

export async function scanConfigFiles(path = appDir)
{
	const relativePathSlice = path.startsWith(appDir) ? appDir.length : 0
	await scanModules(path, relativePathSlice)
	await loadDir(path, relativePathSlice)
}
