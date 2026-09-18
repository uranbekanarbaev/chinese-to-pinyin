#!/usr/bin/env node
/**
 * build-dict.js — downloads CC-CEDICT and builds extension/lib/dict.js
 * Usage: node scripts/build-dict.js
 *
 * License: CC-CEDICT data is CC-BY-SA 4.0 https://cc-cedict.org
 */

'use strict';

const https = require('node:https');
const zlib  = require('node:zlib');
const fs    = require('node:fs');
const path  = require('node:path');

const OUT_FILE = path.join(__dirname, '..', 'extension', 'lib', 'dict.js');
const URL      = 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz';
const MAX_ENTRIES = 25000;

// ── Fallback HSK 1-2 dict (used when download fails) ─────────────────────
const FALLBACK = {
  "啊":"(particle for exclamation or question)",
  "爱":"to love; love",
  "八":"eight",
  "爸爸":"dad; father",
  "杯子":"cup; glass",
  "北京":"Beijing",
  "本":"measure word for books",
  "不":"no; not",
  "不客气":"you're welcome",
  "菜":"dish; vegetable",
  "茶":"tea",
  "吃":"to eat",
  "出租车":"taxi",
  "打电话":"to make a phone call",
  "大":"big; large",
  "的":"possessive particle; (adjective suffix)",
  "点":"point; dot; o'clock",
  "电脑":"computer",
  "电视":"television; TV",
  "电影":"movie; film",
  "东西":"thing; stuff",
  "都":"all; both",
  "读":"to read",
  "对不起":"sorry; excuse me",
  "多":"many; much",
  "多少":"how many; how much",
  "儿子":"son",
  "二":"two",
  "饭店":"hotel; restaurant",
  "飞机":"airplane",
  "分钟":"minute",
  "高兴":"happy; pleased",
  "个":"(measure word for people and many objects)",
  "工作":"work; job",
  "狗":"dog",
  "汉语":"Chinese language",
  "好":"good; well",
  "号":"number; date",
  "喝":"to drink",
  "和":"and; with",
  "很":"very; quite",
  "后面":"behind; at the back",
  "回":"to return; to go back",
  "会":"can; be able to",
  "几":"how many; several",
  "家":"home; family",
  "叫":"to call; to be called",
  "今天":"today",
  "九":"nine",
  "开":"to open",
  "看":"to look; to watch",
  "看见":"to see; to catch sight of",
  "块":"piece; lump; yuan (currency)",
  "来":"to come",
  "老师":"teacher",
  "了":"(completion particle); already",
  "冷":"cold",
  "里":"inside; in",
  "六":"six",
  "吗":"question particle",
  "买":"to buy",
  "猫":"cat",
  "没关系":"it doesn't matter; never mind",
  "没有":"not have; there is not",
  "妹妹":"younger sister",
  "们":"plural suffix for pronouns",
  "米饭":"rice (cooked)",
  "明天":"tomorrow",
  "名字":"name",
  "哪":"which",
  "那":"that",
  "呢":"(question particle)",
  "能":"can; to be able to",
  "你":"you",
  "你好":"hello; hi",
  "年":"year",
  "女儿":"daughter",
  "朋友":"friend",
  "漂亮":"beautiful; pretty",
  "苹果":"apple",
  "七":"seven",
  "前面":"in front; ahead",
  "钱":"money",
  "请":"please; to invite",
  "去":"to go",
  "热":"hot",
  "人":"person; people",
  "认识":"to know (a person); to recognize",
  "日":"day; sun",
  "三":"three",
  "商店":"shop; store",
  "上":"above; on top of; to go up",
  "上午":"morning; forenoon",
  "少":"few; little",
  "谁":"who",
  "什么":"what",
  "时候":"time; moment",
  "是":"to be; is; are",
  "书":"book",
  "水":"water",
  "水果":"fruit",
  "睡觉":"to sleep; to go to bed",
  "说":"to say; to speak",
  "四":"four",
  "岁":"year (of age)",
  "他":"he; him",
  "她":"she; her",
  "太":"too; also; very",
  "天气":"weather",
  "听":"to listen",
  "同学":"classmate",
  "我":"I; me",
  "我们":"we; us",
  "五":"five",
  "喜欢":"to like; to be fond of",
  "下":"below; under; to go down",
  "下午":"afternoon",
  "下雨":"to rain",
  "先生":"mister; sir; husband",
  "现在":"now; at present",
  "想":"to want; to think",
  "小":"small; little",
  "小姐":"miss; young lady",
  "些":"some; a few",
  "写":"to write",
  "谢谢":"thank you",
  "星期":"week",
  "学生":"student",
  "学习":"to study; to learn",
  "学校":"school",
  "一":"one",
  "衣服":"clothing; clothes",
  "医生":"doctor",
  "医院":"hospital",
  "椅子":"chair",
  "一些":"some; a few",
  "英语":"English (language)",
  "有":"to have; there is",
  "月":"month; moon",
  "再见":"goodbye; see you",
  "在":"at; in; on",
  "怎么":"how; why",
  "怎么样":"how about; how is it",
  "这":"this",
  "中国":"China",
  "中文":"Chinese (written); Chinese language",
  "住":"to live; to reside",
  "字":"character; word",
  "左面":"left side",
  "右面":"right side",
  "坐":"to sit; to take (transport)",
  "昨天":"yesterday",
  "一起":"together",
  "孩子":"child",
  "公司":"company; firm",
  "已经":"already",
  "或者":"or; either … or",
  "然后":"then; after that",
  "因为":"because",
  "所以":"therefore; so",
  "虽然":"although; even though",
  "但是":"but; however",
  "如果":"if",
  "还是":"or; still; had better",
  "一直":"always; straight; continuously",
  "自己":"oneself; self",
  "时间":"time",
  "地方":"place; region",
  "事情":"matter; affair; thing",
  "问题":"question; problem",
  "方法":"method; way",
  "机会":"opportunity; chance",
  "需要":"to need; to require",
  "可以":"can; may; possible",
  "应该":"should; ought to",
  "觉得":"to feel; to think",
  "知道":"to know",
  "希望":"hope; to hope",
  "帮助":"to help; help",
  "开始":"to start; beginning",
  "结束":"to end; to finish",
  "继续":"to continue",
  "通过":"to pass through; by means of",
  "发展":"to develop; development",
  "关系":"relation; relationship",
  "情况":"situation; condition",
  "重要":"important",
  "一样":"same; equal",
  "不同":"different; not the same",
  "同样":"same; in the same way",
  "非常":"very; extremely",
  "特别":"especially; particular",
  "真正":"real; genuine",
  "其实":"actually; in fact",
  "当然":"of course; certainly",
  "最后":"final; last; finally",
  "第一":"first; number one",
  "另外":"moreover; besides",
  "而且":"moreover; furthermore",
  "不但":"not only",
  "对于":"regarding; as for",
  "根据":"according to; based on",
  "通常":"usually; generally",
  "直接":"direct; directly",
  "基本":"basic; fundamental",
  "主要":"main; major; primary",
  "其他":"other; else",
  "包括":"to include; including",
  "分别":"separately; respectively",
  "经常":"often; frequently",
  "已经":"already",
  "将来":"future; in the future",
  "以后":"after; afterwards; later",
  "以前":"before; previously",
  "同时":"at the same time; simultaneously",
  "最近":"recently; lately",
  "以上":"above; more than",
  "全部":"all; complete; total",
  "大家":"everyone; all",
  "一般":"general; ordinary; usually",
  "使用":"to use; to employ",
  "了解":"to understand; to know",
  "认为":"to think; to consider",
  "表示":"to express; to indicate",
  "进行":"to carry out; to conduct",
  "比较":"to compare; relatively",
  "可能":"possible; maybe",
  "应该":"should; ought to",
  "已经":"already",
  "只是":"just; only",
  "一定":"certain; sure; must",
  "做":"to do; to make",
  "来":"to come",
  "去":"to go",
  "上":"to go up; above",
  "下":"to go down; below",
  "出":"to go out; to come out",
  "进":"to enter; to go in",
  "看":"to look; to read",
  "说":"to say; to speak",
  "想":"to think; to want",
  "用":"to use",
  "会":"can; meeting",
  "没":"no; not have",
  "也":"also; too",
  "就":"then; right away",
  "了":"(past tense particle)",
  "过":"to pass; (experience particle)",
  "到":"to arrive; to go to",
  "着":"(ongoing action particle)",
  "还":"still; also",
  "又":"again; also",
  "再":"again; once more",
  "更":"more; even more",
  "最":"most; -est",
  "很":"very",
  "挺":"quite; rather",
  "比":"to compare; than",
  "跟":"with; and; to follow",
  "把":"(disposal particle)",
  "被":"by (passive particle)",
  "让":"to let; to allow",
  "给":"to give; for",
  "从":"from; since",
  "向":"toward; in the direction of",
  "对":"correct; toward; to",
  "为":"for; because of",
  "按":"according to; to press",
  "日本":"Japan",
  "美国":"United States; America",
  "英国":"United Kingdom",
  "法国":"France",
  "德国":"Germany",
  "韩国":"South Korea",
  "北":"north",
  "南":"south",
  "东":"east",
  "西":"west",
  "上海":"Shanghai",
  "广州":"Guangzhou",
  "深圳":"Shenzhen",
  "公园":"park",
  "图书馆":"library",
  "超市":"supermarket",
  "银行":"bank",
  "邮局":"post office",
  "地铁":"subway; metro",
  "火车":"train",
  "汽车":"automobile; car",
  "自行车":"bicycle",
  "公共汽车":"bus",
  "手机":"mobile phone; cell phone",
  "电话":"telephone; phone call",
  "网络":"network; internet",
  "照片":"photograph; picture",
  "颜色":"color",
  "红色":"red",
  "绿色":"green",
  "蓝色":"blue",
  "白色":"white",
  "黑色":"black",
  "黄色":"yellow",
  "音乐":"music",
  "运动":"sport; exercise; movement",
  "足球":"soccer; football",
  "游泳":"to swim; swimming",
  "旅游":"to travel; tourism",
  "画":"to draw; picture",
  "唱歌":"to sing",
  "跳舞":"to dance",
  "爱好":"hobby; interest",
  "身体":"body; health",
  "眼睛":"eye",
  "鼻子":"nose",
  "嘴":"mouth",
  "头":"head",
  "手":"hand",
  "脚":"foot; leg",
  "高":"tall; high",
  "矮":"short (height)",
  "胖":"fat; plump",
  "瘦":"thin; lean",
  "早上":"morning",
  "晚上":"evening; night",
  "中午":"noon; midday",
  "上个月":"last month",
  "下个月":"next month",
  "上个星期":"last week",
  "下个星期":"next week",
  "一月":"January",
  "二月":"February",
  "三月":"March",
  "四月":"April",
  "五月":"May",
  "六月":"June",
  "七月":"July",
  "八月":"August",
  "九月":"September",
  "十月":"October",
  "十一月":"November",
  "十二月":"December",
  "星期一":"Monday",
  "星期二":"Tuesday",
  "星期三":"Wednesday",
  "星期四":"Thursday",
  "星期五":"Friday",
  "星期六":"Saturday",
  "星期天":"Sunday",
  "天":"sky; day",
  "月":"month; moon",
  "年":"year",
  "分":"minute; to divide",
  "秒":"second (time)",
  "小时":"hour",
  "半":"half",
  "刚才":"just now; a moment ago",
  "马上":"immediately; right away",
  "以后":"after; afterwards",
  "以前":"before; previously",
  "一下":"once; (softens tone of verb)",
  "有点":"a bit; somewhat",
  "一点":"a little; a bit",
  "好吧":"OK; alright",
  "对啊":"that's right; yes",
  "是的":"yes; correct",
  "好的":"OK; good; yes",
  "不行":"won't do; not OK",
  "行":"OK; to go; to walk",
  "哦":"oh (surprise or understanding)",
  "嗯":"uh-huh; yeah; um",
  "啦":"(sentence-final particle)",
  "的话":"if; in that case",
  "意思":"meaning; idea",
  "这样":"like this; in this way",
  "那样":"like that; in that way",
  "怎么了":"what's wrong; what happened",
  "为什么":"why; for what reason",
  "因为":"because",
  "所以":"therefore; so",
  "一共":"altogether; in total",
  "多久":"how long (time)",
  "多远":"how far",
  "多高":"how tall; how high",
  "多大":"how big; how old",
  "多长":"how long (length)",
  "多重":"how heavy",
};

// ── Helper: clean a CC-CEDICT definition ─────────────────────────────────
function cleanDef(raw) {
  // Remove leading/trailing slashes and whitespace
  let s = raw.replace(/^\/+|\/+$/g, '').trim();
  // Strip "(classifier)" annotations
  s = s.replace(/\(classifier\)\s*/gi, '');
  // Keep first definition only (split on /)
  const parts = s.split('/').map(p => p.trim()).filter(Boolean);
  return parts[0] || '';
}

function shouldSkipDef(def) {
  const lower = def.toLowerCase();
  return lower.startsWith('see ') ||
         lower.startsWith('variant of ') ||
         lower.startsWith('old variant of ') ||
         lower.startsWith('abbr. for ') ||
         lower === '';
}

// ── Parse CC-CEDICT lines into the compact map ────────────────────────────
function parseLines(text) {
  const map = {};  // simplified -> definition (first entry wins)
  const lines = text.split('\n');

  for (const line of lines) {
    if (line.startsWith('#') || !line.trim()) continue;

    // Format: Traditional Simplified [pin1 yin1] /def1/def2/
    const m = line.match(/^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+\/(.+)\/\s*$/);
    if (!m) continue;

    const trad    = m[1];
    const simp    = m[2];
    const defPart = m[4];

    // Skip proper nouns: traditional starts with uppercase ASCII
    if (/^[A-Z]/.test(trad)) continue;

    // Skip if simplified is longer than 6 chars (phrases)
    if (simp.length > 6) continue;

    // Skip if already have an entry for this simplified form
    if (map[simp] !== undefined) continue;

    // Clean & validate definition
    const def = cleanDef(defPart);
    if (!def || shouldSkipDef(def)) continue;

    map[simp] = def;
  }

  return map;
}

// ── Sort by character length ascending, then limit ───────────────────────
function sortAndLimit(map) {
  const entries = Object.entries(map);
  entries.sort((a, b) => a[0].length - b[0].length);
  return Object.fromEntries(entries.slice(0, MAX_ENTRIES));
}

// ── Write output file ─────────────────────────────────────────────────────
function writeDict(map) {
  const entries = Object.entries(map);
  const lines   = entries.map(([k, v]) =>
    `  ${JSON.stringify(k)}:${JSON.stringify(v)}`
  );
  const content = [
    '/* CC-CEDICT mini — CC-BY-SA 4.0 https://cc-cedict.org */',
    '// eslint-disable-next-line',
    'window.CDICT = {',
    lines.join(',\n'),
    '};',
    '',
  ].join('\n');
  fs.writeFileSync(OUT_FILE, content, 'utf8');
  console.log(`dict.js written: ${entries.length} entries (${Math.round(content.length / 1024)} KB)`);
}

// ── Fallback writer ───────────────────────────────────────────────────────
function writeFallback() {
  console.log('Using built-in HSK 1-2 fallback dictionary…');
  writeDict(sortAndLimit(FALLBACK));
}

// ── Download + decompress ─────────────────────────────────────────────────
function download() {
  return new Promise((resolve, reject) => {
    console.log('Downloading CC-CEDICT…');
    const req = https.get(URL, { timeout: 30000 }, res => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      const gunzip = zlib.createGunzip();
      res.pipe(gunzip);
      gunzip.on('data', chunk => chunks.push(chunk));
      gunzip.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      gunzip.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

// ── Main ──────────────────────────────────────────────────────────────────
(async () => {
  // Ensure output directory exists
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

  let text;
  try {
    text = await download();
    console.log(`Downloaded ${Math.round(text.length / 1024)} KB`);
  } catch (err) {
    console.warn(`Download failed (${err.message}), falling back to built-in dict.`);
    writeFallback();
    process.exit(0);
  }

  const map     = parseLines(text);
  const limited = sortAndLimit(map);
  writeDict(limited);
})();
