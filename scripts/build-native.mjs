import {mkdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
mkdirSync('build',{recursive:true})
const compiler=process.env.CXX||'g++'
const args=/\bcl(\.exe)?$/i.test(compiler)
  ? ['/nologo','/std:c++20','/EHsc','/W4','/O2','native/query.cpp','/Fo:build/query.obj','/Fe:build/query.exe']
  : ['-std=c++20','-O2','-Wall','-Wextra','-pedantic','native/query.cpp','-o',process.platform==='win32'?'build/query.exe':'build/query']
const child=spawnSync(compiler,args,{stdio:'inherit',windowsHide:true})
if (child.error || child.status!==0) {
  console.error(child.error?.message ?? 'Compiler exited with '+child.status)
  console.error('Use GCC 12+, Clang 15+, or set CXX to cl in a Visual Studio developer shell.')
  process.exitCode=1
}
