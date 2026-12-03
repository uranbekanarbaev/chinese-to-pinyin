const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb, save, list, hanziCount, speechUsage, reserveSpeech, releaseSpeech, SPEECH_DAILY_LIMIT, SPEECH_PORTION_LIMIT, SAVE_ITEM_LIMIT } = require('../db');
const { chooseExercise, isCorrect, normalizePinyin, pinyinVariants } = require('../exercises');
const ttsModule = require('../tts');
const { entryFor, STARTER, DEFAULT_EXERCISES } = require('../data');
const http = require('node:http');
const { ankiTsv, start, proxyTts } = require('../server');

test('imported Hanzi and HSK dictionaries supply starter data', () => {
  assert.equal(STARTER.length, 10);
  assert.ok(entryFor('你').pinyin);
  assert.ok(entryFor('你好').meaning);
});
test('a saved item is at most 100 characters; the vocabulary as a whole at most 500 Hanzi', () => {
  const db = openDb(':memory:'); const user='guest_12345678';
  assert.equal(hanziCount('你好, world'),2);
  assert.equal(SAVE_ITEM_LIMIT,100);
  assert.equal(save(db,user,{text:'你'.repeat(100)}).used,100);
  const tooLong=save(db,user,{text:'你'.repeat(101)});
  assert.equal(tooLong.status,400); assert.match(tooLong.error,/up to 100 characters/);
  assert.equal(save(db,user,{text:'你'.repeat(99)+'a'.repeat(2)}).status,400, 'the limit counts every character, not only Hanzi');
  assert.equal(save(db,user,{text:'好'.repeat(100)}).used,200);
  assert.equal(save(db,user,{text:'爱'.repeat(100)}).used,300);
  assert.equal(save(db,user,{text:'我'.repeat(100)}).used,400);
  assert.equal(save(db,user,{text:'是'.repeat(100)}).used,500);
  assert.equal(save(db,user,{text:'爱'}).status,409);
  assert.equal(save(db,user,{text:'你'.repeat(100),meaning:'updated'}).used,500);
  assert.equal(list(db,user).length,5); db.close();
});
test('an item with no Chinese character is not saved', () => {
  const db = openDb(':memory:'); const result=save(db,'guest_12345678',{text:'hello 123'});
  assert.equal(result.status,400); assert.match(result.error,/Chinese/); db.close();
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
test('new learner draws from the built-in exercise set', () => {
  for(let i=0;i<30;i++){const ex=chooseExercise([],[],'pinyin',Date.now(),()=>i/30); assert.ok(DEFAULT_EXERCISES.some(item=>item.text===ex.text));}
});
test('wrong answer boosts selection frequency', () => {
  const attempts=[{text:'你好',correct:0,created_at:0}];
  let baseline=0,wrong=0;
  for(let i=0;i<100;i++) { const random=()=>i/100; if(chooseExercise([],[],'pinyin',Date.now(),random).text==='你好')baseline++; if(chooseExercise([],attempts,'pinyin',Date.now(),random).text==='你好')wrong++; }
  assert.ok(wrong>baseline);
});
test('recently presented exercise is deprioritized', () => {
  assert.notEqual(chooseExercise([],[{text:'你好',correct:1,created_at:Date.now()}],'pinyin',Date.now(),()=>0).text,'你好');
});
test('meaning mode skips saved phrases without a real translation', () => {
  const ex=chooseExercise([{text:'你好世界',pinyin:'nǐ hǎo shì jiè',meaning:''}],[],'meaning',Date.now(),()=>0);
  assert.ok(DEFAULT_EXERCISES.some(item=>item.text===ex.text)); assert.ok(ex.meaning);
});
test('Anki export uses importable UTF-8 TSV and neutralizes formulas', () => {
  const tsv=ankiTsv([{text:'你好',pinyin:'nǐ hǎo',meaning:'=malicious\nformula',level:1}]);
  assert.ok(tsv.startsWith('\ufeff')); assert.ok(tsv.includes('你好\tnǐ hǎo\t\'=malicious formula\t1'));
});
test('localhost API works, saves, exercises and exports PDF',async()=>{
  const {server,db}=await start(0,':memory:');
  await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port; const headers={'x-ctp-user':'google_12345678','content-type':'application/json'};
  try{
    const health=await (await fetch(base+'/api/health')).json(); assert.equal(health.version,'2.0.0');
    assert.equal((await fetch(base+'/api/vocabulary',{method:'POST',headers,body:JSON.stringify({text:'你好',pinyin:'nǐ hǎo',meaning:'hello'})})).status,200);
    const list=await (await fetch(base+'/api/vocabulary',{headers})).json();assert.equal(list.used,2);
    const next=await (await fetch(base+'/api/exercises/next?mode=pinyin',{headers})).json();assert.ok(DEFAULT_EXERCISES.some(item=>item.text===next.text));
    const answer=await (await fetch(base+'/api/exercises/answer',{method:'POST',headers,body:JSON.stringify({text:'你好',mode:'pinyin',answer:'ni hao'})})).json();assert.equal(answer.correct,true);assert.deepEqual(answer.answer.variants,{marks:'nǐ hǎo',numbers:'ni3 hao3',plain:'ni hao'});
    const tsv=await (await fetch(base+'/api/export/anki?user=google_12345678')).text();assert.ok(tsv.includes('你好'));
    const pdf=await (await fetch(base+'/api/export/pdf?user=google_12345678')).arrayBuffer();assert.equal(Buffer.from(pdf).subarray(0,4).toString(),'%PDF');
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

test('the correct answer is shown all three ways pinyin can be written, and each way is graded correct', () => {
  assert.deepEqual(pinyinVariants('nǐ hǎo'),{marks:'nǐ hǎo',numbers:'ni3 hao3',plain:'ni hao'});
  assert.deepEqual(pinyinVariants('xiè xie'),{marks:'xiè xie',numbers:'xie4 xie5',plain:'xie xie'});
  assert.deepEqual(pinyinVariants('lǜ sè'),{marks:'lǜ sè',numbers:'lü4 se4',plain:'lü se'});
  assert.deepEqual(pinyinVariants(''),{marks:'',numbers:'',plain:''});
  for(const ex of [{text:'你好',pinyin:'nǐ hǎo'},{text:'谢谢',pinyin:'xiè xie'},{text:'绿色',pinyin:'lǜ sè'},{text:'女儿',pinyin:'nǚ ér'},{text:'为什么',pinyin:'wèi shén me'}]){
    for(const [way,answer] of Object.entries(pinyinVariants(ex.pinyin))) assert.equal(isCorrect('pinyin',answer,ex),true,ex.text+' '+way);
  }
});
test('digits between syllables do not break tone-number grading of saved phrases', () => {
  const ex={text:'为23个',pinyin:'wéi 23 gè'};
  assert.equal(isCorrect('pinyin','wei2 23 ge4',ex),true);
  assert.equal(isCorrect('pinyin','wei2 23 ge3',ex),false);
});

test('speech allowance: 3000 characters per user per day, booked atomically and given back on failure', () => {
  const db=openDb(':memory:'); const user='guest_12345678', other='guest_87654321'; const noon=Date.UTC(2026,8,19,12);
  assert.equal(SPEECH_DAILY_LIMIT,3000); assert.equal(SPEECH_PORTION_LIMIT,100);
  assert.deepEqual(speechUsage(db,user,noon),{used:0,limit:3000,remaining:3000,resetsAt:'2026-09-20T00:00:00.000Z'});
  for(let i=0;i<29;i++) assert.equal(reserveSpeech(db,user,100,noon),true);
  assert.equal(speechUsage(db,user,noon).remaining,100);
  assert.equal(reserveSpeech(db,user,100,noon),true);               // exactly 3000
  assert.equal(reserveSpeech(db,user,1,noon),false);                // one more is refused...
  assert.equal(speechUsage(db,user,noon).used,3000);                // ...and books nothing
  assert.equal(reserveSpeech(db,other,100,noon),true);              // other users have their own allowance
  releaseSpeech(db,user,40,noon);                                   // a failed synthesis gives its characters back
  assert.equal(speechUsage(db,user,noon).remaining,40);
  assert.equal(reserveSpeech(db,user,41,noon),false);
  assert.equal(reserveSpeech(db,user,40,noon),true);
  releaseSpeech(db,user,99999,noon); assert.equal(speechUsage(db,user,noon).used,0,'never below zero');
  assert.equal(reserveSpeech(db,user,100,noon),true);
  const tomorrow=Date.UTC(2026,8,20,0,0,1);                         // a new UTC day starts from zero
  assert.equal(speechUsage(db,user,tomorrow).used,0);
  assert.equal(reserveSpeech(db,user,100,tomorrow),true);
  db.close();
});

async function withServer(fn) {
  const original=ttsModule.synthesize; const calls=[];
  ttsModule.synthesize=async(text)=>{calls.push(text); if(text.includes('FAIL')) throw new Error('all providers failed'); return {audio:Buffer.from('mp3:'+text),provider:'test'};};
  const {server,db}=await start(0,':memory:');
  await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const speak=(text,user='guest_12345678')=>fetch(base+'/api/tts',{method:'POST',headers:{'x-ctp-user':user,'content-type':'application/json'},body:JSON.stringify({text})});
  try { await fn({speak,calls,db,base}); }
  finally { ttsModule.synthesize=original; await new Promise(resolve=>server.close(resolve)); db.close(); }
}
test('TTS accepts portions of up to 100 characters and refuses longer ones without spending anything', async () => withServer(async ({speak,calls,db}) => {
  const ok=await speak('你'.repeat(100)); assert.equal(ok.status,200); assert.equal(ok.headers.get('x-tts-provider'),'test'); assert.equal(calls.length,1);
  const tooLong=await speak('你'.repeat(101)); assert.equal(tooLong.status,400);
  assert.match((await tooLong.json()).error,/limited to 100 characters/);
  assert.equal((await speak('   ')).status,400);
  assert.equal(calls.length,1,'refused requests never reach a provider');
  assert.equal(speechUsage(db,'guest_12345678').used,100);
}));
test('TTS: the 31st portion of a day is refused with 429 and the allowance; another user is unaffected', async () => withServer(async ({speak,calls}) => {
  for(let i=0;i<30;i++) assert.equal((await speak('你'.repeat(100))).status,200);
  const refused=await speak('你');
  assert.equal(refused.status,429);
  const body=await refused.json();
  assert.match(body.error,/Daily voice limit reached \(3,000 characters\)/);
  assert.equal(body.used,3000); assert.equal(body.limit,3000); assert.equal(body.remaining,0); assert.ok(Date.parse(body.resetsAt)>Date.now());
  assert.equal(calls.length,30);
  assert.equal((await speak('你好','guest_87654321')).status,200);
}));
test('TTS: counts characters, not bytes or Hanzi only; a failed synthesis costs nothing', async () => withServer(async ({speak,db}) => {
  assert.equal((await speak('Hello 你好, 😀!')).status,200);        // 12 characters (the emoji is one)
  assert.equal(speechUsage(db,'guest_12345678').used,12);
  const failed=await speak('FAIL 你好'); assert.equal(failed.status,500);
  assert.equal(speechUsage(db,'guest_12345678').used,12,'given back');
}));
