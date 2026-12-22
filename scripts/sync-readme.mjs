import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const notes=JSON.parse(fs.readFileSync(path.join(root,'release-notes.json'),'utf8'));
const readmePath=path.join(root,'README.md');
let readme=fs.readFileSync(readmePath,'utf8');
const start='<!-- AUTO-RELEASE-NOTES:START -->';
const end='<!-- AUTO-RELEASE-NOTES:END -->';
const items=notes.version===pkg.version?notes.notes.map(item=>'- '+item):['- 当前构建版本为 '+pkg.version+'；请在 release-notes.json 中补充该版本的功能记录。'];
const section=[start,'## 本次版本变更（自动生成）','', '**版本：** '+pkg.version+'（正式版）','',...items,end].join('\n');
if(readme.includes(start)&&readme.includes(end)){
  const a=readme.indexOf(start), b=readme.indexOf(end)+end.length;
  readme=readme.slice(0,a)+section+readme.slice(b);
}else{
  readme=readme.replace(/^# YutuGs-Visual Communication/m, match=>match+'\n\n'+section);
}
readme=readme.replace(/\*\*版本：\*\*[^\n]*/, '**版本：** '+pkg.version+'（正式版）');
fs.writeFileSync(readmePath,readme,'utf8');
console.log('README.md synchronized for '+pkg.version);
