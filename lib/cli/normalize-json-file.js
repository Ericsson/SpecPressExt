#!/usr/bin/env node
// normalize-json-file.js — CLI wrapper for RAN4 JSON file normalization
//
// Usage: node lib/cli/normalize-json-file.js <path-to-json-file>
//
// lib/ is CommonJS; the RAN4 library is compiled to ES modules in dist/lib/ran4 (npm run build)
// and is therefore loaded with dynamic import().

async function main() {
  const filePath = process.argv[2]
  if (!filePath) {
    console.error('Usage: node lib/cli/normalize-json-file.js <path-to-json-file>')
    process.exit(1)
  }

  const { normalizeJsonFile } = await import('../../dist/lib/ran4/Utils.js')
  try {
    const absPath = await normalizeJsonFile(filePath)
    console.log(`Normalized: ${absPath}`)
  } catch (e) {
    console.error(`Error: '${filePath}' is not a valid RAN4 JSON file.\n  ${e.message}`)
    process.exit(1)
  }
}

main()
