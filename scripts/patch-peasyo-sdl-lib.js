const fs = require('fs')
const path = require('path')

const packageRoot = path.join(
        __dirname,
        '..',
        'node_modules',
        'peasyo-sdl-lib'
)

const packageJsonPath = path.join(packageRoot, 'package.json')

if (!fs.existsSync(packageJsonPath)) {
        throw new Error('peasyo-sdl-lib is not installed')
}

const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))

if (packageJson.version !== '1.0.2') {
        throw new Error(
                `Expected peasyo-sdl-lib 1.0.2, found ${packageJson.version}`
        )
}

function replaceExactlyOnce (source, original, replacement, marker, label) {
        let count

        if (original instanceof RegExp) {
                const flags = original.flags.includes('g')
                        ? original.flags
                        : `${original.flags}g`
                const matcher = new RegExp(original.source, flags)
                count = [...source.matchAll(matcher)].length
        } else {
                count = source.split(original).length - 1
        }

        // Check the patch marker first so repeated runs cannot duplicate changes.
        if (source.includes(marker)) {
                return source
        }

        if (count !== 1) {
                throw new Error(
                        `Cannot safely patch ${label}: expected one original occurrence, found ${count}`
                )
        }

        return source.replace(original, replacement)
}

const changes = [
        {
                file: 'src/javascript/globals.js',
                label: 'sensor device registry',
                replacements: [
                        {
                                original: /^([ \t]*)sensorInstances\s*:\s*\{/m,
                                replacement: (match, indent) =>
                                        `${indent}sensorDevices: [],\n${match}`,
                                marker: 'sensorDevices: [],',
                        },
                ],
        },
        {
                file: 'src/javascript/sensor/index.js',
                label: 'sensor enumeration cache',
                replacements: [
                        {
                                original: "const Bindings = require('../bindings')\n",
                                replacement: "const Bindings = require('../bindings')\nconst Globals = require('../globals')\n",
                                marker: "const Globals = require('../globals')",
                        },
                        {
                                original: /^([ \t]*)return devices\s*$/m,
                                replacement: (match, indent) =>
                                        `${indent}Globals.sensorDevices = devices\n${match}`,
                                marker: 'Globals.sensorDevices = devices',
                        },
                ],
        },
        {
                file: 'src/javascript/sensor/sensor-instance.js',
                label: 'sensor instance validation',
                replacements: [
                        {
                                original: /^([ \t]*)if \(!Globals\.sensorDevices\.includes\(device\)\) \{ throw Object\.assign\(new Error\("invalid device"\), \{ device \}\) \}/m,
                                replacement: (match, indent) => [
                                        `${indent}const registeredDevice = Globals.sensorDevices.find(`,
                                        `${indent}        sensorDevice => sensorDevice.id === device?.id`,
                                        `${indent})`,
                                        `${indent}if (!registeredDevice) { throw Object.assign(new Error("invalid device"), { device }) }`,
                                        `${indent}device = registeredDevice`,
                                ].join('\n'),
                                marker: 'const registeredDevice = Globals.sensorDevices.find(',
                        },
                ],
        },
]

// DS4_CONTROLLER_WRAPPER_MOTION_V1
// Extend the existing controller API without changing its original methods.
changes.push({
        file: 'src/javascript/controller/index.js',
        label: 'controller-attached DS4 motion API',
        replacements: [
                {
                        original: /^([ \t]*)addMappings \(mappings\) \{/m,
                        replacement: (match, indent) => [
                                `${indent}hasMotionSensor (id, sensor) {`,
                                `${indent}        return typeof Bindings.controller_hasSensor === 'function'`,
                                `${indent}                && Bindings.controller_hasSensor(id, sensor)`,
                                `${indent}}`,
                                '',
                                `${indent}setMotionSensorEnabled (id, sensor, enabled) {`,
                                `${indent}        if (typeof Bindings.controller_setSensorEnabled !== 'function') return false`,
                                `${indent}        Bindings.controller_setSensorEnabled(id, sensor, enabled)`,
                                `${indent}        return true`,
                                `${indent}}`,
                                '',
                                `${indent}getMotionSensorData (id, sensor) {`,
                                `${indent}        if (typeof Bindings.controller_getSensorData !== 'function') return null`,
                                `${indent}        return Bindings.controller_getSensorData(id, sensor)`,
                                `${indent}}`,
                                '',
                                match,
                        ].join('\n'),
                        marker: 'hasMotionSensor (id, sensor)',
                },
        ],
})

// Validate and stage every file before writing any changes.
const staged = changes.map(change => {
        const filePath = path.join(packageRoot, change.file)

        if (!fs.existsSync(filePath)) {
                throw new Error(`Missing expected source file: ${change.file}`)
        }

        let source = fs.readFileSync(filePath, 'utf8')

        for (const replacement of change.replacements) {
                source = replaceExactlyOnce(
                        source,
                        replacement.original,
                        replacement.replacement,
                        replacement.marker,
                        change.label
                )
        }

        return { filePath, source, label: change.label }
})

for (const change of staged) {
        fs.writeFileSync(change.filePath, change.source)
        console.log(`Patched: ${change.label}`)
}

console.log('peasyo-sdl-lib sensor fix applied successfully.')
