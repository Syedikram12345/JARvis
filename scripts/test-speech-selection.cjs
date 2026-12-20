'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { compilerCandidates, resolveAssembly, compilerArguments } = require('../desktop/build-speech.cjs');

if (process.platform !== 'win32') throw new Error('Run the native speech selection tests on Windows.');
const compiler = compilerCandidates(process.env.SystemRoot).find(fs.existsSync);
if (!compiler) throw new Error('The .NET Framework compiler is required.');
const framework = path.dirname(compiler);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-speech-test-'));
try {
  const output = path.join(directory, 'SpeechSelectionTests.exe');
  const args = compilerArguments({
    framework: {
      speechAssembly: resolveAssembly(framework, 'System.Speech.dll'),
      webExtensionsAssembly: resolveAssembly(framework, 'System.Web.Extensions.dll'),
    },
    source: path.resolve(__dirname, '../desktop/SpeechWorker.cs'),
    output,
  });
  args.push('-main:SpeechSelectionTests', path.resolve(__dirname, '../tests/SpeechSelectionTests.cs'));
  execFileSync(compiler, args, { stdio: 'inherit', timeout: 30000 });
  execFileSync(output, [], { stdio: 'inherit', timeout: 15000 });
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
