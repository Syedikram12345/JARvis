'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function compilerCandidates(systemRoot) {
  if (!systemRoot) return [];
  return [
    path.win32.join(systemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.win32.join(systemRoot, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
}

function assemblyCandidates(framework, assemblyName) {
  const roots = assemblyName === 'System.Speech.dll'
    ? [framework, path.win32.join(framework, 'WPF')]
    : [framework];
  return roots.map((root) => path.win32.join(root, assemblyName));
}

function resolveAssembly(framework, assemblyName, existsSync = fs.existsSync) {
  return assemblyCandidates(framework, assemblyName).find(existsSync);
}

function compilerArguments({ framework, source, output }) {
  return [
    '-nologo', '-target:exe', '-platform:anycpu', '-optimize+',
    `-out:${output}`,
    `-reference:${framework.speechAssembly}`,
    `-reference:${framework.webExtensionsAssembly}`,
    source,
  ];
}

function build({ platform = process.platform, systemRoot = process.env.SystemRoot, existsSync = fs.existsSync, spawn = spawnSync } = {}) {
  if (platform !== 'win32') throw new Error('The bundled System.Speech helper must be compiled on Windows with the .NET Framework compiler.');
  const compiler = compilerCandidates(systemRoot).find(existsSync);
  if (!compiler) throw new Error('Could not find the .NET Framework C# compiler (csc.exe). Install/enable .NET Framework 4.x, then run npm run build:speech again.');

  const framework = path.dirname(compiler);
  const speechAssembly = resolveAssembly(framework, 'System.Speech.dll', existsSync);
  if (!speechAssembly) throw new Error(`Could not find System.Speech.dll under ${framework} or ${path.win32.join(framework, 'WPF')}. Install/enable the .NET Framework WPF assemblies, then run npm run build:speech again.`);
  const webExtensionsAssembly = resolveAssembly(framework, 'System.Web.Extensions.dll', existsSync);
  if (!webExtensionsAssembly) throw new Error(`Could not find System.Web.Extensions.dll under ${framework}. Install/enable .NET Framework 4.x, then run npm run build:speech again.`);
  const source = path.join(__dirname, 'SpeechWorker.cs');
  const outputDirectory = path.join(__dirname, 'generated');
  const output = path.join(outputDirectory, 'JarvisSpeech.exe');
  fs.mkdirSync(outputDirectory, { recursive: true });
  const args = compilerArguments({ framework: { speechAssembly, webExtensionsAssembly }, source, output });
  const result = spawn(compiler, args, { cwd: framework, encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024 });
  if (result.error) throw new Error(`C# helper compilation failed: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `C# helper compiler exited with ${result.status}.`).trim());
  }
  if (!existsSync(output)) throw new Error('C# helper compiler completed without creating JarvisSpeech.exe.');
  return output;
}

if (require.main === module) {
  try {
    console.log(`Built ${build()}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { build, compilerCandidates, assemblyCandidates, resolveAssembly, compilerArguments };
