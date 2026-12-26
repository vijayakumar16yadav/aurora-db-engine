import {mkdirSync,existsSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
mkdirSync('build',{recursive:true})
function run(program,args) {
  const child=spawnSync(program,args,{stdio:'inherit',windowsHide:true})
  if (child.error || child.status!==0) {
    console.error(child.error?.message ?? 'Compiler exited with '+child.status)
    process.exit(1)
  }
}
const compiler=process.env.CXX||'g++'
const matlabClang='C:/Program Files/MATLAB/R2026b/toolbox/sldrt/clang/win64'
const bin=process.env.AURORA_LLVM || (!process.env.CXX && existsSync(join(matlabClang,'clang.exe')) ? matlabClang : '')
if (bin && process.platform==='win32' && process.arch==='x64') {
  // Standalone LLVM does not ship a Windows SDK. Import only the runtime calls
  // needed for bounded input, the query arena and writing result IDs.
  const lld=join(bin,'lld.exe')
  writeFileSync('build/runtime.def','LIBRARY msvcrt.dll\nEXPORTS\ngetchar\nputchar\ncalloc\nexit\nmemcpy\nmemset\n')
  run(lld,['-flavor','link','/lib','/machine:x64','/def:build/runtime.def','/out:build/runtime.lib'])
  run(join(bin,'clang.exe'),['-std=c++20','-O2','-Wall','-Wextra','-Wpedantic','-DAURORA_MINCRT',
    '-fno-exceptions','-fno-rtti','-c','native/query.cpp','-o','build/query.obj'])
  run(lld,['-flavor','link','/entry:aurora_main','/subsystem:console','/nodefaultlib','/out:build/query.exe',
    'build/query.obj','build/runtime.lib'])
} else {
  const args=/\bcl(\.exe)?$/i.test(compiler)
    ? ['/nologo','/std:c++20','/EHsc','/W4','/O2','native/query.cpp','/Fobuild/query.obj','/Febuild/query.exe']
    : ['-std=c++20','-O2','-Wall','-Wextra','-pedantic','native/query.cpp','-o',process.platform==='win32'?'build/query.exe':'build/query']
  run(compiler,args)
}
