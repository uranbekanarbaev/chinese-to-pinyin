const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb, save, list, hanziCount } = require('../db');
const { chooseExercise, isCorrect, normalizePinyin } = require('../exercises');
const { entryFor, STARTER } = require('../data');
const http = require('node:http');
const { ankiTsv, start, proxyTts } = require('../server');

test('imported Hanzi and HSK dictionaries supply starter data', () => {
  assert.equal(STARTER.length, 10);
  assert.ok(entryFor('你').pinyin);
  assert.ok(entryFor('你好').meaning);
});
test('500 character cap uses Hanzi rather than byte length and allows updates', () => {
  const db = openDb(':memory:'); const user='guest_12345678';
  assert.equal(hanziCount('你好, world'),2);
  assert.equal(save(db,user,{text:'你'.repeat(499)}).used,499);
  assert.equal(save(db,user,{text:'好'}).used,500);
  assert.equal(save(db,user,{text:'爱'}).status,409);
  assert.equal(save(db,user,{text:'你'.repeat(499),meaning:'updated'}).used,500);
  assert.equal(list(db,user).length,2); db.close();
});
test('invalid input and anonymous IDs rejected', () => {
  const db=openDb(':memory:'); assert.equal(save(db,'x',{text:'你'}).status,400);
  assert.equal(save(db,'guest_12345678',{text:'hello'}).status,400); db.close();
});
test('all five exercise modes accept intended answers', () => {
  const ex={text:'你好',pinyin:'nǐ hǎo',meaning:'hello; hi'};
  for(const [mode,answer] of [['pinyin','ni3 hao3'],['characters','你好'],['meaning','hello'],['listen','ni hao'],['speak','你好']]) assert.equal(isCorrect(mode,answer,ex),true,mode);
  assert.equal(isCorrect('pinyin','na hao',ex),false);
  assert.equal(normalizePinyin('nǐ hǎo'),'nihao');
});
test('new learner draws only from ten starter Hanzi', () => {
  for(let i=0;i<20;i++){const ex=chooseExercise([],[],'pinyin',Date.now(),()=>i/20); assert.ok(STARTER.includes(ex.text));}
});
test('wrong answer boosts selection frequency', () => {
  const pool=[entryFor('你'),entryFor('好')]; const attempts=[{text:'好',correct:0,created_at:0}];
  let wrong=0;for(let i=0;i<100;i++) if(chooseExercise(pool,attempts,'pinyin',Date.now(),()=>i/100).text==='好')wrong++;
  assert.ok(wrong>=70);
});
test('recently presented exercise is deprioritized', () => {
  const pool=[entryFor('你'),entryFor('好')];
  assert.equal(chooseExercise(pool,[{text:'你',correct:1,created_at:Date.now()}],'pinyin',Date.now(),()=>0.4).text,'好');
});
test('meaning mode skips saved phrases without a real translation', () => {
  const ex=chooseExercise([{text:'你好世界',pinyin:'nǐ hǎo shì jiè',meaning:''}],[],'meaning',Date.now(),()=>0);
  assert.ok(STARTER.includes(ex.text)); assert.ok(ex.meaning);
});
test('Anki export uses importable UTF-8 TSV and neutralizes formulas', () => {
  const tsv=ankiTsv([{text:'你好',pinyin:'nǐ hǎo',meaning:'=malicious\nformula',level:1}]);
  assert.ok(tsv.startsWith('\ufeff')); assert.ok(tsv.includes('你好\tnǐ hǎo\t\'=malicious formula\t1'));
});
test('localhost API works, saves, exercises and exports PDF',async()=>{
  const {server,db}=start(0,':memory:');
  await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port; const headers={'x-ctp-user':'guest_12345678','content-type':'application/json'};
  try{
    const health=await (await fetch(base+'/api/health')).json(); assert.equal(health.version,'2.0.0');
    assert.equal((await fetch(base+'/api/vocabulary',{method:'POST',headers,body:JSON.stringify({text:'你好',pinyin:'nǐ hǎo',meaning:'hello'})})).status,200);
    const list=await (await fetch(base+'/api/vocabulary',{headers})).json();assert.equal(list.used,2);
    const next=await (await fetch(base+'/api/exercises/next?mode=pinyin',{headers})).json();assert.equal(next.text,'你好');
    const answer=await (await fetch(base+'/api/exercises/answer',{method:'POST',headers,body:JSON.stringify({text:'你好',mode:'pinyin',answer:'ni hao'})})).json();assert.equal(answer.correct,true);
    const tsv=await (await fetch(base+'/api/export/anki?user=guest_12345678')).text();assert.ok(tsv.includes('你好'));
    const pdf=await (await fetch(base+'/api/export/pdf?user=guest_12345678')).arrayBuffer();assert.equal(Buffer.from(pdf).subarray(0,4).toString(),'%PDF');
    const html=await (await fetch(base+'/')).text();assert.ok(html.includes('My dictionary'));
  }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});
test('TTS proxy retries transient local-provider failures', async () => {
  let calls=0;const mock=http.createServer((req,res)=>{calls++;if(calls<3){res.writeHead(503);res.end('retry');}else{res.writeHead(200,{'content-type':'audio/mpeg'});res.end('audio');}});
  await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));
  process.env.CTP_TTS_BACKEND_URL='http://127.0.0.1:'+mock.address().port;
  try { const bytes=await proxyTts('你好');assert.equal(bytes.toString(),'audio');assert.equal(calls,3); }
  finally { delete process.env.CTP_TTS_BACKEND_URL;await new Promise(resolve=>mock.close(resolve)); }
});
