import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
mkdirSync('dist',{recursive:true});
const read=f=>readFileSync(f,'utf8');
const app=read('app.html');
const css=read('index.html').split('const css=\x60')[1].split('\x60;')[0];
writeFileSync('dist/index.html',app.replace('</head>',css+'</head>').replace('· v3','· v5'));
writeFileSync('dist/teacher.html',read('teacher.html'));
writeFileSync('dist/_headers',`/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Cache-Control: no-store
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'
`);
const source=app.split('<script>')[1].split('</script>')[0].replace(/^document\.addEventListener.*$/gm,'').replace(/let LF=null;document\.addEventListener.*/,'let LF=null;');
writeFileSync('grader.mjs',source+`
export function grade(sec,seed,answers){
 const qs=makeQuiz(sec,seed),scores=Array(qs.length/6).fill(0);
 if(qs.length!==answers.length)return null;
 qs.forEach((q,i)=>{if(markQuiz(q,answers[i]))scores[bi(q)]++});
 return scores;
}`);
